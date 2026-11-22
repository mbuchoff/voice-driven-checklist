import type { SharedValue } from 'react-native-reanimated';

import { TIME_LINE_HEIGHT } from './timeMetrics';

type Readable<T> = Readonly<SharedValue<T>>;

/**
 * Everything the time canvas draws, as shared values the run screen animates.
 * The canvas only draws; the screen decides what moves (RunTimeCanvas).
 */
export type TimeLook = {
  /** Digit colour, opacity (the pause blink) and blur. */
  color: string;
  opacity: number;
  blur: number;
  /** Roboto Flex width and weight. */
  width: number;
  weight: number;
  /** The slow swell and the per-second pop, multiplied. */
  swell: number;
  pop: number;
  /** The arc: its track's colour (it stays green), its fill's colour, flicker opacity and glow (drop-shadow radius, px). */
  trackColor: string;
  arcColor: string;
  arcOpacity: number;
  glow: number;
  glowColor: string;
};

export type TimeFrame = {
  /** The time box's centre on screen, before the lift, and its size. */
  x: number;
  y: number;
  fontSize: number;
  /** The unit's fit scale. */
  scale: number;
};

export type FlipState = {
  /** Where each flip started (ms on the flip clock) and its plan. */
  slots: { from: string; to: string; changed: boolean; outDelay: number; outMs: number; inDelay: number; inMs: number; widthWindow: { delay: number; ms: number } | null }[];
};

export type GhostState = {
  text: string;
  fraction: number;
  frame: TimeFrame;
  look: TimeLook;
};

/** A ripple: how far it spreads, and when it started (ms on the run clock). */
export type RippleState = { to: number; start: number };

export type TimeDrawing = {
  /** Whether the current step has a time box at all. */
  shown: Readable<boolean>;
  frame: Readable<TimeFrame>;
  lift: Readable<number>;
  text: Readable<string>;
  /** A running digit flip and its clock (ms since it started). */
  flip: Readable<FlipState | null>;
  flipT: Readable<number>;
  /** A digit that went (10:00 → 9:59): its room closing, 0..1, and its width in em. */
  closing: Readable<number>;
  closingWidth: Readable<number>;
  fraction: Readable<number>;
  look: Readable<TimeLook>;
  /** The box arriving (0 → 1) from an untimed step. */
  appear: Readable<number>;
  /** The last step's time receding where it was (0 → 1). */
  ghost: Readable<GhostState | null>;
  ghostT: Readable<number>;
  /** Ripples spreading from the time (800 ms each), on the run clock. */
  ripples: Readable<RippleState[]>;
  now: Readable<number>;
  rippleColor: Readable<string>;
};

export { TIME_LINE_HEIGHT };
