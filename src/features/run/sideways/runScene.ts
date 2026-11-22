import { RUN_FONT } from './runFonts';
import {
  fitUnit,
  FUTURE_GAP,
  futureStepLook,
  GHOST_FONT_SIZE,
  GHOST_SPACE,
  layOutWords,
  screenFrame,
  STEP_LETTER_SPACING,
  STEP_LINE_HEIGHT,
  STEP_SPACE,
  stepTextSize,
  type Rect,
} from './runLayout';
import { measureKey, type TextStyleKey } from './TextMeasurer';
import { TIME_FONT_SIZE, TIME_LINE_HEIGHT, timeBoxWidth } from './timeMetrics';
import { formatClock } from './runningOut';

/** The gap between the step and its time. */
export const STEP_TIME_GAP = 14;
/** The previous step sits this far above the current one. */
const PREVIOUS_GAP = 4;
/** A neighbouring step's line: its height (CSS min-height) and line height per font size. */
export const GHOST_LINE = 22;
export const GHOST_LINE_HEIGHT = (1900 + 500) / 2048;
/** How far everything above the reps rises while they wait for a ✓. */
export const LIFT = 30;

export const stepWordStyle = (fontSize: number): TextStyleKey => ({
  fontFamily: RUN_FONT.display760,
  fontSize,
  letterSpacing: STEP_LETTER_SPACING * fontSize,
});
export const ghostWordStyle: TextStyleKey = { fontFamily: RUN_FONT.text700, fontSize: GHOST_FONT_SIZE, letterSpacing: 0 };

export const splitWords = (text: string) => text.split(' ').filter(Boolean);

/** Every text the scene needs measured: each step's words at its own size and at the neighbours' size. */
export function textsToMeasure(steps: readonly { text: string }[]) {
  return steps.flatMap((step) =>
    splitWords(step.text).flatMap((word) => [
      { text: word, style: stepWordStyle(stepTextSize(step.text)) },
      { text: word, style: ghostWordStyle },
    ]),
  );
}

/** A word on screen: its centre, its size as laid out, and the scale it's drawn at. */
export type WordRect = { cx: number; cy: number; width: number; fontSize: number; scale: number };

export type GhostLine = {
  stepIndex: number;
  text: string;
  cx: number;
  cy: number;
  fontSize: number;
  opacity: number;
  blur: number;
  scale: number;
  /** Where each of its words is drawn (for words flying into or out of it). */
  words: WordRect[];
};

export type Scene = {
  stepIndex: number;
  unit: Rect;
  buttons: Rect;
  top: Rect;
  fontSize: number;
  /** The fit: its centre (unit coordinates) and scale. */
  fit: { cx: number; cy: number; scale: number };
  /** The step's words, and its block's visible box. */
  words: WordRect[];
  stepBox: { left: number; top: number; width: number; height: number };
  /** The time box's centre and font size; null for a step without a timer. */
  time: { cx: number; cy: number; fontSize: number; scale: number; bottom: number } | null;
  previous: GhostLine | null;
  future: GhostLine[];
  /** Where the reps sit: centre x, top, and their font size. */
  reps: { cx: number; top: number; fontSize: number } | null;
};

export type SceneInput = {
  width: number;
  height: number;
  steps: readonly { text: string; timerSeconds: number | null; targetReps: number | null }[];
  stepIndex: number;
  /** The time shown now (it sets the time box's width). */
  timeText: string | null;
  widths: Record<string, number>;
  /** The reps' measured height per font size (they're sized in em), if shown. */
  repsEmHeight: number | null;
};

function ghostWords(text: string, widths: Record<string, number>, cx: number, cy: number, fontSize: number, scale: number): WordRect[] {
  const k = fontSize / GHOST_FONT_SIZE;
  const each = splitWords(text).map((word) => (widths[measureKey(word, ghostWordStyle)] ?? 0) * k);
  const space = GHOST_SPACE * fontSize;
  const total = each.reduce((sum, w, i) => sum + w + (i ? space : 0), 0);
  let x = cx - (total * scale) / 2;
  return each.map((w) => {
    const rect = { cx: x + (w * scale) / 2, cy, width: w, fontSize, scale };
    x += (w + space) * scale;
    return rect;
  });
}

/** Lays out the whole sideways run screen for one step. */
export function computeScene({ width, height, steps, stepIndex, timeText, widths, repsEmHeight }: SceneInput): Scene {
  const frame = screenFrame(width, height);
  const unit = frame.unit;
  const step = steps[stepIndex];
  const fontSize = stepTextSize(step.text);
  const lineHeight = STEP_LINE_HEIGHT * fontSize;
  const wordWidths = splitWords(step.text).map((word) => widths[measureKey(word, stepWordStyle(fontSize))] ?? 0);
  const block = layOutWords(wordWidths, STEP_SPACE * fontSize, unit.width, lineHeight);
  const timed = !!step.timerSeconds;
  const clock = timeText ?? (timed ? formatClock(step.timerSeconds!) : '');
  const fit = fitUnit({
    unit,
    stepHeight: block.height,
    gap: STEP_TIME_GAP,
    timeFontSize: timed ? TIME_FONT_SIZE : null,
    timeHeightPerSize: TIME_LINE_HEIGHT,
    timeWidthPerSize: timeBoxWidth(clock),
    widestStep: block.width,
  });
  const timeHeight = fit.timeFontSize != null ? fit.timeFontSize * TIME_LINE_HEIGHT : 0;
  // The time's row keeps its gap even without a timer (the prototype's empty row), so an untimed step sits a little high.
  const fitHeight = block.height + STEP_TIME_GAP + timeHeight;
  // The fit is centred in the unit and scales about its centre.
  const cx = unit.width / 2;
  const cy = unit.height / 2;
  const k = fit.scale;
  const fitTop = cy - fitHeight / 2;
  const toScreenY = (y: number) => cy + (y - cy) * k;
  const toScreenX = (x: number) => cx + (x - cx) * k;

  const blockLeft = cx - block.width / 2;
  const words: WordRect[] = block.words.map((word) => ({
    cx: toScreenX(blockLeft + word.x + word.width / 2),
    cy: toScreenY(fitTop + word.y + lineHeight / 2),
    width: word.width,
    fontSize,
    scale: k,
  }));
  const stepBox = {
    left: toScreenX(blockLeft),
    top: toScreenY(fitTop),
    width: block.width * k,
    height: block.height * k,
  };

  const time = fit.timeFontSize != null
    ? {
        cx,
        cy: toScreenY(fitTop + block.height + STEP_TIME_GAP + timeHeight / 2),
        fontSize: fit.timeFontSize,
        scale: k,
        bottom: toScreenY(fitTop + fitHeight),
      }
    : null;

  // The previous step, just above the current one (inside the fit, so it scales with it).
  const before = steps[stepIndex - 1];
  const previousCy = toScreenY(fitTop - PREVIOUS_GAP - GHOST_LINE / 2);
  const previous: GhostLine | null = before
    ? {
        stepIndex: stepIndex - 1,
        text: before.text,
        cx,
        cy: previousCy,
        fontSize: GHOST_FONT_SIZE,
        opacity: 0.16,
        blur: 0,
        scale: k,
        words: ghostWords(before.text, widths, cx, previousCy - (GHOST_LINE - GHOST_FONT_SIZE * GHOST_LINE_HEIGHT) / 2 * k, GHOST_FONT_SIZE, k),
      }
    : null;

  // Every later step, listed under the current one, each further back.
  const listTop = stepBox.top + stepBox.height + FUTURE_GAP;
  const future: GhostLine[] = steps.slice(stepIndex + 1).map((later, i) => {
    const look = futureStepLook(i);
    const top = listTop + i * (GHOST_LINE + FUTURE_GAP);
    const textCy = top + (look.fontSize * GHOST_LINE_HEIGHT) / 2;
    return {
      stepIndex: stepIndex + 1 + i,
      text: later.text,
      cx,
      cy: top + GHOST_LINE / 2,
      fontSize: look.fontSize,
      opacity: look.opacity,
      blur: look.blur,
      scale: 1,
      words: i === 0 ? ghostWords(later.text, widths, cx, textCy, look.fontSize, 1) : [],
    };
  });

  // The reps sit under the time (or under the step without a timer).
  let reps: Scene['reps'] = null;
  if (step.targetReps != null) {
    let fontSize = timed ? 20 : 30;
    let top = timed ? time!.bottom + 2 : stepBox.top + stepBox.height + 22;
    const room = unit.height - 10 - top;
    if (repsEmHeight != null) {
      const height = repsEmHeight * fontSize;
      // Under a step without a timer, the reps shrink to the room below it rather than cover its words.
      if (!timed && height > room && room > 30) fontSize = (fontSize * room) / height;
      else top = Math.min(top, unit.height - height - 10);
    }
    reps = { cx, top, fontSize };
  }

  return {
    stepIndex,
    unit,
    buttons: frame.buttons,
    top: frame.top,
    fontSize,
    fit: { cx, cy, scale: k },
    words,
    stepBox,
    time,
    previous,
    future,
    reps,
  };
}

export type StepChange = {
  /** Where each of the new step's words starts, and how faint. */
  arriveFrom: WordRect[] | null;
  arriveOpacity: number;
  /** Where each of the old step's words goes, and how faint it ends. */
  leaveTo: WordRect[] | null;
  leaveOpacity: number;
  /** For each new list line: the old line it slides from (by index), or null to fade in. */
  futureFrom: (GhostLine | null)[];
  /** The new list's first line is where the old step lands (going back): it waits. */
  futureWaits: boolean;
  /** The step two back leaves upward (going on); the new previous line fades down in (going back). */
  previousLeaves: GhostLine | null;
  previousArrives: boolean;
};

/**
 * Steps move along the list: going on, the next step's words fly out of the
 * list into place and the old step's words fly into the line above; going
 * back, the reverse. The list slides one place along.
 */
export function planStepChange(before: Scene, after: Scene, direction: 1 | -1): StepChange {
  const forward = direction > 0;
  const source = forward ? before.future[0] : before.previous;
  const target = forward ? after.previous : after.future[0];
  const arriveFrom = source && source.words.length === after.words.length ? source.words : null;
  const leaveTo = target && target.words.length === before.words.length ? target.words : null;
  const futureFrom = after.future.map((_, i) => before.future[i + direction] ?? null);
  return {
    arriveFrom,
    arriveOpacity: source?.opacity ?? 0,
    leaveTo,
    leaveOpacity: target?.opacity ?? 0,
    futureFrom: forward ? futureFrom : futureFrom.map((line, i) => (i === 0 ? null : line)),
    futureWaits: !forward,
    previousLeaves: forward ? before.previous : null,
    previousArrives: !forward && !!after.previous,
  };
}
