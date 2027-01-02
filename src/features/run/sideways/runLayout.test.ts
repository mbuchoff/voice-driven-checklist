import {
  balanceLines,
  fitUnit,
  futureStepLook,
  layOutWords,
  screenFrame,
  stepTextSize,
} from './runLayout';

describe('screenFrame', () => {
  it('puts the step and time on the left, the buttons in a column on the right, the top bar across, and the corner card in the lower left', () => {
    expect(screenFrame(915, 412)).toEqual({
      top: { left: 20, top: 12, width: 875, height: 46 },
      unit: { left: 20, top: 0, width: 817, height: 412 },
      buttons: { left: 855, top: 66, width: 40, height: 346 },
      corner: { left: 18, bottom: 12 },
    });
  });

  it('with Listening Off, the side-button column starts level with the top bar and reaches the bottom of the screen', () => {
    const height = 412;
    const frame = screenFrame(915, height, false);
    expect(frame.buttons.top).toBe(frame.top.top);
    expect(frame.buttons.top + frame.buttons.height).toBe(height);
  });

  it('follows a shorter, narrower screen', () => {
    const frame = screenFrame(740, 360);
    expect(frame.unit).toEqual({ left: 20, top: 0, width: 642, height: 360 });
    expect(frame.buttons).toEqual({ left: 680, top: 66, width: 40, height: 294 });
  });
});

describe('stepTextSize', () => {
  it('draws shorter steps bigger', () => {
    expect(stepTextSize('Squats')).toBe(70);
    expect(stepTextSize('Stretch while you wake up')).toBe(58);
    expect(stepTextSize('Write down three things that matter today')).toBe(48);
    expect(stepTextSize('Write down three things that matter today, then read them out')).toBe(40);
  });
});

describe('balanceLines', () => {
  it('keeps words on one line when they fit', () => {
    expect(balanceLines([100, 80, 120], 10, 400)).toEqual([[0, 1, 2]]);
  });

  it('wraps into as many lines as plain wrapping would, but as even as can be', () => {
    // Plain wrapping at 400 would give [0,1,2] (330) and [3] (90); balanced keeps two lines, evener.
    expect(balanceLines([100, 100, 110, 90], 10, 400)).toEqual([[0, 1], [2, 3]]);
  });

  it('puts a word wider than the room on a line of its own', () => {
    expect(balanceLines([50, 500, 50], 10, 300)).toEqual([[0], [1], [2]]);
  });
});

describe('layOutWords', () => {
  it('centres each line and stacks lines by the line height', () => {
    const layout = layOutWords([100, 100, 100, 90], 10, 400, 52);
    expect(layout.width).toBe(210);
    expect(layout.height).toBe(104);
    expect(layout.words).toEqual([
      { x: 0, y: 0, width: 100, line: 0 },
      { x: 110, y: 0, width: 100, line: 0 },
      { x: 5, y: 52, width: 100, line: 1 },
      { x: 115, y: 52, width: 90, line: 1 },
    ]);
  });
});

describe('fitUnit', () => {
  const unit = { width: 817, height: 412 };

  it('leaves the step and time at full size when they fit', () => {
    expect(fitUnit({ unit, stepHeight: 76, gap: 14, timeFontSize: 246.4, timeHeightPerSize: 0.86, timeWidthPerSize: 2.5, widestStep: 211 }))
      .toEqual({ timeFontSize: 246.4, scale: 1 });
  });

  it('shrinks the time first, so the step keeps its size', () => {
    const fit = fitUnit({ unit: { width: 817, height: 300 }, stepHeight: 156, gap: 14, timeFontSize: 246.4, timeHeightPerSize: 0.86, timeWidthPerSize: 2.5, widestStep: 700 });
    expect(fit.scale).toBe(1);
    expect(fit.timeFontSize).toBeCloseTo((300 - 4 - 170) / 0.86, 5);
  });

  it('shrinks the whole unit once the time is at its smallest', () => {
    const fit = fitUnit({ unit: { width: 642, height: 200 }, stepHeight: 156, gap: 14, timeFontSize: 246.4, timeHeightPerSize: 0.86, timeWidthPerSize: 2.5, widestStep: 600 });
    expect(fit.timeFontSize).toBe(34);
    expect(fit.scale).toBeCloseTo((200 - 4) / (156 + 14 + 34 * 0.86), 5);
  });

  it('keeps the time row\'s gap under a step without a timer', () => {
    expect(fitUnit({ unit: { width: 817, height: 100 }, stepHeight: 104, gap: 14, timeFontSize: null, timeHeightPerSize: 0.86, timeWidthPerSize: 2.5, widestStep: 700 }).scale)
      .toBeCloseTo(96 / 118, 5);
  });

  it('shrinks a step wider than the room', () => {
    expect(fitUnit({ unit, stepHeight: 63, gap: 14, timeFontSize: null, timeHeightPerSize: 0.86, timeWidthPerSize: 2.5, widestStep: 900 }).scale)
      .toBeCloseTo(817 / 900, 5);
  });
});

describe('futureStepLook', () => {
  it('makes each later step smaller, fainter and blurrier', () => {
    expect(futureStepLook(0)).toEqual({ opacity: 0.22, fontSize: 18, blur: 0 });
    const second = futureStepLook(1);
    expect(second.opacity).toBeCloseTo(0.22 * 0.73, 5);
    expect(second.fontSize).toBeCloseTo(18 * 0.904, 5);
    expect(second.blur).toBeCloseTo(0.3, 5);
  });
});
