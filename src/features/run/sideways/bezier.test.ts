import { cubicBezier, EASE_IN_OUT } from './bezier';

describe('cubicBezier', () => {
  it('starts at 0, ends at 1 and follows the curve between', () => {
    const linear = cubicBezier(0, 0, 1, 1);
    expect(linear(0.3)).toBeCloseTo(0.3, 4);
    expect(EASE_IN_OUT(0)).toBe(0);
    expect(EASE_IN_OUT(1)).toBe(1);
    expect(EASE_IN_OUT(0.5)).toBeCloseTo(0.5, 4);
    // ease-in-out is slow at the ends.
    expect(EASE_IN_OUT(0.1)).toBeLessThan(0.05);
  });
});
