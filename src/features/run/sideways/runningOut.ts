import { EASE_OUT } from './bezier';

/**
 * The time's look and the step moves that don't need the screen: the clock
 * text, the last ten seconds ("running out"), the digit flip between two
 * times, and what Previous does. Values follow the approved Run Round 14.
 */

/** The time left as minutes and seconds, rounded up. */
export function formatClock(seconds: number): string {
  const whole = Math.max(0, Math.ceil(seconds - 1e-6));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** The running-out window, in seconds. */
export const RUNNING_OUT_SECONDS = 10;
/** The time's resting look: weight, width (Roboto Flex wdth) and blur. */
export const TIME_WEIGHT = 420;
export const TIME_WIDTH = 151;
export const TIME_BLUR = 0.6;
/** How far the time narrows and thins by zero, as parts of the way to the font's narrowest and thinnest. */
const NARROW = 0.4;
const THIN = 0.3;
export const ALARM_RED = '#e3262b';

/**
 * The last ten seconds: the time grows sharper, narrower and thinner smoothly
 * (`progress`), while its colour and beat change in tenths (`stepped`).
 */
export function runningOut(remainingMs: number) {
  'worklet';
  const progress = Math.min(1, Math.max(0, 1 - remainingMs / 1000 / RUNNING_OUT_SECONDS));
  const stepped = Math.round(progress * 10) / 10;
  return {
    inWindow: remainingMs <= RUNNING_OUT_SECONDS * 1000,
    progress,
    stepped,
    blur: TIME_BLUR * (1 - progress),
    width: TIME_WIDTH - (TIME_WIDTH - 25) * progress * NARROW,
    weight: Math.round(TIME_WEIGHT - (TIME_WEIGHT - 100) * progress * THIN),
    /** One beat of the arc's flicker and the red alarm. */
    beatMs: 1000 * (1 - 0.55 * stepped),
  };
}

/** Each second of the last ten pops the time, more as it runs out; the last three send out a ripple. */
export function secondPop(second: number, stepped: number) {
  if (second > RUNNING_OUT_SECONDS || second < 1) return null;
  return {
    scale: 1 + (0.04 + 0.1 * stepped),
    durationMs: 300 + 200 * (1 - stepped),
    ripple: second <= 3 ? 1.8 : null,
  };
}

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

/** The arc flickers in quarter steps of each beat (`steps(2)` between 1 and its low). */
export function arcFlickerOpacity(phase: number): number {
  'worklet';
  const low = 1 - 0.6 * 0.8;
  const quarter = Math.floor((((phase % 1) + 1) % 1) * 4);
  return [1, (1 + low) / 2, low, (1 + low) / 2][quarter];
}

/** The red alarm flushes up in the first 12% of each beat and fades back. */
export function alarmOpacity(phase: number, stepped: number): number {
  'worklet';
  const strength = stepped * 0.3;
  const low = Math.min(1, strength * 0.35);
  const high = Math.min(1, strength * 0.9);
  const at = (((phase % 1) + 1) % 1);
  if (at <= 0.12) return low + (high - low) * EASE_OUT(at / 0.12);
  return high + (low - high) * EASE_OUT((at - 0.12) / 0.88);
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
}): 'restart' | 'back' | 'none' {
  if (timerSeconds && remainingMs != null && timerSeconds * 1000 - remainingMs > PREVIOUS_RESTART_AFTER_MS) return 'restart';
  return index > 0 ? 'back' : 'none';
}
