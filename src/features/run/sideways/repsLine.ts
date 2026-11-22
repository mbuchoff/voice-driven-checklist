/**
 * The reps line's measurements, in em: the dial, the gap and the ✓ beside
 * it. The dial, a step's reps, the corner card, "All done" and the corner
 * card's flight all size themselves from these.
 */

/** The dial's picked number (and a confirmed count on "All done"), and a step's confirmed count. */
export const PICKED_SIZE = 1.35;
export const COUNT_SIZE = 1.5;
/** One number's room on the dial, and the dial's size. */
export const DIAL_ITEM = 1.8;
export const DIAL_WIDTH = 9.5;
export const DIAL_HEIGHT = 2.3;
/** The ✓ button's size, the circle drawn in it, and its tick. */
export const CONFIRM_SIZE = 2;
export const CHECK_CIRCLE = CONFIRM_SIZE * 0.95;
export const CHECK_TICK = 1.05 * 0.95;
/** The gap between the dial and its ✓; the corner card's line is a touch tighter (the prototype's `.carry .dline`). */
export const DIAL_GAP = 0.35;
export const CARD_DIAL_GAP = 0.3;
/** The whole line: dial, gap and ✓. */
export const DIAL_LINE_WIDTH = DIAL_WIDTH + DIAL_GAP + CHECK_CIRCLE;
export const DIAL_LINE_HEIGHT = DIAL_HEIGHT;
