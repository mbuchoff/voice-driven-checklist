import type { Step } from '@/src/features/routines/types';

export type RoutineRunSnapshot = {
  routineId: string;
  routineTitle: string;
  steps: Step[];
};

export type RunStatus = 'idle' | 'speaking' | 'listening' | 'manual' | 'completed';

export type RoutineRunState = {
  status: RunStatus;
  snapshot: RoutineRunSnapshot | null;
  currentStepIndex: number;
  voiceControlAvailable: boolean;
  /** Voice is off because the microphone was refused (the voice card says to allow it). */
  microphoneRefused: boolean;
  spokenPlaybackAvailable: boolean;
  latestRecognizedPhrase: string;
  /**
   * Increments every time the current step should be re-presented (initial
   * mount, NEXT-advance, REPEAT, PREVIOUS, RESTART_TIMER). The run-screen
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
  /** Each step with reps' reps in this run, by step index; they start at its target reps. */
  reps: Record<number, number>;
  /** The steps whose reps are confirmed (✓), by index. */
  confirmed: Record<number, boolean>;
  /**
   * The step just left without confirming its reps: they wait in the next
   * step's lower-left corner until confirmed (or until the run moves on again).
   */
  carryIndex: number | null;
  /** A timed step's countdown is paused. */
  paused: boolean;
};

export type RunAction =
  // Next and previous name the arrival they move on from; one meant for an
  // arrival already left is ignored, so a step is left only once.
  | { type: 'NEXT'; arrival: number }
  | { type: 'REPEAT' }
  | { type: 'PREVIOUS'; arrival: number }
  // Previous more than 2 s into a timed step: the same step, arrived at again.
  | { type: 'RESTART_TIMER'; arrival: number }
  | { type: 'SET_REPS'; index: number; reps: number }
  | { type: 'CONFIRM_REPS'; index: number }
  | { type: 'REOPEN_REPS'; index: number }
  | { type: 'PAUSE' }
  | { type: 'RESUME' }
  | { type: 'RECOGNIZED_PHRASE'; phrase: string }
  | { type: 'VOICE_UNAVAILABLE'; microphoneRefused?: boolean }
  | { type: 'PLAYBACK_UNAVAILABLE' }
  | { type: 'PLAYBACK_FINISHED' }
  | { type: 'DISCARD_RUN' };
