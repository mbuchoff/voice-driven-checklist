import { computeScene, ghostWordStyle, stepWordStyle, type Scene } from './runScene';
import { screenFrame } from './runLayout';
import { cornerPose, CARD_LABEL_OPACITY, linePose, planMove, repsToCorner, repsPose, restingMove, wordPose, wordsShown } from './stepMoves';
import { measureKey } from './TextMeasurer';

const { unit } = screenFrame(915, 412);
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
  computeScene({ unit, steps, stepIndex, widths, repsEmHeight: null }),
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
    expect(move.toCorner).toBe(1);
    // Its reps stay where they were (their label leaves from there); the dial flies as the card.
    expect(repsPose(scenes, move, 0.1, 1)).toEqual({ cx: scenes[1].reps!.cx, top: scenes[1].reps!.top, scale: 1, opacity: 1 });
    expect(repsToCorner(move, 0.1, 1)).toBeGreaterThan(0);
    expect(repsToCorner(move, 1, 1)).toBeNull();
    expect(repsToCorner(move, 0.1, 2)).toBeNull();
    const corner = { cx: 120, cy: 360, width: 188 };
    const start = cornerPose(scenes, move, 0, 1, corner)!;
    expect(start.cx).toBeCloseTo(scenes[1].reps!.cx, 5);
    expect(start.chrome).toBe(0);
    expect(cornerPose(scenes, move, 1, 1, corner)).toEqual({ cx: 120, cy: 360, scale: 1, opacity: 1, chrome: 1, label: 1 });
    // Restarting the next step's timer, the card stays where it waits.
    const restart = planMove(scenes, 2, 2, move, 1);
    expect(cornerPose(scenes, restart, 0, 1, corner)).toEqual({ cx: 120, cy: 360, scale: 1, opacity: 1, chrome: 1, label: 1 });
    // Moving on again, the card goes.
    const next = planMove(scenes, 2, 3, move, 1);
    expect(next.waitingBefore).toBe(1);
    expect(cornerPose(scenes, next, 0.2, 1, corner)!.opacity).toBeCloseTo(0.5, 5);
    expect(cornerPose(scenes, next, 0.5, 1, corner)).toBeNull();
  });
});

describe('a step whose reps go to the corner card', () => {
  // The card's label "Squats · reps": where "Squats" sits, in stage coordinates.
  const place = { left: 30, cy: 330, width: 48, height: 11.5 };

  it('flies its name into the card\'s label, landing there as the label fades in', () => {
    const move = planMove(scenes, 1, 2, restingMove(1), 1, true, place);
    expect(move.intoCard).toBe(true);
    const start = wordPose(scenes, move, 0, 1, 0)!;
    expect(start.cx).toBeCloseTo(scenes[1].words[0].cx, 5);
    expect(start.opacity).toBe(1);

    const landing = wordPose(scenes, move, 0.8, 1, 0)!;
    expect(landing.opacity).toBeCloseTo(CARD_LABEL_OPACITY, 1);
    const end = wordPose(scenes, move, 0.999999, 1, 0)!;
    expect(end.cx).toBeCloseTo(place.left + place.width / 2, 3);
    expect(end.cy).toBeCloseTo(place.cy, 3);
    expect(end.w).toBeCloseTo(place.width, 3);
    expect(end.h).toBeCloseTo(place.height, 3);
    expect(end.opacity).toBeCloseTo(0, 3);

    const corner = { cx: 120, cy: 360, width: 188 };
    expect(cornerPose(scenes, move, 0.8, 1, corner)!.label).toBe(0);
    expect(cornerPose(scenes, move, 1, 1, corner)!.label).toBe(1);
  });

  it('lets its faint line above the next step fade in on its own', () => {
    const move = planMove(scenes, 1, 2, restingMove(1), 1, true, place);
    const line = scenes[2].previous!;
    expect(line.stepIndex).toBe(1);
    expect(linePose(scenes, move, 0, 1)!.opacity).toBe(0);
    const end = linePose(scenes, move, 0.999999, 1)!;
    expect(end.cy).toBeCloseTo(line.cy, 3);
    expect(end.opacity).toBeCloseTo(line.opacity, 3);
  });

  it('keeps a name of several words in order along the label', () => {
    const twoWords: Scene[] = scenes.map((scene) => ({ ...scene }));
    const [a, b] = [scenes[0].words[0], scenes[0].words[1]];
    twoWords[1] = { ...scenes[1], words: [a, b], reps: scenes[1].reps };
    twoWords[2] = { ...scenes[2], previous: scenes[2].previous && { ...scenes[2].previous, words: [a, b] } };
    const move = planMove(twoWords, 1, 2, restingMove(1), 1, true, place);
    const first = wordPose(twoWords, move, 0.999999, 1, 0)!;
    const second = wordPose(twoWords, move, 0.999999, 1, 1)!;
    expect(first.cx - first.w / 2).toBeCloseTo(place.left, 3);
    expect(second.cx + second.w / 2).toBeCloseTo(place.left + place.width, 3);
    expect(first.cx + first.w / 2).toBeLessThan(second.cx - second.w / 2);
  });

  it('without a measured label, leaves as before: into its line above the next step', () => {
    const move = planMove(scenes, 1, 2, restingMove(1), 1, true);
    expect(move.intoCard).toBe(false);
    const end = wordPose(scenes, move, 0.999999, 1, 0)!;
    expect(end.cx).toBeCloseTo(scenes[2].previous!.words[0].cx, 3);
  });
});
