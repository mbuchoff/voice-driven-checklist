import type { Step } from '@/src/features/routines/types';
import type { ListeningIssue } from '@/src/services/speech/listening';

export type RoutineRunSnapshot = {
  routineId: string;
  routineTitle: string;
  steps: Step[];
};

/** A step with reps' reps in this run: its target, the count on its dial (it starts at the target), and whether it's confirmed. */
export type StepRunReps = { target: number; value: number; confirmed: boolean };

/**
 * A step change the run is about to make, as the screen draws it: the step it
 * goes to (the same one for a timer restart), and whether the leaving step's
 * reps (not confirmed) go to wait in the corner card.
 */
export type StepMove = { to: number; waits: boolean; expiry?: 'on-time' | 'while-away' };

export type RunStatus = 'speaking' | 'listening' | 'manual' | 'completed';

export type RunListeningAccess =
  | { kind: 'off' }
  | { kind: 'available' }
  | { kind: 'unavailable'; issue: ListeningIssue };

export type RunAvailability = {
  listeningAccess: RunListeningAccess;
  spokenPlaybackAvailable: boolean;
};

export type RoutineRunState = {
  status: RunStatus;
  snapshot: RoutineRunSnapshot;
  currentStepIndex: number;
  listeningAccess: RunListeningAccess;
  spokenPlaybackAvailable: boolean;
  latestRecognizedPhrase: string;
  /**
   * Increments every time the current step should be re-presented (initial
   * mount, NEXT-advance, REPEAT, PREVIOUS). The run-screen
   * orchestrator depends on this so that REPEAT can re-trigger speech even
   * when the index and status are unchanged.
   */
  playbackTick: number;
  /**
   * Increments each time the run arrives at a step (start, next, previous,
   * restarting its timer), but not on a repeat, so a step's countdown starts on arrival
   * and a repeat leaves it running.
   */
  arrival: number;
  /** Each step's reps in this run, by step index; null for a step without reps. */
  reps: (StepRunReps | null)[];
  /**
   * The step just left without confirming its reps: they wait in the next
   * step's lower-left corner until confirmed (or until the run moves on again).
   */
  waitingIndex: number | null;
  /** A timed step's countdown is paused. */
  paused: boolean;
};

export type PreviousTiming =
  | { source: 'button'; remainingMs: number | null }
  | { source: 'spoken'; elapsedSinceListeningMs: number };

export type RunAction =
  // Next and previous name the arrival they move on from; one meant for an
  // arrival already left is ignored, so a step is left only once.
  | { type: 'NEXT'; arrival: number }
  | { type: 'REPEAT' }
  // Spoken Previous includes the unpaused time elapsed since first listening.
  // The button uses the time left on the countdown, null for an untimed step.
  | { type: 'PREVIOUS'; arrival: number; timing: PreviousTiming }
  | { type: 'SET_REPS'; index: number; reps: number }
  | { type: 'CONFIRM_REPS'; index: number }
  | { type: 'REOPEN_REPS'; index: number }
  | { type: 'PAUSE' }
  | { type: 'RESUME' }
  | { type: 'RECOGNIZED_PHRASE'; phrase: string }
  | { type: 'VOICE_UNAVAILABLE'; issue: ListeningIssue }
  | { type: 'PLAYBACK_UNAVAILABLE' }
  | { type: 'PLAYBACK_FINISHED' };
