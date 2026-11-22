import { computeScene, ghostWordStyle, stepWordStyle, type Scene } from './runScene';
import { linePose, planMove, restingMove, wordPose } from './stepMoves';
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
