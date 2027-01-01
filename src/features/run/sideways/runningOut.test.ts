import { canBlur } from './runBlur';
import {
  countdownFlipMs,
  countdownFlipPlan,
  digitFlipPlan,
  formatClock,
  largestTimeScaleForWeight,
  mixColor,
  runButtonBrightness,
  runningOut,
} from './runningOut';

describe('formatClock', () => {
  it('shows minutes and seconds, rounding the time left up', () => {
    expect(formatClock(90)).toBe('1:30');
    expect(formatClock(44.2)).toBe('0:45');
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(912)).toBe('15:12');
  });
});

describe('runningOut', () => {
  it('keeps the digits at their resting size, weight and outline before the last ten seconds', () => {
    expect(runningOut(11_000)).toMatchObject({
      scale: 1, weight: 420, outline: 0.05, red: 0, darkness: 0, blur: 0, center: 0,
    });
  });

  it('speeds up the digits’ growth and the background’s darkening as the countdown approaches zero', () => {
    const halfway = runningOut(5_000);
    const approach = Math.pow(0.5, 1.5);
    expect(halfway.scale).toBeCloseTo(1 + 1.2 * approach);
    expect(halfway.weight).toBeCloseTo(420 - 200 * approach);
    expect(halfway.outline).toBeCloseTo(0.05 + 0.2 * approach);
    expect(halfway.darkness).toBeCloseTo(0.9 * approach);
    expect(halfway.blur).toBeCloseTo(10 * approach);
    expect(halfway.red).toBeCloseTo(Math.pow(approach, 0.25));
    expect(runningOut(1_000).scale).toBeGreaterThan(halfway.scale);
    expect(runningOut(0)).toMatchObject({
      scale: 2.2, weight: 220, outline: 0.25, red: 1, darkness: 0.9, blur: 10, center: 1,
    });
  });

  it('starts centering the ones digit with nine and a half seconds left and finishes two seconds later', () => {
    expect(runningOut(10_000).center).toBe(0);
    expect(runningOut(9500).center).toBe(0);
    expect(runningOut(8500).center).toBeGreaterThan(0);
    expect(runningOut(8500).center).toBeLessThan(1);
    expect(runningOut(7500).center).toBe(1);
  });

  it('rounding the font weight to the nearest ten still allows the largest digit scale at that weight', () => {
    const weightStep = 10;
    for (let ms = 0; ms <= 10_000; ms += 50) {
      const { scale, weight } = runningOut(ms);
      const rounded = Math.round(weight / weightStep) * weightStep;
      expect(largestTimeScaleForWeight(rounded, weightStep)).toBeGreaterThanOrEqual(scale);
    }
    expect(largestTimeScaleForWeight(220, weightStep)).toBeCloseTo(2.2);
    expect(largestTimeScaleForWeight(320, weightStep)).toBeCloseTo(1.63);
    expect(largestTimeScaleForWeight(420, weightStep)).toBeCloseTo(1.03);
  });
});

it('the countdown dimming curve for buttons slows to a steady level at about three seconds left', () => {
  const brightnessAt = (ms: number) => runButtonBrightness(runningOut(ms).darkness, 1);
  const hold = 1 - runningOut(3_000).darkness;

  expect(brightnessAt(3_500)).toBe(1 - runningOut(3_500).darkness);
  expect(brightnessAt(3_000)).toBeLessThan(hold + 0.01);
  expect(brightnessAt(2_500)).toBe(hold);
  expect(brightnessAt(0)).toBe(hold);
  // Brightness keeps falling as it approaches the hold, but more slowly.
  const dropBeforeHold = brightnessAt(2_850) - brightnessAt(2_800);
  expect(dropBeforeHold).toBeGreaterThan(0);
  expect(dropBeforeHold).toBeLessThan(brightnessAt(3_250) - brightnessAt(3_200));
  expect(brightnessAt(2_750) - brightnessAt(2_700)).toBeLessThan(dropBeforeHold);
});

it('with nine seconds left, the "0:1" prefix flips away while the ones digit turns from 0 to 9', () => {
  const duration = countdownFlipMs(9);
  const slots = countdownFlipPlan('0:10', '9', duration);
  expect(slots.map(({ from, to }) => [from, to])).toEqual([['0', ''], [':', ''], ['1', ''], ['0', '9']]);
  expect(slots.map(({ outDelay }) => outDelay)).toEqual([0, 0, 0, 0]);
  expect(countdownFlipMs(10)).toBe(250);
  expect(countdownFlipMs(1)).toBe(50);
});

describe('mixColor', () => {
  it('mixes two colours like color-mix in sRGB', () => {
    expect(mixColor('#e3262b', '#e97755', 0)).toBe('rgb(233, 119, 85)');
    expect(mixColor('#e3262b', '#e97755', 1)).toBe('rgb(227, 38, 43)');
    expect(mixColor('#000000', '#ffffff', 0.5)).toBe('rgb(128, 128, 128)');
  });
});

describe('digitFlipPlan', () => {
  it('flips only the digits that change, left to right', () => {
    const plan = digitFlipPlan('0:45', '0:40', 900);
    expect(plan.map((slot) => slot.changed)).toEqual([false, false, false, true]);
    expect(plan[3]).toMatchObject({ from: '5', to: '0', outDelay: 0, outMs: 315, inDelay: 315, inMs: 315, widthWindow: null });
  });

  it('staggers several changing digits across the change', () => {
    const plan = digitFlipPlan('1:30', '0:45', 900);
    const changed = plan.filter((slot) => slot.changed);
    expect(changed.map((slot) => slot.outDelay)).toEqual([0, 135, 270]);
  });

  it('opens room for a digit that appears before it lands, and closes room for one that goes after it leaves', () => {
    const grow = digitFlipPlan('0:34', '15:12', 900);
    expect(grow[0]).toMatchObject({ from: '', to: '1', widthWindow: { delay: 0, ms: 315 } });
    const shrink = digitFlipPlan('15:12', '0:34', 900);
    expect(shrink[0]).toMatchObject({ from: '1', to: '', widthWindow: { delay: 315, ms: 315 } });
  });
});


it('allows countdown background blur starting at Android 12 and keeps the darkening curve independent of blur', () => {
  expect(canBlur('android', 30)).toBe(false);
  expect(canBlur('android', 31)).toBe(true);
  expect(runningOut(1000).darkness).toBeGreaterThan(0);
});
