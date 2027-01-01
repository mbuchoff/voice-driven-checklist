import type { DigitSlot } from './runningOut';

type Readable<T> = { readonly value: T };

export const TIME_RECEDE_MS = 400;

export type TimeLook = {
  color: string;
  opacity: number;
  weight: number;
  outline: number;
  /** Grow the digits without moving or growing the ring. */
  scale: number;
  approach: number;
  center: number;
};

export type TimeFrame = {
  /** Centre of the time box before the step's lift. */
  x: number;
  y: number;
  fontSize: number;
  scale: number;
};

export type DigitFlip = {
  slots: DigitSlot[];
  elapsed: number;
  /** How much empty prefix room to keep during a step handoff. */
  prefixReserve?: number;
};

export type GhostState = {
  text: string;
  closing?: number;
  fraction: number;
  frame: TimeFrame;
  look: TimeLook;
  lift: number;
};

export type TimeDrawing = {
  shown: Readable<boolean>;
  frame: Readable<TimeFrame>;
  lift: Readable<number>;
  text: Readable<string>;
  flip: Readable<DigitFlip | null>;
  closing: Readable<number>;
  fraction: Readable<number>;
  look: Readable<TimeLook>;
  ring: string;
  glow: Readable<number>;
  glowColor: Readable<string>;
  steadyGlow: Readable<boolean>;
  /** The time arriving from an untimed step. */
  appear: Readable<number>;
  /** The active timer can reach full opacity while its entrance position is held. */
  arrivalOpacity: Readable<number>;
  /** The previous time receding as the next step appears. */
  ghost: Readable<GhostState | null>;
  ghostFlip: Readable<DigitFlip | null>;
  ghostT: Readable<number>;
};
