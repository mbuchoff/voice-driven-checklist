import { TARGET_REPS_MAX } from './validation';

/** "rep" or "reps", for a count of `n`. */
export function repsWord(n: number) {
  return n === 1 ? 'rep' : 'reps';
}

/** A count with its word: "1 rep", "15 reps". */
export function repsWords(n: number) {
  return `${n} ${repsWord(n)}`;
}

/** Rep chips fill in with these until there are four. */
export const REPS_FILLERS = [5, 10, 15, 20];
const REPS_CHIP_COUNT = 4;

/**
 * An open step's rep chips: its own target reps (0 included), then the
 * fillers, four in all, smallest first. Unlike times, counts used on other
 * steps aren't offered: they vary too much from one exercise to the next.
 */
export function repsCandidates(own: number | null): number[] {
  const reps: number[] = [];
  const add = (n: number | null) => {
    if (n != null && !reps.includes(n) && reps.length < REPS_CHIP_COUNT) reps.push(n);
  };
  add(own);
  REPS_FILLERS.forEach(add);
  return reps.sort((a, b) => a - b);
}

/**
 * One press of the reps − or +, by `size` (1, or 5 to a multiple of five once
 * a hold has run a while). `lowest` is the lowest number the editor offers:
 * 1, or 0 for a step whose saved target was 0 when the editor opened. Going
 * below it turns reps off (null); + with no reps gives 1.
 */
export function pressRepsStepper(
  value: number | null,
  dir: -1 | 1,
  lowest: 0 | 1,
  size: 1 | 5 = 1,
): number | null {
  if (value == null) return dir > 0 ? 1 : null;
  const next = size === 1
    ? value + dir
    : dir > 0 ? Math.floor(value / size) * size + size : Math.ceil(value / size) * size - size;
  if (next < lowest) return null;
  return Math.min(TARGET_REPS_MAX, next);
}
