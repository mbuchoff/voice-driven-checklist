export type ValidationResult<T = string> =
  | { ok: true; value: T }
  | { ok: false; error: string };

export function validateRoutineTitle(input: string): ValidationResult {
  const trimmed = input.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: 'Title is required.' };
  }
  return { ok: true, value: trimmed };
}

export function validateStepText(input: string): ValidationResult {
  const trimmed = input.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: 'Step text is required.' };
  }
  return { ok: true, value: trimmed };
}

export const STEP_TIMER_MAX_SECONDS = 60 * 60;

export const STEP_TIMER_ERROR = 'Step timers must be whole seconds from 1 second to 60 minutes.';

/** A step timer is whole seconds from 1 to an hour, or none. */
export function validateStepTimer(input: unknown): ValidationResult<number | null> {
  if (input == null) return { ok: true, value: null };
  if (
    typeof input !== 'number' ||
    !Number.isInteger(input) ||
    input < 1 ||
    input > STEP_TIMER_MAX_SECONDS
  ) {
    return { ok: false, error: STEP_TIMER_ERROR };
  }
  return { ok: true, value: input };
}

export const TARGET_REPS_MAX = 999;

export const TARGET_REPS_ERROR = 'Target reps must be a whole number from 0 to 999.';

/**
 * A step's target reps: a whole number from 0 to 999, or none. The editor
 * only sets 1 to 999; 0 comes from a finished run where you did none.
 */
export function validateTargetReps(input: unknown): ValidationResult<number | null> {
  if (input == null) return { ok: true, value: null };
  if (typeof input !== 'number' || !Number.isInteger(input) || input < 0 || input > TARGET_REPS_MAX) {
    return { ok: false, error: TARGET_REPS_ERROR };
  }
  return { ok: true, value: input };
}
