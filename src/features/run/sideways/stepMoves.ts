import type { SharedValue } from 'react-native-reanimated';

import { GLIDE } from './bezier';
import { DIAL_LINE_HEIGHT, DIAL_LINE_WIDTH } from './repsLine';
import type { GhostLine, Scene, WordRect } from './runScene';

/**
 * Moves between steps, worked out on the UI thread from every step's layout,
 * so a press starts the motion at once: no view is created or measured when
 * the step changes. A move goes from one step to another (or restarts a
 * step's timer, direction 0) over 650 ms; `t` is its progress, 0..1.
 */

/** A word as drawn: centre, drawn width and height (font size × scale). */
export type Pose = { cx: number; cy: number; w: number; h: number; opacity: number };

export type Move = {
  from: number;
  to: number;
  direction: -1 | 0 | 1;
  /** The arriving step's words start here (the list's first line, or the line above), this faint. */
  arriveFrom: WordRect[] | null;
  arriveOpacity: number;
  /** The leaving step's words start here (where they were, even mid-flight)… */
  leaveFrom: Pose[] | null;
  /** …and land here (the line above, or the top of the list), this faint. */
  leaveTo: WordRect[] | null;
  leaveOpacity: number;
  /** A step still flying from an earlier, quick press fades out where it is. */
  fading: { step: number; poses: Pose[] } | null;
  /** The step whose reps (not confirmed) fly to the lower-left corner in this move… */
  carry: number | null;
  /** …its name flying with them, into the corner card's label (instead of its line above). */
  intoCard: boolean;
  /** …and the one already waiting there, which goes as the run moves on. */
  carryBefore: number | null;
};

/** A step change's glide (650 ms, cubic-bezier(.22,.75,.2,1)). */
export const STEP_MOVE_MS = 650;

/** What every word and line reads on the UI thread to know where it is. */
export type MoveState = {
  scenes: SharedValue<Scene[]>;
  move: SharedValue<Move>;
  t: SharedValue<number>;
  lift: SharedValue<number>;
};

/** Resting on a step (or restarting its timer: nothing moves). */
export function restingMove(step: number): Move {
  'worklet';
  return {
    from: step,
    to: step,
    direction: 0,
    arriveFrom: null,
    arriveOpacity: 1,
    leaveFrom: null,
    leaveTo: null,
    leaveOpacity: 1,
    fading: null,
    carry: null,
    intoCard: false,
    carryBefore: null,
  };
}

/**
 * Where a step's name sits in its corner card's label ("Squats · reps"), in
 * stage coordinates: its left, centre line, width and text size.
 */
export type LabelPlace = { left: number; cy: number; width: number; height: number };

/** A corner card's label, measured on screen: where its step name and its "reps" sit. */
export type CardLabel = { name: LabelPlace; reps: LabelPlace };

/** The card label's muted ink, as an opacity of the words' ink. */
export const CARD_LABEL_OPACITY = 0.57;
/** Words flying into the card's label hand over to it from this far through the move. */
const LANDING = 0.8;

/** Fades flying words out as the card's label fades in, over the end of the move. */
export function landing(t: number) {
  'worklet';
  return t < LANDING ? 1 : Math.max(0, (1 - t) / (1 - LANDING));
}

/**
 * A step's words laid along the card label's name, in reading order (a name
 * over two lines becomes one), scaled to its width and text size.
 */
function wordsInCard(words: readonly WordRect[], place: LabelPlace): WordRect[] {
  'worklet';
  const offsets: number[] = [];
  let x = 0;
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const w = word.width * word.scale;
    if (i > 0) {
      const prev = words[i - 1];
      const sameLine = Math.abs(word.cy - prev.cy) < 1;
      const gap = sameLine ? word.cx - w / 2 - (prev.cx + (prev.width * prev.scale) / 2) : 0.28 * word.fontSize * word.scale;
      x += Math.max(0, gap);
    }
    offsets.push(x);
    x += w;
  }
  const r = place.width / Math.max(1, x);
  return words.map((word, i) => {
    const w = word.width * word.scale;
    return { cx: place.left + (offsets[i] + w / 2) * r, cy: place.cy, width: w * r, fontSize: place.height, scale: 1 };
  });
}

function poseOf(rect: WordRect, opacity: number): Pose {
  'worklet';
  return { cx: rect.cx, cy: rect.cy, w: rect.width * rect.scale, h: rect.fontSize * rect.scale, opacity };
}

function blend(a: Pose, b: Pose, e: number): Pose {
  'worklet';
  return {
    cx: a.cx + (b.cx - a.cx) * e,
    cy: a.cy + (b.cy - a.cy) * e,
    w: a.w + (b.w - a.w) * e,
    h: a.h + (b.h - a.h) * e,
    opacity: a.opacity + (b.opacity - a.opacity) * e,
  };
}

/**
 * Whether step `step`'s words are drawn `t` of the way through `move`: the
 * current step's always, the leaving step's until the move ends, and those
 * of a step still flying from an earlier press while they fade.
 */
export function wordsShown(move: Move, t: number, step: number): boolean {
  'worklet';
  if (step === move.to) return true;
  if (step === move.from && move.direction !== 0 && t < 1) return true;
  return !!move.fading && step === move.fading.step && t < 0.4;
}

/** Where word `word` of step `step` is drawn, `t` of the way through `move`; null when hidden. */
export function wordPose(scenes: readonly Scene[], move: Move, t: number, step: number, word: number): Pose | null {
  'worklet';
  const scene = scenes[step];
  const rest = scene?.words[word];
  if (!rest || !wordsShown(move, t, step)) return null;
  const e = GLIDE(Math.min(1, Math.max(0, t)));
  if (step === move.to) {
    if (move.direction === 0 || t >= 1) return poseOf(rest, 1);
    const from = move.arriveFrom?.[word];
    // No line to grow out of: the step fades in (the prototype rises 30 px).
    if (!from) return blend({ ...poseOf(rest, 0), cy: rest.cy + 30 * move.direction }, poseOf(rest, 1), e);
    return blend(poseOf(from, move.arriveOpacity), poseOf(rest, 1), e);
  }
  if (step === move.from) {
    const start = move.leaveFrom?.[word] ?? poseOf(rest, 1);
    const to = move.leaveTo?.[word];
    if (!to) return blend(start, { ...start, opacity: 0 }, e);
    const pose = blend(start, poseOf(to, move.leaveOpacity), e);
    // Into the card: they hand over to its label as they land.
    return move.intoCard ? { ...pose, opacity: pose.opacity * landing(t) } : pose;
  }
  // A step still flying from an earlier press fades out where it was.
  const pose = move.fading?.poses[word];
  if (!pose) return null;
  // ease-out over 40% of the move
  const k = t / 0.4;
  return { ...pose, opacity: pose.opacity * (1 - (1 - (1 - k) * (1 - k))) };
}

/** A step's line in a layout: the line above the current step, or one in the list below. */
export function lineIn(scene: Scene, step: number): GhostLine | null {
  'worklet';
  if (scene.previous && scene.previous.stepIndex === step) return scene.previous;
  const index = step - scene.stepIndex - 1;
  return index >= 0 ? (scene.future[index] ?? null) : null;
}

/** A neighbouring step's line as drawn: centre, font size as drawn, opacity, and a drop. */
export type LinePose = { cx: number; cy: number; size: number; opacity: number };

const lineSize = (line: GhostLine) => {
  'worklet';
  return line.fontSize * line.scale;
};

/** Where step `step`'s line is drawn, `t` of the way through `move`; null when it isn't. */
export function linePose(scenes: readonly Scene[], move: Move, t: number, step: number): LinePose | null {
  'worklet';
  const after = scenes[move.to] ? lineIn(scenes[move.to], step) : null;
  if (move.direction === 0 || t >= 1) {
    return after ? { cx: after.cx, cy: after.cy, size: lineSize(after), opacity: after.opacity } : null;
  }
  // The arriving step's words fly out of its line; the leaving step's words land in its new line
  // (unless they fly into the corner card: then its line fades in on its own).
  if (step === move.to || (step === move.from && !move.intoCard)) return null;
  const before = scenes[move.from] ? lineIn(scenes[move.from], step) : null;
  const e = GLIDE(Math.max(0, t));
  if (before && after) {
    return {
      cx: before.cx + (after.cx - before.cx) * e,
      cy: before.cy + (after.cy - before.cy) * e,
      size: lineSize(before) + (lineSize(after) - lineSize(before)) * e,
      opacity: before.opacity + (after.opacity - before.opacity) * e,
    };
  }
  if (after) {
    // A new line fades in: the line above drops in from 24 px higher, a list line rises 20 px.
    const above = !!scenes[move.to].previous && scenes[move.to].previous!.stepIndex === step;
    return { cx: after.cx, cy: after.cy + (above ? -24 : 20) * (1 - e), size: lineSize(after), opacity: after.opacity * e };
  }
  if (before) {
    // The step two back leaves upward, over 70% of the move.
    const k = GLIDE(Math.min(1, t / 0.7));
    return { cx: before.cx, cy: before.cy - 24 * k, size: lineSize(before), opacity: before.opacity * (1 - k) };
  }
  return null;
}

/**
 * Plans a move from `from` to `to`, starting from wherever things are now:
 * `current` is the move under way and `t` its progress.
 */
export function planMove(
  scenes: readonly Scene[],
  from: number,
  to: number,
  current: Move,
  t: number,
  /** The leaving step's reps wait in the corner (going on, not confirmed). */
  carries = false,
  /** Where its name sits in the corner card's label, if measured: its words fly there. */
  cardName: LabelPlace | null = null,
): Move {
  'worklet';
  const direction: -1 | 0 | 1 = to > from ? 1 : to < from ? -1 : 0;
  // A card waiting in the corner stays through a timer restart.
  if (direction === 0) return { ...restingMove(to), carry: current.carry, intoCard: false, carryBefore: null };
  const before = scenes[from];
  const after = scenes[to];
  const forward = direction > 0;
  const source = forward ? before.future[0] : before.previous;
  const target = forward ? after.previous : after.future[0];
  const words = before.words.length;
  // The leaving step's words start exactly where they are on screen now.
  const leaveFrom: Pose[] = [];
  for (let i = 0; i < words; i++) {
    const pose = wordPose(scenes, current, t, from, i);
    leaveFrom.push(pose ?? poseOf(before.words[i], 1));
  }
  let fading: Move['fading'] = null;
  if (t < 1 && current.direction !== 0 && current.from !== to && current.from !== from) {
    const poses: Pose[] = [];
    const count = scenes[current.from]?.words.length ?? 0;
    for (let i = 0; i < count; i++) {
      const pose = wordPose(scenes, current, t, current.from, i);
      if (pose) poses.push(pose);
    }
    if (poses.length === count) fading = { step: current.from, poses };
  }
  const carry = carries && direction > 0 && scenes[from].reps ? from : null;
  const intoCard = carry != null && cardName != null && words > 0;
  return {
    from,
    to,
    direction,
    arriveFrom: source && source.words.length === after.words.length ? source.words : null,
    arriveOpacity: source?.opacity ?? 0,
    leaveFrom,
    leaveTo: intoCard ? wordsInCard(before.words, cardName!) : target && target.words.length === words ? target.words : null,
    leaveOpacity: intoCard ? CARD_LABEL_OPACITY : (target?.opacity ?? 0),
    fading,
    carry,
    intoCard,
    carryBefore: current.carry,
  };
}

/** The reps' resting font size, which their layout is built at (they scale from it). */
export const REPS_BASE = 20;

/** The current step's reps as drawn: top centre, scale from REPS_BASE, and opacity. */
export type RepsPose = { cx: number; top: number; scale: number; opacity: number };

function repsAt(scene: Scene, opacity: number): RepsPose | null {
  'worklet';
  const place = scene.reps;
  return place ? { cx: place.cx, top: place.top, scale: place.fontSize / REPS_BASE, opacity } : null;
}

/**
 * Where step `step`'s reps (dial or confirmed count) are drawn. Going from a
 * step with reps to another, the new step's reps glide from where the old
 * ones were (the prototype's FLIP), crossfading over the first quarter;
 * otherwise they fade in or out where they are.
 */
export function repsPose(scenes: readonly Scene[], move: Move, t: number, step: number): RepsPose | null {
  'worklet';
  const own = scenes[step] ? repsAt(scenes[step], 1) : null;
  if (!own) return null;
  const moving = move.direction !== 0 && t < 1;
  const from = scenes[move.from] ? repsAt(scenes[move.from], 1) : null;
  const to = scenes[move.to] ? repsAt(scenes[move.to], 1) : null;
  const e = GLIDE(Math.min(1, Math.max(0, t)));
  const cross = Math.min(1, Math.max(0, t) / 0.25);
  const glide = (a: RepsPose, b: RepsPose, opacity: number): RepsPose => ({
    cx: a.cx + (b.cx - a.cx) * e,
    top: a.top + (b.top - a.top) * e,
    scale: a.scale + (b.scale - a.scale) * e,
    opacity,
  });
  if (step === move.to) {
    if (!moving) return own;
    if (from && move.carry !== move.from) return glide(from, own, cross);
    return { ...own, opacity: GLIDE(Math.min(1, Math.max(0, t) / 0.5)) };
  }
  if (step === move.from && moving) {
    // Its dial flies off as the corner card; its label leaves from here (repsCarried).
    if (move.carry === step) return own;
    if (to) return glide(own, to, 1 - cross);
    return { ...own, opacity: 1 - GLIDE(Math.min(1, Math.max(0, t) / 0.4)) };
  }
  return null;
}

/**
 * How far step `step`'s reps are through flying to the corner card (eased,
 * 0..1), or null when they aren't: its dial goes as the card, and the
 * "reps" of its label flies into the card's label while the rest fades.
 */
export function repsCarried(move: Move, t: number, step: number): number | null {
  'worklet';
  if (move.carry !== step || move.direction <= 0 || t >= 1) return null;
  return GLIDE(Math.max(0, t));
}

/** The corner card's dial line, as drawn: centre, scale from the card's own size, the card's chrome and label. */
export type CarryPose = { cx: number; cy: number; scale: number; opacity: number; chrome: number; label: number };

/**
 * Where step `step`'s corner card is. It flies from the step's dial (the
 * reps' line centre, `dialFrom`) to the corner (`corner`), its background and
 * label fading in, and fades away when the run moves on again.
 */
export function carryPose(
  scenes: readonly Scene[],
  move: Move,
  t: number,
  step: number,
  corner: { cx: number; cy: number; width: number },
  unitLeft: number,
): CarryPose | null {
  'worklet';
  const rest: CarryPose = { cx: corner.cx, cy: corner.cy, scale: 1, opacity: 1, chrome: 1, label: 1 };
  if (move.carry === step) {
    // It flies in with the move that carries it; a timer restart leaves it waiting.
    if (t >= 1 || move.direction <= 0) return rest;
    const place = scenes[step]?.reps;
    if (!place) return rest;
    // The dial and ✓ line, at the step's reps size.
    const from = { cx: unitLeft + place.cx, cy: place.top + (DIAL_LINE_HEIGHT / 2) * place.fontSize, width: DIAL_LINE_WIDTH * place.fontSize };
    const e = GLIDE(Math.max(0, t));
    const k = from.width / corner.width;
    return {
      cx: from.cx + (corner.cx - from.cx) * e,
      cy: from.cy + (corner.cy - from.cy) * e,
      scale: k + (1 - k) * e,
      opacity: 1,
      chrome: e,
      // Shown as the step's name and "reps" land in it.
      label: t < LANDING ? 0 : (t - LANDING) / (1 - LANDING),
    };
  }
  if (move.carryBefore === step && move.direction !== 0 && t < 0.4) {
    return { ...rest, opacity: 1 - t / 0.4 };
  }
  return null;
}
