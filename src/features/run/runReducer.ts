import type { ConfirmedReps } from '@/src/features/routines/types';
import { TARGET_REPS_MAX } from '@/src/features/routines/validation';

import type {
  RoutineRunSnapshot,
  RoutineRunState,
  RunAction,
  RunAvailability,
  RunStatus,
  StepMove,
  StepRunReps,
} from './types';

/** Each step with reps starts the run at its target reps, not confirmed. */
function startingReps(snapshot: RoutineRunSnapshot): (StepRunReps | null)[] {
  return snapshot.steps.map((step) =>
    step.targetReps != null ? { target: step.targetReps, value: step.targetReps, confirmed: false } : null,
  );
}

/** Every step with reps has its reps confirmed: "All done" can save and leave. */
export function allRepsConfirmed(state: RoutineRunState): boolean {
  return state.reps.every((reps) => !reps || reps.confirmed);
}

/** What a finished run saves: each step with reps' confirmed reps, by step identity. */
export function confirmedRepsToSave(state: RoutineRunState): ConfirmedReps[] {
  const { steps } = state.snapshot;
  return state.reps.flatMap((reps, index) => (reps?.confirmed ? [{ stepId: steps[index].id, reps: reps.value }] : []));
}

/** The step has reps that aren't confirmed. */
function waitingReps(state: RoutineRunState, index: number): boolean {
  const reps = state.reps[index];
  return !!reps && !reps.confirmed;
}

/** Going from step `from`, its reps wait in the corner card (the reducer's waitingIndex). */
export function waitsInCorner(waitingIndex: number | null, from: number): boolean {
  return waitingIndex != null && waitingIndex === from;
}

/**
 * The move the screen makes for an action that took the run from `was` to
 * `next`: the step it arrives at, and whether the step left waits in the
 * corner. Null if it arrived nowhere (a repeat) or the run ended.
 */
export function stepMoveFor(was: RoutineRunState, next: RoutineRunState): StepMove | null {
  if (next.arrival === was.arrival || next.status === 'completed') return null;
  return { to: next.currentStepIndex, waits: waitsInCorner(next.waitingIndex, was.currentStepIndex) };
}

/** The run's reps with step `index`'s changed (it has reps). */
function withReps(state: RoutineRunState, index: number, change: Partial<StepRunReps>): RoutineRunState {
  const reps = state.reps.slice();
  reps[index] = { ...reps[index]!, ...change };
  return { ...state, reps };
}

function statusForActiveStep(state: Pick<RoutineRunState, 'spokenPlaybackAvailable' | 'voiceControlAvailable'>): RunStatus {
  if (state.spokenPlaybackAvailable) return 'speaking';
  if (state.voiceControlAvailable) return 'listening';
  return 'manual';
}

/** The run is on a step: reading it, listening, or waiting for a tap. */
export function isRunActive(status: RunStatus): boolean {
  return status === 'speaking' || status === 'listening' || status === 'manual';
}

function canAcceptCommand(state: RoutineRunState): boolean {
  return isRunActive(state.status);
}

export function initialRunState(
  snapshot: RoutineRunSnapshot,
  options: RunAvailability,
): RoutineRunState {
  return {
    status: statusForActiveStep(options),
    snapshot,
    currentStepIndex: 0,
    voiceControlAvailable: options.voiceControlAvailable,
    voiceIssue: options.voiceIssue ?? null,
    spokenPlaybackAvailable: options.spokenPlaybackAvailable,
    latestRecognizedPhrase: '',
    playbackTick: 1,
    arrival: 1,
    reps: startingReps(snapshot),
    waitingIndex: null,
    paused: false,
  };
}

export function runReducer(state: RoutineRunState, action: RunAction): RoutineRunState {
  switch (action.type) {
    case 'NEXT': {
      if (!canAcceptCommand(state) || action.arrival !== state.arrival) return state;
      const lastIndex = state.snapshot.steps.length - 1;
      if (state.currentStepIndex >= lastIndex) {
        return { ...state, status: 'completed', latestRecognizedPhrase: '', waitingIndex: null, paused: false };
      }
      return {
        ...state,
        currentStepIndex: state.currentStepIndex + 1,
        latestRecognizedPhrase: '',
        playbackTick: state.playbackTick + 1,
        arrival: state.arrival + 1,
        status: statusForActiveStep(state),
        // The step just left waits in the corner if its reps aren't confirmed.
        waitingIndex: waitingReps(state, state.currentStepIndex) ? state.currentStepIndex : null,
        paused: false,
      };
    }

    case 'REPEAT': {
      if (!canAcceptCommand(state)) return state;
      return {
        ...state,
        latestRecognizedPhrase: '',
        playbackTick: state.playbackTick + 1,
        status: statusForActiveStep(state),
      };
    }

    case 'PREVIOUS': {
      if (!canAcceptCommand(state) || action.arrival !== state.arrival) return state;
      const move = previousMove({
        index: state.currentStepIndex,
        timerSeconds: state.snapshot.steps[state.currentStepIndex]?.timerSeconds ?? null,
        remainingMs: action.remainingMs,
        elapsedSinceListeningMs: action.elapsedSinceListeningMs,
      });
      if (move === 'none') return state;
      const arrived = {
        ...state,
        latestRecognizedPhrase: '',
        playbackTick: state.playbackTick + 1,
        arrival: state.arrival + 1,
        status: statusForActiveStep(state),
      };
      // Restarting the timer arrives at the same step again; a paused timer stays paused, now full.
      if (move === 'restart') return arrived;
      return { ...arrived, currentStepIndex: state.currentStepIndex - 1, waitingIndex: null, paused: false };
    }

    case 'SET_REPS': {
      if (!state.reps[action.index]) return state;
      return withReps(state, action.index, { value: Math.max(0, Math.min(TARGET_REPS_MAX, Math.round(action.reps))) });
    }

    case 'CONFIRM_REPS': {
      if (!state.reps[action.index]) return state;
      const confirmed = withReps(state, action.index, { confirmed: true });
      return { ...confirmed, waitingIndex: state.waitingIndex === action.index ? null : state.waitingIndex };
    }

    case 'REOPEN_REPS': {
      if (!state.reps[action.index]?.confirmed) return state;
      return withReps(state, action.index, { confirmed: false });
    }

    case 'PAUSE': {
      const step = state.snapshot.steps[state.currentStepIndex];
      if (!canAcceptCommand(state) || !step?.timerSeconds) return state;
      return { ...state, paused: true };
    }

    case 'RESUME': {
      return state.paused ? { ...state, paused: false } : state;
    }

    case 'RECOGNIZED_PHRASE': {
      if (state.status !== 'listening') return state;
      return { ...state, latestRecognizedPhrase: action.phrase };
    }

    case 'VOICE_UNAVAILABLE': {
      return {
        ...state,
        voiceControlAvailable: false,
        voiceIssue: action.issue ?? 'recognizer',
        latestRecognizedPhrase: '',
        status: state.status === 'listening' ? 'manual' : state.status,
      };
    }

    case 'PLAYBACK_UNAVAILABLE': {
      const status =
        state.status === 'speaking'
          ? state.voiceControlAvailable
            ? 'listening'
            : 'manual'
          : state.status;
      return { ...state, spokenPlaybackAvailable: false, status };
    }

    case 'PLAYBACK_FINISHED': {
      if (state.status !== 'speaking') return state;
      return { ...state, status: state.voiceControlAvailable ? 'listening' : 'manual' };
    }
  }
}

/** What Previous does now: restart the step's timer, go back a step, or nothing. */
export type PreviousMove = 'restart' | 'back' | 'none';

/** How long into a timed step the Previous button still goes back a step. */
export const PREVIOUS_RESTART_AFTER_MS = 2000;
/** How long after first listening a spoken Previous still goes back a step. */
export const SPOKEN_PREVIOUS_WINDOW_MS = 5000;

/**
 * Once its window elapses, Previous restarts a timed step. Otherwise it
 * goes back a step, or does nothing on the first step.
 */
export function previousMove({
  index,
  timerSeconds,
  remainingMs,
  elapsedSinceListeningMs,
}: {
  index: number;
  timerSeconds: number | null;
  remainingMs: number | null;
  elapsedSinceListeningMs?: number;
}): PreviousMove {
  if (timerSeconds) {
    const shouldRestart = elapsedSinceListeningMs !== undefined
      ? elapsedSinceListeningMs > SPOKEN_PREVIOUS_WINDOW_MS
      : remainingMs !== null && timerSeconds * 1000 - remainingMs > PREVIOUS_RESTART_AFTER_MS;
    if (shouldRestart) return 'restart';
  }
  return index > 0 ? 'back' : 'none';
}
