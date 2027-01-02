/**
 * Where everything sits on the sideways run screen (Run Round 14), worked out
 * from the screen's size and measured text, so moves between steps can glide
 * from one layout to the next. Sizes are in dp, as the prototype's px.
 */

export type Rect = { left: number; top: number; width: number; height: number };

/** The button column's width, and the room between it and the step. */
const BUTTON_WIDTH = 40;
const BUTTON_ROOM = 38;
const EDGE = 20;

export function screenFrame(
  width: number,
  height: number,
  listening = true,
  { left = 0, right = 0 }: { left?: number; right?: number } = {},
) {
  const headerTop = listening ? 12 : 15;
  const buttonTop = listening ? 66 : headerTop;
  // Give the step and its time the same centre in either landscape direction.
  // The larger cutout clearance fits on both sides of that shared unit.
  const clearance = Math.max(left, right);
  return {
    top: { left: EDGE + left, top: headerTop, width: width - left - right - EDGE * 2, height: 46 },
    unit: { left: EDGE + clearance, top: 0, width: width - 2 * clearance - EDGE - BUTTON_WIDTH - BUTTON_ROOM, height },
    buttons: { left: width - right - EDGE - BUTTON_WIDTH, top: buttonTop, width: BUTTON_WIDTH, height: height - buttonTop },
    corner: { left: 18 + left, bottom: 12 },
  };
}

/** A step's words are drawn bigger the shorter it is. */
export function stepTextSize(text: string): number {
  const length = text.length;
  if (length <= 14) return 70;
  if (length <= 28) return 58;
  if (length <= 44) return 48;
  return 40;
}

/** The step's words: weight, line height and letter spacing, per font size. */
export const STEP_LINE_HEIGHT = 1.08;
export const STEP_LETTER_SPACING = -0.03;
/** A space in the step's font (Roboto Flex 760), per font size, with its letter spacing. */
export const STEP_SPACE = 504 / 2048 + STEP_LETTER_SPACING;
/** A space in the neighbouring steps' font (Roboto Flex 700), per font size. */
export const GHOST_SPACE = 499 / 2048;

function greedyLines(widths: readonly number[], space: number, maxWidth: number): number[][] {
  const lines: number[][] = [];
  let line: number[] = [];
  let used = 0;
  widths.forEach((width, index) => {
    const needed = line.length ? used + space + width : width;
    if (line.length && needed > maxWidth) {
      lines.push(line);
      line = [index];
      used = width;
    } else {
      line.push(index);
      used = needed;
    }
  });
  if (line.length) lines.push(line);
  return lines;
}

/**
 * Breaks words into lines the way `text-wrap: balance` does: as many lines as
 * plain wrapping needs at the full width, each as close to the same width as
 * can be. Each line lists its words' indexes.
 */
export function balanceLines(widths: readonly number[], space: number, maxWidth: number): number[][] {
  const plain = greedyLines(widths, space, maxWidth);
  if (plain.length < 2) return plain;
  // The narrowest width that still needs no more lines.
  let low = Math.max(...widths);
  let high = maxWidth;
  if (greedyLines(widths, space, low).length <= plain.length) return greedyLines(widths, space, low);
  for (let i = 0; i < 24 && high - low > 0.25; i++) {
    const middle = (low + high) / 2;
    if (greedyLines(widths, space, middle).length <= plain.length) high = middle;
    else low = middle;
  }
  return greedyLines(widths, space, high);
}

export type WordBox = { x: number; y: number; width: number; line: number };

/**
 * Lays out a step's words in balanced, centred lines. Positions are relative
 * to the block, whose width is its widest line.
 */
export function layOutWords(widths: readonly number[], space: number, maxWidth: number, lineHeight: number) {
  const lines = balanceLines(widths, space, maxWidth);
  const lineWidth = (line: number[]) => line.reduce((sum, index, k) => sum + widths[index] + (k ? space : 0), 0);
  const width = Math.max(0, ...lines.map(lineWidth));
  const words: WordBox[] = [];
  lines.forEach((line, lineIndex) => {
    let x = (width - lineWidth(line)) / 2;
    line.forEach((index) => {
      words[index] = { x, y: lineIndex * lineHeight, width: widths[index], line: lineIndex };
      x += widths[index] + space;
    });
  });
  return { words, width, height: lines.length * lineHeight };
}

/** The time's smallest size before the whole unit shrinks instead. */
const TIME_MIN_SIZE = 34;

/**
 * Fits the step and time into the unit: the time gives way first, so the step
 * keeps its size; then everything shrinks together.
 */
export function fitUnit({
  unit,
  stepHeight,
  gap,
  timeFontSize,
  timeHeightPerSize,
  timeWidthPerSize,
  widestStep,
}: {
  unit: { width: number; height: number };
  stepHeight: number;
  gap: number;
  /** Null for a step without a timer. */
  timeFontSize: number | null;
  /** The time box's height and width, per font size. */
  timeHeightPerSize: number;
  timeWidthPerSize: number;
  widestStep: number;
}): { timeFontSize: number | null; scale: number } {
  let size = timeFontSize;
  if (size != null) {
    const room = unit.height - 4 - (stepHeight + gap);
    const want = Math.min(size, room / timeHeightPerSize, (unit.width - 4) / timeWidthPerSize);
    if (want < size) size = Math.max(TIME_MIN_SIZE, want);
  }
  // The time's row and its gap are there even without a timer.
  const height = stepHeight + gap + (size != null ? size * timeHeightPerSize : 0);
  const widest = Math.max(1, widestStep, size != null ? size * timeWidthPerSize : 0);
  const scale = Math.min(1, (unit.height - 4) / height, unit.width / widest);
  return { timeFontSize: size, scale };
}

/** How far back the later steps fade (the prototype's 60%). */
const FADE = 0.6;
export const FUTURE_GAP = 24;
export const GHOST_FONT_SIZE = 18;
export const GHOST_MAX_WIDTH = 680;

/** Each later step in the list sits further back: smaller, fainter and blurrier. */
export function futureStepLook(index: number) {
  return {
    opacity: 0.22 * Math.pow(1 - 0.45 * FADE, index),
    fontSize: GHOST_FONT_SIZE * Math.pow(1 - 0.16 * FADE, index),
    blur: index * 0.5 * FADE,
  };
}
