import { useMemo } from 'react';
import { useFrameCallback, useSharedValue, type SharedValue } from 'react-native-reanimated';

/** One cycle of each looping motion, in ms (Run Round 14). */
export const WAVE_MS = 3600;
export const SWELL_MS = 8000;
export const GLOW_MS = 4000;
export const BLINK_MS = 1800;
export const LISTEN_MS = 2400;

export type RunClock = {
  /** Each motion's progress in cycles; only the fractional part matters. */
  wave: SharedValue<number>;
  swell: SharedValue<number>;
  glow: SharedValue<number>;
  blink: SharedValue<number>;
  beat: SharedValue<number>;
  listen: SharedValue<number>;
  /** ms since the screen opened, for motions that never pause (the mic). */
  now: SharedValue<number>;
  /** Set by the screen: paused, the word wave's cycle and the running-out beat. */
  paused: SharedValue<boolean>;
  waveMs: SharedValue<number>;
  beatMs: SharedValue<number>;
};

/**
 * The run screen's looping motions share one frame clock. Pausing holds the
 * word wave, the time's swell and the arc's glow where they are, as CSS's
 * animation-play-state does, and the pause blink runs instead.
 */
export function useRunClock(): RunClock {
  const wave = useSharedValue(0);
  const swell = useSharedValue(0);
  const glow = useSharedValue(0);
  const blink = useSharedValue(0);
  const beat = useSharedValue(0);
  const listen = useSharedValue(0);
  const now = useSharedValue(0);
  const paused = useSharedValue(false);
  const waveMs = useSharedValue(WAVE_MS);
  const beatMs = useSharedValue(1000);
  useFrameCallback((frame) => {
    'worklet';
    const dt = Math.min(100, frame.timeSincePreviousFrame ?? 16);
    now.value += dt;
    listen.value += dt / LISTEN_MS;
    beat.value += dt / Math.max(100, beatMs.value);
    if (paused.value) {
      blink.value += dt / BLINK_MS;
      return;
    }
    blink.value = 0;
    wave.value += dt / Math.max(100, waveMs.value);
    swell.value += dt / SWELL_MS;
    glow.value += dt / GLOW_MS;
  });
  // The same object every render: worklets that capture it aren't rebuilt.
  return useMemo(
    () => ({ wave, swell, glow, blink, beat, listen, now, paused, waveMs, beatMs }),
    [beat, beatMs, blink, glow, listen, now, paused, swell, wave, waveMs],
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
