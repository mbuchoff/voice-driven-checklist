import { Easing } from 'react-native-reanimated';

/**
 * A CSS `cubic-bezier()` timing function, usable on the UI thread, for
 * animations driven frame by frame (the word wave, the time's swell, the
 * alarm) rather than by a single withTiming.
 *
 * The returned worklet captures only numbers: on Android a worklet runs on
 * the UI thread, where plain functions captured from the JS thread can't be
 * called.
 */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number) {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  return (x: number) => {
    'worklet';
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    // Newton's method for the curve's t at x, then bisection if it stalls.
    let t = x;
    let found = false;
    for (let i = 0; i < 8; i++) {
      const error = ((ax * t + bx) * t + cx) * t - x;
      if (Math.abs(error) < 1e-6) {
        found = true;
        break;
      }
      const slope = (3 * ax * t + 2 * bx) * t + cx;
      if (Math.abs(slope) < 1e-6) break;
      t -= error / slope;
    }
    if (!found) {
      let low = 0;
      let high = 1;
      t = x;
      for (let i = 0; i < 30; i++) {
        const value = ((ax * t + bx) * t + cx) * t;
        if (Math.abs(value - x) < 1e-6) break;
        if (value < x) low = t;
        else high = t;
        t = (low + high) / 2;
      }
    }
    return ((ay * t + by) * t + cy) * t;
  };
}

/** CSS `ease-in-out`, `ease-out` and the run screen's glide (`cubic-bezier(.22,.75,.2,1)`). */
export const EASE_IN_OUT = cubicBezier(0.42, 0, 0.58, 1);
export const EASE_OUT = cubicBezier(0, 0, 0.58, 1);
export const GLIDE = cubicBezier(0.22, 0.75, 0.2, 1);
/** The same glide, for Reanimated's timings. */
export const GLIDE_EASING = Easing.bezier(0.22, 0.75, 0.2, 1);
