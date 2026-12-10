import { useMemo } from 'react';
import { useFrameCallback, useSharedValue, type SharedValue } from 'react-native-reanimated';

/** One cycle of each looping motion, in ms (Run Round 14). */
export const WAVE_MS = 3600;
export const SWELL_MS = 8000;
export const GLOW_MS = 4000;
export const BLINK_MS = 1800;
export const LISTEN_MS = 2400;

export type RunClock = {
  /** Time driving the word wave, swelling digits and ring glow. */
  elapsed: SharedValue<number>;
  /** Time driving the blink during this pause. */
  pauseElapsed: SharedValue<number>;
  /** ms since the screen opened, for motions that never pause (the mic). */
  now: SharedValue<number>;
  /** Set by the screen to hold the motions while paused. */
  paused: SharedValue<boolean>;
};

/**
 * The run screen's looping motions share one frame clock. Pausing holds the
 * word wave, the time's swell and the arc's glow where they are, as CSS's
 * animation-play-state does, and the pause blink runs instead.
 */
export function useRunClock(): RunClock {
  const elapsed = useSharedValue(0);
  const pauseElapsed = useSharedValue(0);
  const now = useSharedValue(0);
  const paused = useSharedValue(false);
  useFrameCallback((frame) => {
    'worklet';
    const dt = Math.min(100, frame.timeSincePreviousFrame ?? 16);
    now.value += dt;
    if (paused.value) {
      pauseElapsed.value += dt;
      return;
    }
    if (pauseElapsed.value !== 0) pauseElapsed.value = 0;
    elapsed.value += dt;
  });
  // The same object every render: worklets that capture it aren't rebuilt.
  return useMemo(
    () => ({ elapsed, pauseElapsed, now, paused }),
    [elapsed, pauseElapsed, now, paused],
  );
}

/**
 * A CSS keyframe loop `0%, 100% { a } 50% { b }` with ease-in-out between, at
 * `phase` cycles.
 */
export function pingPong(phase: number, a: number, b: number, ease: (t: number) => number): number {
  'worklet';
  const p = ((phase % 1) + 1) % 1;
  return p < 0.5 ? a + (b - a) * ease(p * 2) : b + (a - b) * ease((p - 0.5) * 2);
}
