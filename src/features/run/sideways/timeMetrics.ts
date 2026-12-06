import { FLEX_ASCENT, FLEX_DESCENT } from './flexMetrics';

/**
 * The time's measurements, per font size (Roboto Flex at its largest optical
 * size, tabular digits). Advances are for the resting width and weight
 * (wdth 151, wght 420), from the font file.
 */
export const TIME_FONT_SIZE = 112 * 2.2;
export const TIME_LINE_HEIGHT = 0.86;
export const TIME_LETTER_SPACING = -0.015;
/** The box's room either side of the digits. */
export const TIME_PADDING = 0.08;
const DIGIT_ADVANCE = 0.7217;
const COLON_ADVANCE = 0.2588;
/** One digit's room in the time, per font size: its advance and the letter spacing. */
export const DIGIT_ROOM = DIGIT_ADVANCE + TIME_LETTER_SPACING;
/** The font's ascent and descent, per font size. */
export const TIME_ASCENT = FLEX_ASCENT;
export const TIME_DESCENT = FLEX_DESCENT;
/** Where the swell and flips turn, down from the top of the box (CSS transform-origin 50% 55%). */
export const TIME_ORIGIN_Y = 0.55;

/** The time box's width per font size, digits and padding. */
export function timeBoxWidth(text: string): number {
  let width = 0;
  for (const char of text) width += (char === ':' ? COLON_ADVANCE : DIGIT_ADVANCE) + TIME_LETTER_SPACING;
  return width + TIME_PADDING * 2;
}

/**
 * The baseline, down from the top of the box: the line box is .86 of the
 * font size, with the font's ascent and descent centred in it.
 */
export const TIME_BASELINE = (TIME_LINE_HEIGHT - (TIME_ASCENT + TIME_DESCENT)) / 2 + TIME_ASCENT;

/** The size the time's digits are laid out (and drawn as images) at, scaled to the time's size. */
export const TIME_GLYPH_SIZE = 100;
