import {
  alarmOpacity,
  arcFlickerOpacity,
  digitFlipPlan,
  formatClock,
  mixColor,
  previousMove,
  runningOut,
  secondPop,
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
  it('is calm until the last ten seconds', () => {
    expect(runningOut(11_000)).toEqual({ inWindow: false, progress: 0, stepped: 0, blur: 0.6, width: 151, weight: 420, beatMs: 1000 });
  });

  it('turns sharper, narrower and thinner smoothly as the time runs out', () => {
    const half = runningOut(5_000);
    expect(half.inWindow).toBe(true);
    expect(half.progress).toBeCloseTo(0.5, 5);
    expect(half.blur).toBeCloseTo(0.3, 5);
    expect(half.width).toBeCloseTo(151 - 126 * 0.5 * 0.4, 5);
    expect(half.weight).toBe(Math.round(420 - 320 * 0.5 * 0.3));
    expect(runningOut(0).width).toBeCloseTo(100.6, 5);
  });

  it('steps its colour and beat in tenths, and beats faster', () => {
    const late = runningOut(2_450);
    expect(late.stepped).toBe(0.8);
    expect(late.beatMs).toBeCloseTo(1000 * (1 - 0.55 * 0.8), 5);
  });
});

describe('secondPop', () => {
  it('pops a little at first and more as the time runs out, quicker each time', () => {
    const early = secondPop(9, 0.1);
    expect(early?.scale).toBeCloseTo(1.05, 5);
    expect(early?.durationMs).toBeCloseTo(480, 5);
    expect(early?.ripple).toBeNull();
    expect(secondPop(2, 0.8)?.ripple).toBe(1.8);
    expect(secondPop(11, 0)).toBeNull();
    expect(secondPop(0, 1)).toBeNull();
  });
});

describe('mixColor', () => {
  it('mixes two colours like color-mix in sRGB', () => {
    expect(mixColor('#e3262b', '#e97755', 0)).toBe('rgb(233, 119, 85)');
    expect(mixColor('#e3262b', '#e97755', 1)).toBe('rgb(227, 38, 43)');
    expect(mixColor('#000000', '#ffffff', 0.5)).toBe('rgb(128, 128, 128)');
  });
});

describe('arcFlickerOpacity', () => {
  it('steps through the flicker in quarters of a beat', () => {
    expect([0, 0.3, 0.6, 0.9].map((phase) => arcFlickerOpacity(phase))).toEqual([1, 0.76, 0.52, 0.76]);
  });
});

describe('alarmOpacity', () => {
  it('flushes up quickly at the start of each beat and fades back', () => {
    expect(alarmOpacity(0, 1)).toBeCloseTo(0.3 * 0.35, 5);
    expect(alarmOpacity(0.12, 1)).toBeCloseTo(0.3 * 0.9, 5);
    expect(alarmOpacity(0.5, 0)).toBe(0);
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

describe('previousMove', () => {
  it('restarts a timed step more than 2 s in', () => {
    expect(previousMove({ index: 3, timerSeconds: 45, remainingMs: 42_900 })).toBe('restart');
  });

  it('goes back a step in a timed step\'s first 2 s, or from a step without a timer', () => {
    expect(previousMove({ index: 3, timerSeconds: 45, remainingMs: 43_000 })).toBe('back');
    expect(previousMove({ index: 3, timerSeconds: null, remainingMs: null })).toBe('back');
  });

  it('does nothing on the first step in its first 2 s', () => {
    expect(previousMove({ index: 0, timerSeconds: 90, remainingMs: 89_000 })).toBe('none');
    expect(previousMove({ index: 0, timerSeconds: null, remainingMs: null })).toBe('none');
  });
});
