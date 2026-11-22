import { GLIDE } from './bezier';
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
  };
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

/** Where word `word` of step `step` is drawn, `t` of the way through `move`; null when hidden. */
export function wordPose(scenes: readonly Scene[], move: Move, t: number, step: number, word: number): Pose | null {
  'worklet';
  const scene = scenes[step];
  const rest = scene?.words[word];
  if (!rest) return null;
  const e = GLIDE(Math.min(1, Math.max(0, t)));
  if (step === move.to) {
    if (move.direction === 0 || t >= 1) return poseOf(rest, 1);
    const from = move.arriveFrom?.[word];
    // No line to grow out of: the step fades in (the prototype rises 30 px).
    if (!from) return blend({ ...poseOf(rest, 0), cy: rest.cy + 30 * move.direction }, poseOf(rest, 1), e);
    return blend(poseOf(from, move.arriveOpacity), poseOf(rest, 1), e);
  }
  if (step === move.from && move.direction !== 0 && t < 1) {
    const start = move.leaveFrom?.[word] ?? poseOf(rest, 1);
    const to = move.leaveTo?.[word];
    if (!to) return blend(start, { ...start, opacity: 0 }, e);
    return blend(start, poseOf(to, move.leaveOpacity), e);
  }
  if (move.fading && step === move.fading.step && t < 0.4) {
    const pose = move.fading.poses[word];
    if (!pose) return null;
    // ease-out over 40% of the move
    const k = t / 0.4;
    return { ...pose, opacity: pose.opacity * (1 - (1 - (1 - k) * (1 - k))) };
  }
  return null;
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
  // The arriving step's words fly out of its line; the leaving step's words land in its new line.
  if (step === move.to || step === move.from) return null;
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
export function planMove(scenes: readonly Scene[], from: number, to: number, current: Move, t: number): Move {
  'worklet';
  const direction: -1 | 0 | 1 = to > from ? 1 : to < from ? -1 : 0;
  if (direction === 0) return restingMove(to);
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
  return {
    from,
    to,
    direction,
    arriveFrom: source && source.words.length === after.words.length ? source.words : null,
    arriveOpacity: source?.opacity ?? 0,
    leaveFrom,
    leaveTo: target && target.words.length === words ? target.words : null,
    leaveOpacity: target?.opacity ?? 0,
    fading,
  };
}
