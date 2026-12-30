import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  BackHandler,
  Platform,
} from 'react-native';
import {
  cancelAnimation,
  ReduceMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import type { PreparedTick } from '@/src/services/audio/cues';
import { ListeningNotificationUnavailable } from '@/src/services/speech/foregroundService';
import type { ListeningIssue } from '@/src/services/speech/listening';
import type {
  SpeechPlaybackAdapter,
  SpeechRecognitionAdapter,
} from '@/src/services/speech/adapters';
import { useTheme } from '@/src/theme/useTheme';

import { formatTimerWords } from '@/src/features/routines/timerFormat';

import { parseCommand, parseInterimCommand, type RunCommand } from './commandParser';
import {
  allRepsConfirmed,
  confirmedRepsToSave,
  initialRunState,
  isRunActive,
  PREVIOUS_RESTART_AFTER_MS,
  previousMove,
  runReducer,
  stepMoveFor,
} from './runReducer';
import { confirmAction, notify } from '@/src/components/confirm';
import type { ConfirmedReps } from '@/src/features/routines/types';
import { repsWords } from '@/src/features/routines/reps';

import { AllDone } from './sideways/AllDone';
import { SidewaysRunView } from './sideways/SidewaysRunView';
import { useRunScreenAwake } from './useRunScreenAwake';
import type { RoutineRunSnapshot, RunAction, RunAvailability, StepMove } from './types';
import { useStepCountdown } from './useStepCountdown';

const LOCALE = 'en-US';

// Recognizer codes that mean "didn't hear a command this window" rather than
// "voice is broken." On Android the system recognizer fires `no-speech` after
// every silent timeout (often <5s), so treating it as fatal kills voice for
// the rest of the run.
const TRANSIENT_RECOGNITION_ERRORS = new Set([
  'no-speech',
  'no-match',
  'speech-timeout',
  'network',
  'busy',
]);

const RECOGNITION_RESTART_DELAY_MS = 500;
const RECOGNITION_END_RESTART_DELAY_MS = 0;
const CUE_TO_SPEECH_DELAY_MS = 175;
const STOP_HOLD_DURATION_MS = 1200;

export type RunScreenProps = {
  snapshot: RoutineRunSnapshot;
  playback: SpeechPlaybackAdapter;
  recognition: SpeechRecognitionAdapter;
  listening: boolean;
  initialAvailability: RunAvailability;
  onExit: () => void | Promise<void>;
  onRequestStop: () => void | Promise<void>;
  onCompletion?: () => void | Promise<void>;
  /** A finished run saves its confirmed reps as each step's target reps. */
  onSaveReps?: (confirmed: ConfirmedReps[]) => void | Promise<void>;
  /** Asks before leaving "All done" without saving (injected by tests). */
  confirmLeave?: () => Promise<boolean>;
  onCue?: (action: RunCommand) => boolean | void | Promise<boolean | void>;
  prepareTick?: () => PreparedTick | null;
  onVoiceRunStart?: () => void | Promise<void>;
  onVoiceRunStop?: () => void | Promise<void>;
  watchVoiceAccess?: (onIssue: (issue: ListeningIssue) => void) => () => void;
  screenReaderEnabled?: boolean;
};

type VoiceRunStartup = {
  token: number;
  startup: Promise<void>;
};

export function RunScreen({
  snapshot,
  playback,
  recognition,
  initialAvailability,
  listening,
  onExit,
  onRequestStop,
  onCompletion,
  onSaveReps,
  confirmLeave = askToLeaveWithoutSaving,
  onCue,
  prepareTick,
  onVoiceRunStart,
  onVoiceRunStop,
  watchVoiceAccess,
  screenReaderEnabled,
}: RunScreenProps) {
  const theme = useTheme();
  const [state, dispatch] = useReducer(runReducer, undefined, () =>
    initialRunState(snapshot, listening ? initialAvailability : {
      ...initialAvailability, voiceControlAvailable: false, voiceIssue: null,
    }),
  );
  useRunScreenAwake(isRunActive(state.status) && !state.paused);
  const [voiceServiceReady, setVoiceServiceReady] = useState(!onVoiceRunStart);
  const [talkBackEnabled, setTalkBackEnabled] = useState(
    screenReaderEnabled ?? true,
  );
  const [holdingStop, setHoldingStop] = useState(false);
  const voiceRunStartupRef = useRef<VoiceRunStartup | null>(null);
  const voiceRunStartupTokenRef = useRef(0);
  const voiceRunStopRef = useRef<Promise<void>>(Promise.resolve());
  const cueStartedRef = useRef<Promise<boolean> | null>(null);
  const stopHoldGenerationRef = useRef(0);
  const activeStopHoldRef = useRef<number | null>(null);
  const stopHoldCompletedRef = useRef(false);
  const stopHoldProgress = useSharedValue(0);
  const scheme = theme.mode;
  // The state as last rendered, for callbacks and cleanups that run later
  // (and to see where an action is about to lead).
  const stateRef = useRef(state);
  stateRef.current = state;
  const lostVoiceAccess = useRef(false);
  const onVoiceIssue = useCallback((issue: ListeningIssue) => {
    if (lostVoiceAccess.current || !isRunActive(stateRef.current.status)) return;
    lostVoiceAccess.current = true;
    dispatch({ type: 'VOICE_UNAVAILABLE', issue });
  }, []);

  const stopVoiceRun = useCallback(() => {
    const stop = voiceRunStopRef.current
      .catch(() => undefined)
      .then(async () => {
        try {
          await onVoiceRunStop?.();
        } catch {
          // Stopping is best effort; the route-level resource cleanup can converge
          // with other lifecycle paths.
        }
      });
    voiceRunStopRef.current = stop;
    return stop;
  }, [onVoiceRunStop]);

  useEffect(() => {
    if (screenReaderEnabled !== undefined) {
      setTalkBackEnabled(screenReaderEnabled);
      return;
    }
    let cancelled = false;
    let changedSinceQuery = false;
    const subscription = AccessibilityInfo.addEventListener(
      'screenReaderChanged',
      (enabled) => {
        changedSinceQuery = true;
        setTalkBackEnabled(enabled);
      },
    );
    void AccessibilityInfo.isScreenReaderEnabled().then(
      (enabled) => {
        if (!cancelled && !changedSinceQuery) setTalkBackEnabled(enabled);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, [screenReaderEnabled]);

  // Each arrival is left once: "next" heard as its countdown runs out (or
  // two taps) moves on, and cues, a single time. A move names the arrival
  // it leaves (by default the current one); one for an arrival that isn't
  // current, or was already left, does nothing.
  const leftArrivalRef = useRef<number | null>(null);
  // The time left on the step's countdown right now (Previous's rule needs it
  // at the press, not at the countdown's last check); null for an untimed step.
  const remainingNowRef = useRef<(() => number) | null>(null);
  const firstListeningRef = useRef<{ arrival: number; remainingMs: number } | null>(null);
  // Starts the screen's move to a step at once (filled in by the sideways view).
  const moveRef = useRef<((move: StepMove) => void) | null>(null);

  // Returns whether it acted (a command that can't do anything, such as
  // Previous on the first step, leaves everything as it was).
  const runAction = useCallback(
    (
      action: RunCommand,
      { arrival = stateRef.current.arrival, expiry, spoken = false }: {
        arrival?: number;
        expiry?: StepMove['expiry'];
        spoken?: boolean;
      } = {},
    ): boolean => {
      if (action !== 'repeat') {
        const { status, arrival: current } = stateRef.current;
        if (!isRunActive(status) || arrival !== current || leftArrivalRef.current === arrival) return false;
      }
      let runStep: RunAction;
      if (action === 'previous') {
        const remainingMs = remainingNowRef.current?.() ?? null;
        const firstListening = firstListeningRef.current;
        // The countdown's time left already freezes during pauses.
        const elapsedSinceListeningMs = firstListening?.arrival === arrival && remainingMs !== null
          ? firstListening.remainingMs - remainingMs
          : 0;
        runStep = { type: 'PREVIOUS', arrival, timing: spoken
          ? { source: 'spoken', elapsedSinceListeningMs }
          : { source: 'button', remainingMs } };
      } else {
        runStep = action === 'next' ? { type: 'NEXT', arrival } : { type: 'REPEAT' };
      }
      // Where the run is about to be (the reducer is pure): the screen moves
      // there first, on the UI thread, before anything else here.
      const was = stateRef.current;
      const next = runReducer(was, runStep);
      if (next === was) return false;
      if (action !== 'repeat') leftArrivalRef.current = arrival;
      const completes = next.status === 'completed' && was.status !== 'completed';
      const move = stepMoveFor(was, next);
      if (move) moveRef.current?.(expiry ? { ...move, expiry } : move);
      dispatch(runStep);
      // The cue starts just after the state update (creating its player
      // takes a moment), and the reading that follows waits for it: whether
      // it was heard. Completing plays the completion chime instead.
      cueStartedRef.current =
        onCue && !completes
          ? Promise.resolve()
              .then(() => onCue(action))
              .then((audible) => audible !== false, () => false)
          : null;
      return true;
    },
    [onCue],
  );

  const completeStopHold = useCallback((generation: number) => {
    if (
      stateRef.current.status === 'completed' ||
      activeStopHoldRef.current !== generation
    ) return;
    activeStopHoldRef.current = null;
    stopHoldCompletedRef.current = true;
    void onExit();
  }, [onExit]);

  const beginStopHold = useCallback(() => {
    if (talkBackEnabled || activeStopHoldRef.current !== null) return;
    const generation = stopHoldGenerationRef.current + 1;
    stopHoldGenerationRef.current = generation;
    activeStopHoldRef.current = generation;
    stopHoldCompletedRef.current = false;
    setHoldingStop(true);
    stopHoldProgress.value = 0;
    stopHoldProgress.value = withTiming(
      1,
      {
        duration: STOP_HOLD_DURATION_MS,
        reduceMotion: ReduceMotion.Never,
      },
      (finished) => {
        if (finished) scheduleOnRN(completeStopHold, generation);
      },
    );
  }, [completeStopHold, stopHoldProgress, talkBackEnabled]);

  const releaseStopHold = useCallback(() => {
    activeStopHoldRef.current = null;
    if (!stopHoldCompletedRef.current) {
      cancelAnimation(stopHoldProgress);
      stopHoldProgress.value = withTiming(0, { duration: 140 });
    }
    setHoldingStop(false);
  }, [stopHoldProgress]);

  useEffect(() => {
    if (state.status !== 'completed') return;
    stopHoldGenerationRef.current += 1;
    activeStopHoldRef.current = null;
    stopHoldCompletedRef.current = false;
    cancelAnimation(stopHoldProgress);
    stopHoldProgress.value = 0;
    setHoldingStop(false);
  }, [state.status, stopHoldProgress]);

  const spokenPlaybackReady = !state.voiceControlAvailable || voiceServiceReady;

  // Drive spoken playback whenever the run is in the `speaking` state. Bumps
  // to `playbackTick` (e.g. REPEAT) cause the same step to be re-spoken.
  // When voice control is available, wait for voice-run startup so Android
  // applies the audio route before TTS; without voice control, routed playback
  // self-arms that route before speaking.
  useEffect(() => {
    if (state.status !== 'speaking' || !spokenPlaybackReady) return;
    const step = state.snapshot.steps[state.currentStepIndex];
    let cancelled = false;
    let speechTimer: ReturnType<typeof setTimeout> | null = null;
    const speak = () => {
      playback
        .speak(step.text, { locale: LOCALE })
        .then(() => {
          if (!cancelled) dispatch({ type: 'PLAYBACK_FINISHED' });
        })
        .catch(() => {
          if (!cancelled) dispatch({ type: 'PLAYBACK_UNAVAILABLE' });
        });
    };
    const cueStarted = cueStartedRef.current;
    cueStartedRef.current = null;
    if (cueStarted) {
      void cueStarted.then((audible) => {
        if (cancelled) return;
        if (audible) {
          speechTimer = setTimeout(speak, CUE_TO_SPEECH_DELAY_MS);
        } else {
          speak();
        }
      });
    } else {
      speak();
    }
    return () => {
      cancelled = true;
      if (speechTimer) clearTimeout(speechTimer);
      playback.stop();
    };
  }, [
    state.status,
    state.snapshot,
    state.currentStepIndex,
    state.playbackTick,
    spokenPlaybackReady,
    playback,
  ]);

  // Run one continuous recognition session while in `listening`.
  useEffect(() => {
    if (state.status !== 'listening' || !voiceServiceReady) return;
    let cancelled = false;
    let restartTimer: ReturnType<typeof setTimeout> | null = null;

    // Give Android's RecognitionService a cleanup window between stop() and
    // the next start() after a transient error.
    const scheduleRestart = (delayMs: number) => {
      if (restartTimer) return;
      restartTimer = setTimeout(() => {
        restartTimer = null;
        startCycle();
      }, delayMs);
    };

    const markReady = () => {
      if (cancelled || lostVoiceAccess.current) return;
      // A recognition retry or Repeat starts listening again on the same arrival.
      if (firstListeningRef.current?.arrival !== state.arrival) {
        const remainingMs = remainingNowRef.current?.();
        if (remainingMs !== undefined) firstListeningRef.current = { arrival: state.arrival, remainingMs };
      }
    };
    const startCycle = () => {
      if (cancelled || lostVoiceAccess.current) return;
      recognition
        .startListening({
          locale: LOCALE,
          onReady: markReady,
          onResult: (result) => {
            if (cancelled || lostVoiceAccess.current) return;
            // A result proves readiness if the recognizer omitted the start event.
            markReady();
            const cmd = result.isFinal
              ? parseCommand(result.transcript)
              : parseInterimCommand(result.transcript);
            if (result.isFinal) {
              dispatch({ type: 'RECOGNIZED_PHRASE', phrase: result.transcript });
            }
            // A command that does nothing leaves the session listening.
            if (!cmd || !runAction(cmd, { arrival: state.arrival, spoken: true })) return;
            cancelled = true;
            void recognition.stopListening();
          },
          onError: (error) => {
            if (cancelled || lostVoiceAccess.current) return;
            if (error === 'aborted') {
              // A natural end can be followed by a late result; keep the
              // current subscription alive until the restart replaces it.
              scheduleRestart(RECOGNITION_END_RESTART_DELAY_MS);
              return;
            }
            if (TRANSIENT_RECOGNITION_ERRORS.has(error)) {
              recognition.stopListening().then(() => {
                if (!cancelled) scheduleRestart(RECOGNITION_RESTART_DELAY_MS);
              });
            } else {
              cancelled = true;
              onVoiceIssue(error === 'not-allowed' ? 'microphone' : 'recognizer');
            }
          },
        })
        .catch(() => {
          if (!cancelled) onVoiceIssue('recognizer');
        });
    };

    startCycle();
    return () => {
      cancelled = true;
      if (restartTimer) clearTimeout(restartTimer);
      recognition.stopListening();
    };
  }, [
    state.status,
    state.arrival,
    state.playbackTick,
    recognition,
    voiceServiceReady,
    runAction,
    onVoiceIssue,
  ]);

  // Start before the first listening window so locking during spoken playback
  // still leaves Android ready to open the mic under a foreground service.
  const voiceRunActive =
    state.voiceControlAvailable &&
    (state.status === 'speaking' || state.status === 'listening');

  // A timed step counts down from the moment the run reaches it; at zero the
  // reading is cut off and the run moves on as if you'd said "next".
  const currentStep = state.snapshot.steps[state.currentStepIndex];
  const runActionRef = useRef(runAction);
  runActionRef.current = runAction;
  const prepareArrivalTick = useCallback((arrival: number) => {
    if (leftArrivalRef.current === arrival) return null;
    const tick = prepareTick?.();
    if (!tick) return null;
    return {
      play: () => {
        if (leftArrivalRef.current === arrival) tick.cancel();
        else tick.play();
      },
      cancel: tick.cancel,
    };
  }, [prepareTick]);
  const countdown = useStepCountdown({
    timerSeconds: currentStep.timerSeconds ?? null,
    arrival: state.arrival,
    active: isRunActive(state.status),
    keepsRunningInBackground: voiceRunActive,
    paused: state.paused,
    publishTimeLeft: talkBackEnabled,
    onExpire: (arrival, whileAway) => runActionRef.current('next', { arrival, expiry: whileAway ? 'while-away' : 'on-time' }),
    prepareTick: prepareTick ? prepareArrivalTick : undefined,
  });
  remainingNowRef.current = countdown?.remainingNow ?? null;
  // What Previous does now, as its button shows it (the reducer applies the same rule at a press).
  const previous = previousMove({
    index: state.currentStepIndex,
    timerSeconds: currentStep.timerSeconds ?? null,
    timing: { source: 'button', remainingMs: countdown ? countdown.remainingNow() : null },
  });
  // Previous's rule changes 2 s into a timed step: its button is drawn again
  // right then, not at the countdown's next check.
  const [, redrawPrevious] = useReducer((n: number) => n + 1, 0);
  const remainingNow = countdown?.remainingNow;
  const totalMs = (countdown?.totalSeconds ?? 0) * 1000;
  useEffect(() => {
    if (!remainingNow || !totalMs || state.paused) return;
    const wait = PREVIOUS_RESTART_AFTER_MS - (totalMs - remainingNow());
    if (wait < 0) return;
    const timer = setTimeout(redrawPrevious, wait + 1);
    return () => clearTimeout(timer);
  }, [remainingNow, totalMs, state.arrival, state.paused]);

  useEffect(() => {
    const seconds = currentStep.timerSeconds;
    // This run's reps for the step (its target until changed).
    const reps = state.reps[state.currentStepIndex]?.value;
    if ((!seconds && reps == null) || !talkBackEnabled) return;
    const parts: string[] = [];
    if (seconds) parts.push(`Timed step, ${formatTimerWords(seconds)}`);
    if (reps != null) parts.push(repsWords(reps));
    AccessibilityInfo.announceForAccessibility(`${parts.join('. ')}.`);
    // Announced once per arrival at a step with a timer or reps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.arrival]);

  useEffect(() => {
    setVoiceServiceReady(!onVoiceRunStart);
    if (!voiceRunActive) return;
    let cancelled = false;
    const token = voiceRunStartupTokenRef.current + 1;
    voiceRunStartupTokenRef.current = token;
    const startup = voiceRunStopRef.current
      .catch(() => undefined)
      .then(() => {
        if (cancelled || voiceRunStartupRef.current?.token !== token) return;
        return onVoiceRunStart?.();
      });
    voiceRunStartupRef.current = { token, startup };
    startup.then(
      () => {
        if (cancelled || voiceRunStartupRef.current?.token !== token) return;
        setVoiceServiceReady(true);
      },
      (error: unknown) => {
        if (!cancelled && voiceRunStartupRef.current?.token === token) {
          onVoiceIssue(error instanceof ListeningNotificationUnavailable ? error.issue : 'recognizer');
        }
      },
    );
    return () => {
      cancelled = true;
      // On completing, the completion effect stops the service after the chime has started.
      if (stateRef.current.status === 'completed') return;
      void startup
        .catch(() => undefined)
        .then(() => {
          if (voiceRunStartupRef.current?.token !== token) return;
          voiceRunStartupRef.current = null;
          return stopVoiceRun();
        });
    };
  }, [voiceRunActive, onVoiceIssue, onVoiceRunStart, stopVoiceRun]);

  useEffect(() => {
    if (voiceRunActive) return watchVoiceAccess?.(onVoiceIssue);
  }, [onVoiceIssue, voiceRunActive, watchVoiceAccess]);

  // Stop recognition on completion, then stop the Android foreground service
  // after the completion sound callback has had a chance to start playback.
  useEffect(() => {
    if (state.status !== 'completed') return;
    let cancelled = false;
    const startup = voiceRunStartupRef.current;
    if (startup) void recognition.stopListening();
    void Promise.resolve()
      .then(() => onCompletion?.())
      .catch(() => undefined)
      .then(() => startup?.startup)
      .catch(() => undefined)
      .then(() => {
        if (cancelled || !startup) return;
        if (voiceRunStartupRef.current?.token === startup.token) {
          voiceRunStartupRef.current = null;
        }
        return stopVoiceRun();
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [state.status, recognition, onCompletion, stopVoiceRun]);

  // Tear down adapters when the screen unmounts.
  useEffect(() => {
    return () => {
      playback.dispose();
      if (listening) recognition.dispose();
    };
  }, [listening, playback, recognition]);

  // Stable handlers, so the run screen's parts aren't rebuilt on every tick.
  const onNext = useCallback(() => runAction('next'), [runAction]);
  const onPrevious = useCallback(() => runAction('previous'), [runAction]);
  const onPause = useCallback(() => dispatch({ type: stateRef.current.paused ? 'RESUME' : 'PAUSE' }), []);
  const onSetReps = useCallback((index: number, reps: number) => dispatch({ type: 'SET_REPS', index, reps }), []);
  const onConfirm = useCallback((index: number) => dispatch({ type: 'CONFIRM_REPS', index }), []);
  const onReopen = useCallback((index: number) => dispatch({ type: 'REOPEN_REPS', index }), []);

  // Only "Back to Routines" finishes a run; leaving "All done" any other way
  // saves nothing, so Back asks first when there are reps to lose.
  const hasReps = state.reps.some(Boolean);
  // While it's asking, Back asks nothing more.
  const askingToLeaveRef = useRef(false);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (state.status !== 'completed') {
        void onRequestStop();
      } else if (!hasReps) {
        void onExit();
      } else if (!askingToLeaveRef.current) {
        askingToLeaveRef.current = true;
        void confirmLeave()
          .then((leave) => {
            if (leave) void onExit();
          })
          .finally(() => {
            askingToLeaveRef.current = false;
          });
      }
      return true;
    });
    return () => sub.remove();
  }, [confirmLeave, hasReps, state.status, onExit, onRequestStop]);

  const finishRun = useCallback(async () => {
    if (!allRepsConfirmed(state)) return;
    try {
      await onSaveReps?.(confirmedRepsToSave(state));
    } catch {
      // The save is one transaction, so nothing was written: say so, and stay to try again.
      await notify('Couldn’t save your reps', 'Your reps from this run weren’t saved as your next targets. Try again.');
      return;
    }
    await onExit();
  }, [onExit, onSaveReps, state]);

  if (state.status === 'completed') {
    return (
      <AllDone
        title={state.snapshot.routineTitle}
        steps={state.snapshot.steps}
        reps={state.reps}
        ready={allRepsConfirmed(state)}
        scheme={theme.mode}
        onSetReps={onSetReps}
        onConfirm={onConfirm}
        onReopen={onReopen}
        onFinish={finishRun}
      />
    );
  }
  return (
    <SidewaysRunView
      title={state.snapshot.routineTitle}
      steps={state.snapshot.steps}
      index={state.currentStepIndex}
      status={state.status}
      voiceAvailable={state.voiceControlAvailable}
      listening={listening}
      voiceIssue={state.voiceIssue}
      playbackAvailable={state.spokenPlaybackAvailable}
      paused={state.paused}
      countdown={countdown}
      reps={state.reps}
      waitingIndex={state.waitingIndex}
      previous={previous}
      scheme={scheme}
      talkBack={talkBackEnabled}
      holdingStop={holdingStop}
      moveRef={moveRef}
      stopControl={{
        stopHoldProgress,
        onBeginStopHold: beginStopHold,
        onReleaseStopHold: releaseStopHold,
        onRequestStop,
      }}
      onNext={onNext}
      onPause={onPause}
      onPrevious={onPrevious}
      onSetReps={onSetReps}
      onConfirm={onConfirm}
      onReopen={onReopen}
    />
  );
}

function askToLeaveWithoutSaving() {
  return confirmAction({
    title: 'Leave without saving your reps?',
    message: 'Your reps from this run won’t become your next targets.',
    confirmLabel: 'Leave',
    cancelLabel: 'Keep going',
    destructive: true,
  });
}
