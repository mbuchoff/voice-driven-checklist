import { computeScene, planStepChange, stepWordStyle, ghostWordStyle, type SceneInput } from './runScene';
import { measureKey } from './TextMeasurer';

const steps = [
  { text: 'Fill the kettle', timerSeconds: null, targetReps: null },
  { text: 'Squats', timerSeconds: 45, targetReps: 15 },
  { text: 'Open the blinds', timerSeconds: null, targetReps: null },
  { text: 'Push-ups', timerSeconds: null, targetReps: 10 },
];

// Every word 100 wide at its step's size, 30 wide in the neighbours' size.
const widths: Record<string, number> = {};
for (const step of steps) {
  const size = step.text.length <= 14 ? 70 : 58;
  for (const word of step.text.split(' ')) {
    widths[measureKey(word, stepWordStyle(size))] = 100;
    widths[measureKey(word, ghostWordStyle)] = 30;
  }
}

const scene = (stepIndex: number, extra: Partial<SceneInput> = {}) =>
  computeScene({ width: 915, height: 412, steps, stepIndex, timeText: null, widths, repsEmHeight: null, ...extra });

describe('computeScene', () => {
  it('centres the step and its time in the unit, the time 14 under the step', () => {
    const squats = scene(1);
    // 76 (one line at 70) + 14 + the time box (.86 × 246.4), centred in 412.
    const top = 206 - (75.6 + 14 + 0.86 * 246.4) / 2;
    expect(squats.words[0].cx).toBeCloseTo(408.5, 5);
    expect(squats.words[0].cy).toBeCloseTo(top + 37.8, 5);
    expect(squats.time?.cy).toBeCloseTo(top + 75.6 + 14 + (0.86 * 246.4) / 2, 5);
    expect(squats.fit.scale).toBe(1);
  });

  it('puts the previous step just above the step, and the later ones in a list below it', () => {
    const squats = scene(1);
    expect(squats.previous?.text).toBe('Fill the kettle');
    expect(squats.previous?.cy).toBeCloseTo(squats.stepBox.top - 4 - 11, 5);
    expect(squats.future.map((line) => line.text)).toEqual(['Open the blinds', 'Push-ups']);
    expect(squats.future[0].cy).toBeCloseTo(squats.stepBox.top + squats.stepBox.height + 24 + 11, 5);
    expect(squats.future[1].cy - squats.future[0].cy).toBeCloseTo(46, 5);
    expect(squats.future[1].opacity).toBeLessThan(squats.future[0].opacity);
  });

  it('lays out the list\'s first line word by word, centred', () => {
    const line = scene(1).future[0];
    // Three words of 30 and two spaces of 18 × 499/2048.
    const total = 90 + 2 * 18 * (499 / 2048);
    expect(line.words[0].cx).toBeCloseTo(408.5 - total / 2 + 15, 5);
    expect(line.words).toHaveLength(3);
  });

  it('sits a step without a timer a little above the middle, as if its time row were there', () => {
    const blinds = scene(2);
    // One line at 58 (62.64) plus the empty time row's 14, centred in 412.
    expect(blinds.stepBox.top).toBeCloseTo(206 - (62.64 + 14) / 2, 5);
    expect(blinds.time).toBeNull();
  });

  it('puts the reps just under the time, or further under a step without one', () => {
    const squats = scene(1);
    expect(squats.reps).toEqual({ cx: 408.5, top: squats.time!.bottom + 2, fontSize: 20 });
    const pushUps = scene(3);
    expect(pushUps.reps?.top).toBeCloseTo(pushUps.stepBox.top + pushUps.stepBox.height + 22, 5);
    expect(pushUps.reps?.fontSize).toBe(30);
    expect(scene(0).reps).toBeNull();
  });

  it('keeps the reps on screen, above the bottom edge', () => {
    const squats = scene(1, { repsEmHeight: 4 });
    expect(squats.reps!.top).toBeLessThanOrEqual(412 - 80 - 10);
  });
});

describe('planStepChange', () => {
  it('going on: the new step flies out of the list, the old one into the line above', () => {
    const before = scene(1);
    const after = scene(2);
    const change = planStepChange(before, after, 1);
    expect(change.arriveFrom).toEqual(before.future[0].words);
    expect(change.arriveOpacity).toBeCloseTo(0.22, 5);
    expect(change.leaveTo).toEqual(after.previous!.words);
    expect(change.leaveOpacity).toBe(0.16);
    expect(change.futureFrom).toEqual([before.future[1]]);
    expect(change.previousLeaves?.text).toBe('Fill the kettle');
  });

  it('going back: the new step flies down from the line above, the old one onto the top of the list', () => {
    const before = scene(2);
    const after = scene(1);
    const change = planStepChange(before, after, -1);
    expect(change.arriveFrom).toEqual(before.previous!.words);
    expect(change.leaveTo).toEqual(after.future[0].words);
    expect(change.futureWaits).toBe(true);
    expect(change.futureFrom).toEqual([null, before.future[0]]);
    expect(change.previousArrives).toBe(true);
  });
});
