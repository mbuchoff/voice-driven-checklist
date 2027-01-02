import { clamp01 } from './motionMath';
import { cubicBezier } from './bezier';
import { RUNNING_OUT_MS, RUNNING_OUT_SECONDS } from '../countdownTiming';

export { RUNNING_OUT_MS, RUNNING_OUT_SECONDS } from '../countdownTiming';

/**
 * The time's look: the clock text, the last ten seconds ("running out") and
 * the digit flip between two times. Values follow the approved Run Round 14.
 */

/** The time left as minutes and seconds, rounded up. */
export function formatClock(seconds: number): string {
  'worklet';
  const whole = Math.max(0, Math.ceil(seconds - 1e-6));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export const TIME_WEIGHT = 420;
const TIME_WEIGHT_RANGE = TIME_WEIGHT - 220;
export const TIME_WIDTH = 151;
export const MAX_TIME_SCALE = 2.2;
export const RUNNING_OUT_RED = '#e3262b';
export const RUNNING_OUT_EASE_MS = 500;

const CENTRE_EASING = cubicBezier(0.45, 0, 0.25, 1);

function timeScale(approach: number) {
  'worklet';
  return 1 + (MAX_TIME_SCALE - 1) * approach;
}

/** The largest scale drawn by a sprite whose weight was rounded to the nearest step. */
export function largestTimeScaleForWeight(weight: number, step: number) {
  'worklet';
  return timeScale(clamp01((TIME_WEIGHT - weight + step / 2) / TIME_WEIGHT_RANGE));
}

/** The last ten seconds bring the time forward while the view behind it falls away. */
export function runningOut(remainingMs: number, totalMs = RUNNING_OUT_MS) {
  'worklet';
  const progress = clamp01(1 - remainingMs / RUNNING_OUT_MS);
  const approach = Math.pow(progress, 1.5);
  return {
    approach,
    scale: timeScale(approach),
    weight: TIME_WEIGHT - TIME_WEIGHT_RANGE * approach,
    outline: 0.05 + 0.2 * approach,
    red: Math.pow(approach, 0.25),
    darkness: 0.9 * approach,
    blur: 10 * approach,
    center: CENTRE_EASING(clamp01((Math.min(9500, totalMs) - remainingMs) / 2000)),
  };
}

const BUTTON_DARKNESS_LIMIT = runningOut(3_000).darkness;
const BUTTON_DARKNESS_EASE = BUTTON_DARKNESS_LIMIT - runningOut(3_250).darkness;

export function runButtonBrightness(darkness: number, controlsDarkening: number) {
  'worklet';
  const start = BUTTON_DARKNESS_LIMIT - BUTTON_DARKNESS_EASE;
  const end = BUTTON_DARKNESS_LIMIT + BUTTON_DARKNESS_EASE;
  if (darkness <= start) return 1 - darkness * controlsDarkening;
  if (darkness >= end) return 1 - BUTTON_DARKNESS_LIMIT * controlsDarkening;

  // Keep the slope where easing begins and bring it to zero at the hold.
  const t = (darkness - start) / (end - start);
  const dim = darkness - BUTTON_DARKNESS_EASE * t * t;
  return 1 - dim * controlsDarkening;
}

export function countdownText(seconds: number): string {
  'worklet';
  return seconds < RUNNING_OUT_SECONDS ? String(seconds) : formatClock(seconds);
}

export function countdownFlipMs(seconds: number): number {
  'worklet';
  return 50 + 200 * clamp01((seconds - 1) / 9);
}

export const ZERO_FLIP_MS = countdownFlipMs(0);

/** A colour's red, green and blue, from #rrggbb or rgb(r, g, b). */
const channels = (color: string) => {
  'worklet';
  if (color.startsWith('#')) {
    const value = color.slice(1);
    return [0, 2, 4].map((at) => parseInt(value.slice(at, at + 2), 16));
  }
  const parts = color.replace(/[^\d.,]/g, '').split(',').map(Number);
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
};

/** `color-mix(in srgb, a share, b)`. */
export function mixColor(a: string, b: string, share: number): string {
  'worklet';
  const [ar, ag, ab] = channels(a);
  const [br, bg, bb] = channels(b);
  const mix = (x: number, y: number) => Math.round(x * share + y * (1 - share));
  return `rgb(${mix(ar, br)}, ${mix(ag, bg)}, ${mix(ab, bb)})`;
}

export type DigitSlot = {
  from: string;
  to: string;
  changed: boolean;
  outDelay: number;
  outMs: number;
  inDelay: number;
  inMs: number;
  /** A digit that appears or goes: when its room opens or closes. */
  widthWindow: { delay: number; ms: number } | null;
};

/**
 * Between two times only the digits that differ flip, one after another from
 * left to right; each flips its old half away, then the new one in. A digit
 * that appears opens its room first; one that goes closes its room after.
 */
export function digitFlipPlan(from: string, to: string, durationMs: number): DigitSlot[] {
  'worklet';
  const length = Math.max(from.length, to.length);
  const a = from.padStart(length, ' ');
  const b = to.padStart(length, ' ');
  const changedCount = [...b].filter((char, i) => char !== a[i]).length;
  const per = durationMs * 0.7;
  const gap = changedCount > 1 ? (durationMs - per) / (changedCount - 1) : 0;
  let order = 0;
  return [...b].map((char, i) => {
    const changed = char !== a[i];
    const delay = changed ? gap * order++ : 0;
    const appears = changed && a[i] === ' ';
    const goes = changed && char === ' ';
    return {
      from: a[i].trim(),
      to: char.trim(),
      changed,
      outDelay: delay,
      outMs: per / 2,
      inDelay: delay + per / 2,
      inMs: per / 2,
      widthWindow: appears ? { delay, ms: per * 0.5 } : goes ? { delay: delay + per * 0.5, ms: per * 0.5 } : null,
    };
  });
}


/** At nine seconds the prefix turns away while the ones digit keeps its room. */
export function countdownFlipPlan(from: string, to: string, durationMs: number): DigitSlot[] {
  'worklet';
  return digitFlipPlan(from, to, durationMs).map((slot) => slot.changed
    ? { ...slot, outDelay: 0, outMs: durationMs / 2, inDelay: durationMs / 2, inMs: durationMs / 2, widthWindow: null }
    : slot);
}
