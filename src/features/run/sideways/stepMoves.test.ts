import { computeScene, ghostWordStyle, stepWordStyle, type Scene } from './runScene';
import { carryPose, linePose, planMove, repsPose, restingMove, wordPose, wordsShown } from './stepMoves';
import { measureKey } from './TextMeasurer';

const steps = [
  { text: 'Fill the kettle', timerSeconds: null, targetReps: null },
  { text: 'Squats', timerSeconds: 45, targetReps: 15 },
  { text: 'Open the blinds', timerSeconds: null, targetReps: null },
  { text: 'Push-ups', timerSeconds: null, targetReps: 10 },
];
const widths: Record<string, number> = {};
for (const step of steps) {
  const size = step.text.length <= 14 ? 70 : 58;
  for (const word of step.text.split(' ')) {
    widths[measureKey(word, stepWordStyle(size))] = 100;
    widths[measureKey(word, ghostWordStyle)] = 30;
  }
}
const scenes: Scene[] = steps.map((_, stepIndex) =>
  computeScene({ width: 915, height: 412, steps, stepIndex, timeText: null, widths, repsEmHeight: null }),
);

describe('wordPose', () => {
  it('shows only the current step\'s words at rest, where its layout puts them', () => {
    const rest = restingMove(1);
    expect(wordPose(scenes, rest, 1, 1, 0)).toEqual({ cx: scenes[1].words[0].cx, cy: scenes[1].words[0].cy, w: 100, h: 70, opacity: 1 });
    expect(wordPose(scenes, rest, 1, 2, 0)).toBeNull();
    expect(wordPose(scenes, rest, 1, 0, 0)).toBeNull();
  });

  it('going on: grows the next step out of the list\'s first line, and shrinks the old one into the line above', () => {
    const move = planMove(scenes, 1, 2, restingMove(1), 1);
    const start = wordPose(scenes, move, 0, 2, 0)!;
    expect(start.cx).toBeCloseTo(scenes[1].future[0].words[0].cx, 5);
    expect(start.h).toBeCloseTo(18, 5);
    expect(start.opacity).toBeCloseTo(0.22, 5);
    expect(wordPose(scenes, move, 1, 2, 0)!.opacity).toBe(1);

    const leaving = wordPose(scenes, move, 0.999999, 1, 0)!;
    expect(leaving.cx).toBeCloseTo(scenes[2].previous!.words[0].cx, 3);
    expect(leaving.opacity).toBeCloseTo(0.16, 3);
    expect(wordPose(scenes, move, 1, 1, 0)).toBeNull();
  });

  it('a quick second press starts the leaving words from where they are mid-flight', () => {
    const first = planMove(scenes, 1, 2, restingMove(1), 1);
    const midway = wordPose(scenes, first, 0.2, 2, 0)!;
    const second = planMove(scenes, 2, 3, first, 0.2);
    expect(second.leaveFrom![0]).toEqual(midway);
    // The step that was still leaving fades out where it was.
    expect(second.fading?.step).toBe(1);
  });
});

describe('wordsShown', () => {
  it('says a step\'s words are drawn exactly when wordPose places them', () => {
    const first = planMove(scenes, 1, 2, restingMove(1), 1);
    const second = planMove(scenes, 2, 3, first, 0.2);
    const cases = [
      { move: restingMove(1), t: 1 },
      { move: first, t: 0 },
      { move: first, t: 0.5 },
      { move: first, t: 1 },
      { move: second, t: 0.1 },
      { move: second, t: 0.5 },
      { move: planMove(scenes, 3, 1, restingMove(3), 1), t: 0.3 },
    ];
    for (const { move, t } of cases) {
      for (let step = 0; step < steps.length; step++) {
        expect([step, t, wordsShown(move, t, step)]).toEqual([step, t, wordPose(scenes, move, t, step, 0) != null]);
      }
    }
  });
});

describe('linePose', () => {
  it('slides the list one place along, and hides the lines words fly out of and into', () => {
    const move = planMove(scenes, 1, 2, restingMove(1), 1);
    // Push-ups was second in the list; it ends first.
    const start = linePose(scenes, move, 0, 3)!;
    expect(start.cy).toBeCloseTo(scenes[1].future[1].cy, 5);
    const end = linePose(scenes, move, 1, 3)!;
    expect(end.cy).toBeCloseTo(scenes[2].future[0].cy, 5);
    expect(linePose(scenes, move, 0.5, 2)).toBeNull();
    expect(linePose(scenes, move, 0.5, 1)).toBeNull();
    // Landed: Squats is the line above.
    expect(linePose(scenes, move, 1, 1)!.cy).toBeCloseTo(scenes[2].previous!.cy, 5);
  });

  it('sends the step two back upward', () => {
    const move = planMove(scenes, 1, 2, restingMove(1), 1);
    const start = linePose(scenes, move, 0, 0)!;
    expect(start.cy).toBeCloseTo(scenes[1].previous!.cy, 5);
    expect(linePose(scenes, move, 0.7, 0)!.opacity).toBeCloseTo(0, 5);
    expect(linePose(scenes, move, 1, 0)).toBeNull();
  });
});

describe('repsPose', () => {
  it('shows only the current step\'s reps at rest', () => {
    expect(repsPose(scenes, restingMove(1), 1, 1)).toEqual({ cx: scenes[1].reps!.cx, top: scenes[1].reps!.top, scale: 1, opacity: 1 });
    expect(repsPose(scenes, restingMove(1), 1, 3)).toBeNull();
  });

  it('between two steps with reps, the new reps glide from where the old ones were, crossfading', () => {
    const move = planMove(scenes, 3, 1, restingMove(3), 1);
    const start = repsPose(scenes, move, 0, 1)!;
    expect(start.top).toBeCloseTo(scenes[3].reps!.top, 5);
    expect(start.scale).toBeCloseTo(scenes[3].reps!.fontSize / 20, 5);
    expect(start.opacity).toBe(0);
    expect(repsPose(scenes, move, 0.25, 1)!.opacity).toBe(1);
    expect(repsPose(scenes, move, 0.25, 3)!.opacity).toBe(0);
    expect(repsPose(scenes, move, 1, 1)!.top).toBeCloseTo(scenes[1].reps!.top, 5);
  });

  it('reps not confirmed, going on, fly off as the corner card instead', () => {
    const move = planMove(scenes, 1, 2, restingMove(1), 1, true);
    expect(move.carry).toBe(1);
    expect(repsPose(scenes, move, 0.1, 1)).toBeNull();
    const corner = { cx: 120, cy: 360, width: 188 };
    const start = carryPose(scenes, move, 0, 1, corner, 20)!;
    expect(start.cx).toBeCloseTo(20 + scenes[1].reps!.cx, 5);
    expect(start.chrome).toBe(0);
    expect(carryPose(scenes, move, 1, 1, corner, 20)).toEqual({ cx: 120, cy: 360, scale: 1, opacity: 1, chrome: 1, label: 1 });
    // Moving on again, the card goes.
    const next = planMove(scenes, 2, 3, move, 1);
    expect(next.carryBefore).toBe(1);
    expect(carryPose(scenes, next, 0.2, 1, corner, 20)!.opacity).toBeCloseTo(0.5, 5);
    expect(carryPose(scenes, next, 0.5, 1, corner, 20)).toBeNull();
  });
});
