/** `x`, held between 0 and 1. */
export function clamp01(x: number) {
  'worklet';
  return Math.max(0, Math.min(1, x));
}

/** From `a` to `b`, `e` of the way (0..1). */
export function lerp(a: number, b: number, e: number) {
  'worklet';
  return a + (b - a) * e;
}
