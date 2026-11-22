import type { ConfirmedReps } from '@/src/features/routines/repository';
import { TARGET_REPS_MAX } from '@/src/features/routines/validation';

import type {
  RoutineRunSnapshot,
  RoutineRunState,
  RunAction,
  RunStatus,
} from './types';

/** Each step with reps starts the run at its target reps. */
function startingReps(snapshot: RoutineRunSnapshot): Record<number, number> {
  const reps: Record<number, number> = {};
  snapshot.steps.forEach((step, index) => {
    if (step.targetReps != null) reps[index] = step.targetReps;
  });
  return reps;
}

/** Every step with reps has its reps confirmed: "All done" can save and leave. */
export function allRepsConfirmed(state: RoutineRunState): boolean {
  return Object.keys(state.reps).every((index) => state.confirmed[Number(index)]);
}

/** What a finished run saves: each step with reps' confirmed reps, by step identity. */
export function confirmedRepsToSave(state: RoutineRunState): ConfirmedReps[] {
  const steps = state.snapshot?.steps ?? [];
  return Object.keys(state.reps)
    .map(Number)
    .filter((index) => state.confirmed[index] && steps[index])
    .sort((a, b) => a - b)
    .map((index) => ({ stepId: steps[index].id, reps: state.reps[index] }));
}

/** The step has reps that aren't confirmed. */
function waitingReps(state: RoutineRunState, index: number): boolean {
  return state.reps[index] != null && !state.confirmed[index];
}

type CommandableState = RoutineRunState & { snapshot: RoutineRunSnapshot };

function statusForActiveStep(state: RoutineRunState): RunStatus {
  if (state.spokenPlaybackAvailable) return 'speaking';
  if (state.voiceControlAvailable) return 'listening';
  return 'manual';
}

/** The run is on a step: reading it, listening, or waiting for a tap. */
export function isRunActive(status: RunStatus): boolean {
  return status === 'speaking' || status === 'listening' || status === 'manual';
}

function canAcceptCommand(state: RoutineRunState): state is CommandableState {
  return isRunActive(state.status);
}

export function initialRunState(
  snapshot: RoutineRunSnapshot,
  options: { voiceControlAvailable: boolean; spokenPlaybackAvailable: boolean; microphoneRefused?: boolean },
): RoutineRunState {
  const base: RoutineRunState = {
    status: 'idle',
    snapshot,
    currentStepIndex: 0,
    voiceControlAvailable: options.voiceControlAvailable,
    microphoneRefused: !options.voiceControlAvailable && !!options.microphoneRefused,
    spokenPlaybackAvailable: options.spokenPlaybackAvailable,
    latestRecognizedPhrase: '',
    playbackTick: 1,
    arrival: 1,
    reps: startingReps(snapshot),
    confirmed: {},
    carryIndex: null,
    paused: false,
  };
  return { ...base, status: statusForActiveStep(base) };
}

export function runReducer(state: RoutineRunState, action: RunAction): RoutineRunState {
  switch (action.type) {
    case 'NEXT': {
      if (!canAcceptCommand(state) || action.arrival !== state.arrival) return state;
      const lastIndex = state.snapshot.steps.length - 1;
      if (state.currentStepIndex >= lastIndex) {
        return { ...state, status: 'completed', latestRecognizedPhrase: '', carryIndex: null, paused: false };
      }
      return {
        ...state,
        currentStepIndex: state.currentStepIndex + 1,
        latestRecognizedPhrase: '',
        playbackTick: state.playbackTick + 1,
        arrival: state.arrival + 1,
        status: statusForActiveStep(state),
        // The step just left waits in the corner if its reps aren't confirmed.
        carryIndex: waitingReps(state, state.currentStepIndex) ? state.currentStepIndex : null,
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
      return {
        ...state,
        currentStepIndex: Math.max(0, state.currentStepIndex - 1),
        latestRecognizedPhrase: '',
        playbackTick: state.playbackTick + 1,
        arrival: state.arrival + 1,
        status: statusForActiveStep(state),
        carryIndex: null,
        paused: false,
      };
    }

    case 'RESTART_TIMER': {
      const step = state.snapshot?.steps[state.currentStepIndex];
      if (!canAcceptCommand(state) || action.arrival !== state.arrival || !step?.timerSeconds) return state;
      // A paused timer stays paused, now full.
      return {
        ...state,
        latestRecognizedPhrase: '',
        playbackTick: state.playbackTick + 1,
        arrival: state.arrival + 1,
        status: statusForActiveStep(state),
      };
    }

    case 'SET_REPS': {
      if (state.reps[action.index] == null || state.status === 'idle') return state;
      const reps = Math.max(0, Math.min(TARGET_REPS_MAX, Math.round(action.reps)));
      return { ...state, reps: { ...state.reps, [action.index]: reps } };
    }

    case 'CONFIRM_REPS': {
      if (state.reps[action.index] == null || state.status === 'idle') return state;
      return {
        ...state,
        confirmed: { ...state.confirmed, [action.index]: true },
        carryIndex: state.carryIndex === action.index ? null : state.carryIndex,
      };
    }

    case 'REOPEN_REPS': {
      if (!state.confirmed[action.index]) return state;
      return { ...state, confirmed: { ...state.confirmed, [action.index]: false } };
    }

    case 'PAUSE': {
      const step = state.snapshot?.steps[state.currentStepIndex];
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
        microphoneRefused: !!action.microphoneRefused,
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

    case 'DISCARD_RUN': {
      return {
        status: 'idle',
        snapshot: null,
        currentStepIndex: 0,
        voiceControlAvailable: state.voiceControlAvailable,
        microphoneRefused: state.microphoneRefused,
        spokenPlaybackAvailable: state.spokenPlaybackAvailable,
        latestRecognizedPhrase: '',
        playbackTick: 0,
        arrival: 0,
        reps: {},
        confirmed: {},
        carryIndex: null,
        paused: false,
      };
    }
  }
}

/** What Previous does now: restart the step's timer, go back a step, or nothing. */
export type PreviousMove = 'restart' | 'back' | 'none';

/** How long into a timed step Previous still goes back a step instead of restarting it. */
export const PREVIOUS_RESTART_AFTER_MS = 2000;

/**
 * Previous more than 2 s into a timed step starts its timer over; otherwise it
 * goes back a step, or does nothing on the first step.
 */
export function previousMove({
  index,
  timerSeconds,
  remainingMs,
}: {
  index: number;
  timerSeconds: number | null;
  remainingMs: number | null;
}): PreviousMove {
  if (timerSeconds && remainingMs != null && timerSeconds * 1000 - remainingMs > PREVIOUS_RESTART_AFTER_MS) return 'restart';
  return index > 0 ? 'back' : 'none';
}
