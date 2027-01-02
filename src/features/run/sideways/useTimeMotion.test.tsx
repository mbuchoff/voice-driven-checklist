import { act, renderHook } from '@testing-library/react-native';
import { useRef } from 'react';
import type { DerivedValue, SharedValue } from 'react-native-reanimated';

import { RUN_COLORS } from './runColors';
import { computeScene } from './runScene';
import { countdownFlipMs, runningOut, ZERO_FLIP_MS } from './runningOut';
import type { StepMove } from '../types';
import type { RunClock } from './useRunClock';
import type { StepCountdown } from '../useStepCountdown';

type Timing = { to: number; duration: number; easing?: (phase: number) => number; finish?: (finished: boolean) => void };
const pending = new Set<(ms: number) => void>();
const reactions = new Set<() => void>();
const animation = jest.requireMock<typeof import('react-native-reanimated')>('react-native-reanimated');
const worklets = jest.requireMock<typeof import('react-native-worklets')>('react-native-worklets');
let useTimeMotion: typeof import('./useTimeMotion').useTimeMotion;

function motionValue<T>(initial: T): SharedValue<T> {
  let value = initial;
  let advance: ((ms: number) => void) | undefined;
  return {
    get value() { return value; },
    set value(next: T) {
      if (advance) pending.delete(advance);
      if (!next || typeof next !== 'object' || !('to' in next) || !('duration' in next)) {
        value = next;
        return;
      }
      const { to, duration, easing, finish } = next as Timing;
      const from = Number(value);
      let elapsed = 0;
      advance = (ms) => {
        elapsed += ms;
        const phase = Math.min(1, elapsed / duration);
        value = (from + (to - from) * (easing?.(phase) ?? phase)) as T;
        if (phase === 1) {
          pending.delete(advance!);
          finish?.(true);
        }
      };
      pending.add(advance);
    },
  } as SharedValue<T>;
}

beforeAll(() => {
  jest.spyOn(worklets, 'scheduleOnUI').mockImplementation((work, ...args) => work(...args));
  jest.spyOn(animation, 'useSharedValue').mockImplementation((initial) => useRef(motionValue(initial)).current);
  jest.spyOn(animation, 'useDerivedValue').mockImplementation((read) => ({ get value() { return read(); } }) as DerivedValue<unknown>);
  jest.spyOn(animation, 'useAnimatedReaction').mockImplementation((read, react) => {
    const previous = useRef<ReturnType<typeof read> | null>(null);
    const check = useRef<() => void>(() => {});
    check.current = () => {
      const next = read();
      if (next !== previous.current) react(next, previous.current);
      previous.current = next;
    };
    const run = useRef(() => check.current());
    reactions.add(run.current);
  });
  jest.spyOn(animation, 'withTiming').mockImplementation((to, config, finish) => ({
    to, duration: config?.duration ?? 300, easing: config?.easing, finish,
  }) as never);
  jest.spyOn(animation, 'cancelAnimation').mockImplementation((phase) => { phase.value = phase.value; });
  useTimeMotion = jest.requireActual<typeof import('./useTimeMotion')>('./useTimeMotion').useTimeMotion;
});

afterEach(() => {
  pending.clear();
  reactions.clear();
});

afterAll(() => jest.restoreAllMocks());

function advance(ms: number) {
  act(() => {
    for (const tick of [...pending]) tick(ms);
    for (const check of reactions) check();
  });
}

function renderTimeMotion(from: number | null, to: number | null, ...following: (number | null)[]) {
  const clock: RunClock = { elapsed: motionValue(0), pauseElapsed: motionValue(0), now: motionValue(0), paused: motionValue(false) };
  const unit = { width: 600, height: 320 };
  const steps = [from, to, ...following].map((timerSeconds, index) => ({
    id: String(index), order: index, text: `Step ${index + 1}`, timerSeconds, targetReps: null,
  }));
  const scenes = steps.map((_, stepIndex) => computeScene({ unit, steps, stepIndex, widths: {}, repsEmHeight: null }));
  // Use unequal fitted timer geometry to exercise size and position interpolation.
  if (scenes[1].time) scenes[1].time = { ...scenes[1].time, cx: 360, fontSize: 140 };
  type Listener = Parameters<StepCountdown['subscribe']>[0];
  const listeners = new Set<Listener>();
  const subscribe: StepCountdown['subscribe'] = (listener) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };
  let sampledMs = (from ?? 0) * 1000;
  const remainingNow = () => sampledMs;
  const countdownFor = (seconds: number | null, arrival: number): StepCountdown | null => seconds == null ? null : {
    totalSeconds: seconds, remainingSeconds: Math.ceil(sampledMs / 1000), arrival, remainingNow, subscribe,
  };
  let countdown = countdownFor(from, 0);
  let arrival = 0;
  let paused = false;
  const stage = { left: 0, top: 0 };
  const shownIndex = { current: 0 };
  const lift = motionValue(0);
  const hook = renderHook<ReturnType<typeof useTimeMotion>, { paused: boolean; countdown: StepCountdown | null }>(({ paused, countdown }) => useTimeMotion({
    colors: RUN_COLORS.light, clock, countdown, paused, scenes, stage, shownIndex, lift,
  }), { initialProps: { paused, countdown } });
  const sample = (ms: number, returning?: true) => act(() => {
    sampledMs = ms;
    for (const listener of listeners) listener(ms, returning);
  });
  function setPaused(next: boolean, ms: number) {
    paused = next;
    sampledMs = ms;
    hook.rerender({ paused, countdown });
  }
  function moveTo(index: number, expiry?: StepMove['expiry'], restart = false) {
    act(() => {
      const { start, prepare } = hook.result.current;
      start(prepare(steps[index], scenes[index], expiry, restart));
    });
    shownIndex.current = index;
    sampledMs = (steps[index].timerSeconds ?? 0) * 1000;
    countdown = countdownFor(steps[index].timerSeconds, ++arrival);
    hook.rerender({ paused, countdown });
  }
  const startNext = (expiry?: StepMove['expiry'], restart = false) =>
    moveTo(shownIndex.current + (restart ? 0 : 1), expiry, restart);
  const startPrevious = () => moveTo(shownIndex.current - 1);
  return { result: hook.result, startNext, startPrevious, setPaused, sample, clock, lift };
}

function arrival(from: number | null, to: number) {
  const run = renderTimeMotion(from, to);
  run.startNext();
  return run;
}

type MotionRun = ReturnType<typeof renderTimeMotion>;
type PauseCase = {
  transition: string;
  span: number;
  measure: (ms: number) => { run: MotionRun; left: number; turning: boolean; departing?: boolean; restarting?: boolean };
};

function ticking(first: number, elapsedBeforeTick = 1_000) {
  const run = renderTimeMotion(first, null);
  advance(0);
  for (let elapsed = 0; elapsed < elapsedBeforeTick; elapsed += 1_000) {
    advance(Math.min(1_000, elapsedBeforeTick - elapsed));
  }
  return run;
}

function nextDuringTick() {
  const run = renderTimeMotion(12, 5);
  advance(0);
  advance(2_000);
  advance(1_000);
  advance(26);
  run.startNext();
  return run;
}

function previousDuringTick() {
  const run = arrival(9, 5);
  advance(0);
  advance(1_000);
  advance(25);
  // Previous is still enabled during the first two seconds of the arriving step.
  run.startPrevious();
  return run;
}

function atExpiry(expiry: StepMove['expiry']) {
  const run = renderTimeMotion(12, 5);
  advance(11_990);
  advance(10);
  run.startNext(expiry);
  return run;
}

function restartWhilePaused() {
  const run = ticking(5);
  advance(25);
  run.setPaused(true, 3_975);
  run.startNext(undefined, true);
  return run;
}

const handoffMs = 900;
const appearanceMs = 400;
const outgoingMs = 400;
const nextOpeningMs = countdownFlipMs(9) - 26;
const previousOpeningMs = countdownFlipMs(4) - 25;
const departingOpeningMs = countdownFlipMs(7) - 26;

const timedArrivals = [
  { transition: 'the handoff to a longer timer', begin: () => arrival(5, 9), seconds: 9, span: handoffMs, turnsUntil: handoffMs },
  { transition: 'the handoff to a shorter timer', begin: () => arrival(12, 5), seconds: 5, span: handoffMs, turnsUntil: handoffMs },
  { transition: 'the countdown entrance from an untimed step', begin: () => arrival(null, 5), seconds: 5, span: appearanceMs, turnsUntil: 0 },
  { transition: 'the 0:10 to 9 flip carried into the next step', begin: nextDuringTick, seconds: 5, span: nextOpeningMs, turnsUntil: handoffMs },
  { transition: 'the 5 to 4 flip carried into the previous step', begin: previousDuringTick, seconds: 9, span: previousOpeningMs, turnsUntil: handoffMs },
  { transition: 'the flip to zero on expiry', begin: () => atExpiry('on-time'), seconds: 5, span: ZERO_FLIP_MS, turnsUntil: handoffMs },
  { transition: 'the timed handoff on return after expiry while away', begin: () => atExpiry('while-away'), seconds: 5, span: handoffMs, turnsUntil: handoffMs },
  { transition: 'the already paused Restart transition', begin: restartWhilePaused, seconds: 5, span: 500, turnsUntil: 0, restarting: true },
];

const untimedPasses = [
  { transition: 'the upright digit’s recession into an untimed step', turningUntil: 0, span: outgoingMs },
  { transition: 'the outgoing digit’s flip as it recedes into an untimed step', turningUntil: departingOpeningMs, span: departingOpeningMs },
];

function reenterAfterUntimed(when: typeof untimedPasses[number], ms: number) {
  const run = renderTimeMotion(8, null, 3);
  advance(0);
  if (when.turningUntil) {
    advance(1_000);
    advance(26);
  } else {
    advance(500);
  }
  run.startNext();
  advance(ms);
  const { drawing } = run.result.current;
  // The untimed step has no Pause control. Inspect its receding layer here,
  // then press Pause on the new timed step while that layer can still be seen.
  expect(drawing.shown.value).toBe(false);
  expect(drawing.ghost.value !== null).toBe(ms < outgoingMs);
  expect(drawing.ghostFlip.value !== null).toBe(ms < when.turningUntil);
  run.startNext();
  advance(0);
  return run;
}

function tickCase(transition: string, begin: () => MotionRun, seconds: number): PauseCase {
  return {
    transition,
    span: countdownFlipMs(seconds - 1),
    measure(ms) {
      const run = begin();
      advance(0);
      advance(ms);
      return { run, left: (seconds - 1) * 1_000 - ms, turning: ms < countdownFlipMs(seconds - 1) };
    },
  };
}

const pauseCases: PauseCase[] = [
  tickCase('the first step’s ordinary 5 to 4 flip', () => ticking(5), 5),
  tickCase('the first step’s 0:10 to 9 flip', () => ticking(12, 3_000), 10),
  ...timedArrivals.map(({ transition, span, begin, seconds, turnsUntil, restarting }) => ({
    transition, span,
    measure(ms: number) {
      const run = begin();
      advance(0);
      advance(ms);
      return { run, left: seconds * 1_000 - (restarting ? 0 : ms), turning: ms < turnsUntil, restarting };
    },
  })),
  ...timedArrivals.filter(({ span, turnsUntil }) => span < turnsUntil).map(({ transition, span, turnsUntil, begin, seconds }) => {
    const afterOpening = Math.ceil(span);
    return {
      transition: `the rest of the handoff after ${transition}`,
      span: turnsUntil - afterOpening,
      measure(ms: number) {
        const run = begin();
        advance(0);
        const elapsed = afterOpening + ms;
        advance(elapsed);
        return { run, left: seconds * 1_000 - elapsed, turning: elapsed < turnsUntil };
      },
    };
  }),
  ...untimedPasses.map((when) => ({
    transition: `${when.transition} before timed re-entry`,
    span: when.span,
    measure(ms: number) {
      return { run: reenterAfterUntimed(when, ms), left: 3_000, turning: false, departing: ms < when.turningUntil };
    },
  })),
  ...timedArrivals.map(({ transition, begin, seconds, restarting }) => tickCase(`the first ordinary flip after ${transition}`, () => {
    const run = begin();
    advance(0);
    if (restarting) {
      advance(500);
      run.setPaused(false, seconds * 1_000);
    }
    advance(1_000);
    return run;
  }, seconds)),
  ...untimedPasses.map((when) => tickCase(`the first ordinary flip after ${when.transition}`, () => {
    const run = reenterAfterUntimed(when, 100);
    advance(1_000);
    return run;
  }, 3)),
];

const moments = [
  { at: 'At the start of', offset: () => 0 },
  { at: 'Halfway through', offset: (span: number) => Math.floor(span / 2) },
  { at: 'Just before the end of', offset: (span: number) => Math.ceil(span) - 4 },
  { at: 'Just after', offset: (span: number) => Math.ceil(span) + 16 },
];

it.each(pauseCases.flatMap((scenario) => moments.map((moment) => ({ ...scenario, ...moment }))))(
  '$at $transition, Pause holds the current step’s time in one readable display and Resume does not replay a flip',
  ({ span, measure, offset }) => {
    const { run, left, turning, departing = false, restarting = false } = measure(offset(span));
    const { drawing, focus } = run.result.current;
    const before = drawing.flip.value;
    const outgoing = drawing.ghostFlip.value;
    const frame = drawing.frame.value;
    const fraction = drawing.fraction.value;
    const depth = drawing.appear.value;
    const initialOpacity = drawing.arrivalOpacity.value;
    const recession = drawing.ghostT.value;
    const light = focus.value;
    const seconds = Math.ceil(left / 1_000);
    const held = seconds < 10 ? String(seconds) : `0:${seconds}`;
    expect(before !== null).toBe(turning);
    expect(outgoing !== null).toBe(departing);

    run.setPaused(true, left);
    expect(drawing.flip.value).toEqual(before);
    expect(drawing.ghostFlip.value).toEqual(outgoing);
    expect(drawing.ghostT.value).toBe(recession);
    expect(drawing.arrivalOpacity.value).toBe(initialOpacity);
    expect(drawing.frame.value).toEqual(frame);
    expect(drawing.fraction.value).toBe(fraction);

    // Compare renderer inputs at successive frames. A continuing flip may
    // finish faster to meet the cap, but should never change its slots.
    const turnLeft = before && 'duration' in before && typeof before.duration === 'number'
      ? before.duration - before.elapsed
      : 0;
    expect(turnLeft > 0).toBe(turning);
    const duration = Math.min(250, turnLeft);
    let oldElapsed = outgoing?.elapsed ?? 0;
    for (let ms = 0; ms < 250;) {
      const step = Math.min(8, 250 - ms);
      advance(step);
      ms += step;
      if (before && ms < duration) {
        expect(drawing.flip.value?.slots).toEqual(before.slots);
        const elapsed = before.elapsed + turnLeft * ms / duration;
        expect(drawing.flip.value?.elapsed).toBeCloseTo(elapsed);
      } else {
        expect(drawing.flip.value).toBeNull();
      }
      const ghostFlip = drawing.ghostFlip.value;
      if (ghostFlip) {
        expect(ghostFlip.slots).toEqual(outgoing?.slots);
        expect(ghostFlip.elapsed).toBeGreaterThanOrEqual(oldElapsed);
        oldElapsed = ghostFlip.elapsed;
      }
    }
    expect(drawing.ghost.value).toBeNull();
    expect(drawing.shown.value).toBe(true);
    expect(drawing.text.value).toBe(held);
    expect(drawing.arrivalOpacity.value).toBe(1);
    expect(drawing.frame.value).toEqual(frame);
    expect(drawing.fraction.value).toBe(fraction);
    expect(drawing.appear.value).toBe(depth);
    if (!restarting) expect(focus.value).toEqual(light);

    const opacity = drawing.arrivalOpacity.value;
    run.setPaused(false, left);
    expect(drawing.frame.value).toEqual(frame);
    expect(drawing.fraction.value).toBe(fraction);
    expect(drawing.arrivalOpacity.value).toBe(opacity);
    // Stay before the next real second boundary. Any flip here would be a replay.
    advance(16);
    advance(16);
    expect(drawing.flip.value).toBeNull();
    expect(drawing.ghost.value).toBeNull();
    expect(drawing.text.value).toBe(held);
  },
);

it('pausing as a countdown appears freezes it and leaves the remaining animation time for Resume', () => {
  const { result, setPaused, sample } = arrival(null, 5);
  advance(250);
  expect(result.current.drawing.appear.value).toBeCloseTo(250 / 400);
  const scale = result.current.focus.value.scale;
  setPaused(true, 4_750);
  advance(500);
  expect(result.current.drawing.appear.value).toBeCloseTo(250 / 400);
  expect(result.current.focus.value.scale).toBe(scale);

  expect(result.current.controlsDarkening.value).toBe(0);
  setPaused(false, 4_750);
  advance(50);
  expect(result.current.focus.value.scale).toBeGreaterThan(scale);
  sample(4_450);
  expect(result.current.controlsDarkening.value).toBeCloseTo(0.2);
  advance(199);
  const almost = result.current.focus.value.scale;
  advance(1);
  expect(result.current.focus.value.scale).toBeGreaterThan(almost);
  expect(result.current.focus.value).toEqual(runningOut(4_250, 5_000));
  expect(result.current.controlsDarkening.value).toBe(1);
});

it('Pause lets a turning countdown digit settle and holds the time until Resume', () => {
  const { result, setPaused } = renderTimeMotion(5, null);
  const { drawing } = result.current;
  advance(3_000);
  advance(1_025);
  expect(drawing.flip.value?.slots).toMatchObject([{ from: '2', to: '1' }]);
  expect(drawing.flip.value?.elapsed).toBeCloseTo(25);

  setPaused(true, 975);
  const fraction = drawing.fraction.value;
  advance(25);
  expect(drawing.flip.value).toBeNull();
  expect(drawing.text.value).toBe('1');
  advance(500);
  expect(drawing.text.value).toBe('1');
  expect(drawing.fraction.value).toBe(fraction);

  setPaused(false, 975);
  advance(100);
  expect(drawing.flip.value).toBeNull();
  expect(drawing.fraction.value).toBeLessThan(fraction);
});

it('Pause during the first digit flip after a completed step handoff lets that flip finish', () => {
  const { result, setPaused } = arrival(12, 5);
  const { drawing } = result.current;
  advance(0);
  advance(1_000);
  advance(25);
  const turning = drawing.flip.value;
  expect(turning?.slots.at(-1)).toMatchObject({ from: '5', to: '4' });

  setPaused(true, 3_975);
  expect(drawing.flip.value).toEqual(turning);
  advance(16);
  expect(drawing.flip.value?.slots).toEqual(turning?.slots);
  expect(drawing.flip.value?.elapsed).toBeGreaterThan(turning!.elapsed);
  advance(234);
  expect(drawing.flip.value).toBeNull();
  expect(drawing.text.value).toBe('4');

  setPaused(false, 3_975);
  advance(120);
  expect(drawing.flip.value).toBeNull();
  expect(drawing.text.value).toBe('4');
});

it('Pause during a change between timed steps lets the digits settle within 250 ms while the ring and digits stay in place', () => {
  const { result, setPaused } = arrival(8, 12);
  const { drawing, focus } = result.current;
  advance(100);
  const frame = drawing.frame.value;
  const flip = drawing.flip.value;
  const fraction = drawing.fraction.value;
  const darkness = focus.value.darkness;
  setPaused(true, 11_900);
  expect(drawing.flip.value).toEqual(flip);
  advance(125);
  expect(drawing.flip.value?.elapsed).toBeGreaterThan(flip!.elapsed);
  advance(125);
  expect(drawing.flip.value).toBeNull();
  expect(drawing.text.value).toBe('0:12');
  expect(drawing.frame.value).toEqual(frame);
  expect(drawing.fraction.value).toBe(fraction);
  expect(focus.value.darkness).toBe(darkness);

  setPaused(false, 11_900);
  advance(100);
  expect(drawing.frame.value.x).toBeGreaterThan(frame.x);
  expect(drawing.flip.value).toBeNull();
});

it.each([
  { when: 'Next carries a turning digit into the new timer', expiry: undefined, wait: 100 },
  { when: 'the old timer is turning to zero at expiry', expiry: 'on-time', wait: 12 },
] as const)('Pause lets the current countdown flip finish without starting the queued flip when $when', ({ expiry, wait }) => {
  const { result, startNext, setPaused } = renderTimeMotion(12, 5);
  const { drawing } = result.current;
  if (expiry) {
    advance(11_990);
    advance(10);
  } else {
    advance(2_000);
    advance(1_000);
    advance(26);
  }
  startNext(expiry);
  advance(wait);
  const visible = drawing.flip.value;
  expect(visible?.slots.at(-1)?.to).toBe(expiry ? '0' : '9');

  setPaused(true, 5_000 - wait);
  expect(drawing.flip.value).toEqual(visible);
  advance(12);
  expect(drawing.flip.value?.elapsed).toBeGreaterThan(visible!.elapsed);
  for (const ms of [3, 15, 30, 65, 125]) {
    advance(ms);
    const turning = drawing.flip.value;
    if (turning) expect(turning.slots).toEqual(visible?.slots);
  }
  expect(drawing.flip.value).toBeNull();
  expect(drawing.text.value).toBe('5');

  setPaused(false, 5_000 - wait);
  advance(100);
  expect(drawing.flip.value).toBeNull();
  expect(drawing.text.value).toBe('5');
});

it.each([
  { when: 'its digit was already upright', turning: false },
  { when: 'its digit was still turning', turning: true },
])('Pause fades out the previous digits and ring after two quick Next presses through an untimed step, even when $when', ({ turning }) => {
  const { result, startNext, setPaused } = renderTimeMotion(12, 5, null, 3);
  advance(1_000);
  startNext();
  advance(turning ? 120 : 920);
  startNext();
  advance(100);
  startNext();
  advance(60);

  const { drawing, focus } = result.current;
  expect(drawing.ghost.value).not.toBeNull();
  if (turning) expect(drawing.ghostFlip.value).not.toBeNull();
  else expect(drawing.ghostFlip.value).toBeNull();
  const departing = drawing.ghostFlip.value;
  const recession = drawing.ghostT.value;
  const frame = drawing.frame.value;
  const fraction = drawing.fraction.value;
  const darkness = focus.value.darkness;
  const geometry = drawing.appear.value;
  setPaused(true, 2_940);
  advance(125);
  expect(drawing.ghostT.value).toBeGreaterThan(recession);
  if (drawing.ghostFlip.value) expect(drawing.ghostFlip.value.slots).toEqual(departing?.slots);
  advance(125);
  expect(drawing.ghost.value).toBeNull();
  expect(drawing.ghostFlip.value).toBeNull();
  expect(drawing.text.value).toBe('3');
  expect(drawing.arrivalOpacity.value).toBe(1);
  expect(drawing.appear.value).toBe(geometry);
  expect(drawing.frame.value).toEqual(frame);
  expect(drawing.fraction.value).toBe(fraction);
  expect(focus.value.darkness).toBe(darkness);

  setPaused(false, 2_940);
  advance(80);
  expect(drawing.ghost.value).toBeNull();
  expect(drawing.arrivalOpacity.value).toBe(1);
});

it.each([[8, 12, 1, 0], [12, 5, 0, 1]])('eases the space before the rightmost digit from a %i-second step to a %i-second step', (from, to, first, last) => {
  const { result } = arrival(from, to);
  expect(result.current.drawing.flip.value?.prefixReserve).toBe(first);
  advance(450);
  expect(result.current.drawing.flip.value?.prefixReserve).toBeGreaterThan(0);
  expect(result.current.drawing.flip.value?.prefixReserve).toBeLessThan(1);
  advance(449);
  expect(result.current.drawing.flip.value?.prefixReserve).toBeCloseTo(last, 3);
  advance(1);
  expect(result.current.drawing.flip.value).toBeNull();
});

it.each([12, 8])('eases digit size and background darkness over half a second when a %i-second step expires into a 5-second step', (from) => {
  const { result, startNext } = renderTimeMotion(from, 5);
  advance(from * 1000 - 20);
  advance(20);
  const before = result.current.focus.value;
  expect(before.scale).toBeGreaterThan(2);

  startNext('on-time');
  expect(result.current.focus.value).toEqual(before);
  expect(result.current.drawing.flip.value?.slots.at(-1)).toMatchObject({ from: '1', to: '0' });
  advance(50);
  expect(result.current.drawing.flip.value?.slots.at(-1)).toMatchObject({ from: '0', to: '5' });
  advance(200);
  const midway = result.current.focus.value;
  expect(midway.scale).toBeLessThan(before.scale);
  expect(midway.scale).toBeGreaterThan(runningOut(4_750, 5_000).scale);
  advance(249);
  expect(result.current.focus.value.scale).toBeGreaterThan(runningOut(4_501, 5_000).scale);
  advance(1);
  expect(result.current.focus.value).toEqual(runningOut(4_500, 5_000));
});

it.each([[9, '9'], [12, '2']] as const)(
  'keeps digit size and background darkness at the start of Next from a %i-second step into a 5-second step',
  (from, outgoingDigit) => {
    const { result, startNext } = renderTimeMotion(from, 5);
    advance(650);
    const { scale } = result.current.drawing.look.value;
    const { darkness } = result.current.focus.value;
    expect(scale).not.toBe(1);
    startNext();
    expect(result.current.drawing.look.value.scale).toBe(scale);
    expect(result.current.focus.value.darkness).toBe(darkness);
    expect(result.current.drawing.flip.value?.slots.at(-1)?.from).toBe(outgoingDigit);
  },
);

it('grows the countdown from normal size on a five-second first step', () => {
  const { result } = renderTimeMotion(5, 5);
  expect(result.current.focus.value).toMatchObject({ scale: 1, darkness: 0, blur: 0 });
  advance(250);
  expect(result.current.focus.value.scale).toBeGreaterThan(1);
});

it('Restart the timer restores the full time and ring while the countdown stays paused', () => {
  const { result, setPaused, startNext } = renderTimeMotion(60, 60);
  advance(55_000);
  setPaused(true, 5_000);
  expect(result.current.drawing.text.value).toBe('5');
  expect(result.current.drawing.fraction.value).toBeCloseTo(5 / 60);
  startNext(undefined, true);
  advance(500);
  expect(result.current.drawing.text.value).toBe('1:00');
  expect(result.current.drawing.flip.value).toBeNull();
  expect(result.current.drawing.fraction.value).toBe(1);
  expect(result.current.focus.value.darkness).toBe(0);
  advance(2_000);
  expect(result.current.drawing.fraction.value).toBe(1);
});

it('keeps digit size, ring glow and ring colour continuous when one 60-second step expires into another', () => {
  const { result, clock, startNext } = renderTimeMotion(60, 60);
  advance(59_980);
  advance(20);
  clock.elapsed.value = 1_000;
  const { drawing } = result.current;
  const old = { scale: drawing.look.value.scale, glow: drawing.glow.value, color: drawing.glowColor.value };
  startNext('on-time');
  expect(drawing.look.value.scale).toBeCloseTo(old.scale);
  expect(drawing.glow.value).toBe(old.glow);
  expect(drawing.glowColor.value).toBe(old.color);
  advance(500);
  expect(drawing.look.value.scale).toBeLessThan(1.05);
  expect(drawing.glowColor.value).not.toBe(old.color);
});

it('uses the remaining time and eases from normal size when the app returns inside the last ten seconds', () => {
  const { result, startNext, sample } = renderTimeMotion(12, 12);
  startNext();
  advance(1_000);
  sample(4_000, true);
  expect(result.current.focus.value.scale).toBe(1);
  advance(500);
  expect(result.current.drawing.fraction.value).toBeCloseTo(3_500 / 12_000);
  expect(result.current.focus.value).toEqual(runningOut(3_500, 12_000));
});

it('turns 1 to 0 as the timer recedes on expiry into a step without a timer', () => {
  const { result, startNext } = renderTimeMotion(5, null);
  advance(4_980);
  advance(20);
  startNext('on-time');
  expect(result.current.drawing.shown.value).toBe(false);
  const outgoing = result.current.drawing.ghost.value;
  expect(outgoing?.text).toBe('0');
  expect(result.current.drawing.ghostFlip.value?.slots.at(-1)).toMatchObject({ from: '1', to: '0' });
  advance(400);
  expect(result.current.drawing.ghost.value).toBeNull();
});

it.each([
  { when: 'after a step without a timer', from: null, expiry: undefined },
  { when: 'on return after a timer expires in the background', from: 12, expiry: 'while-away' },
] as const)('grows the countdown from normal size $when', ({ from, expiry }) => {
  const { result, startNext } = renderTimeMotion(from, 5);
  if (from) {
    advance(from * 1000 - 20);
    advance(20);
  }
  startNext(expiry);

  expect(result.current.focus.value).toMatchObject({ scale: 1, darkness: 0, blur: 0 });
  if (expiry) expect(result.current.drawing.flip.value?.slots.at(-1)).toMatchObject({ from: '1', to: '5' });
  advance(250);
  expect(result.current.focus.value.scale).toBeGreaterThan(1);
});

it('Next starts the new countdown while the visible 0:10 finishes turning to 9', () => {
  const { result, startNext } = renderTimeMotion(12, 5);
  advance(2_000);
  advance(1_000);
  advance(26);
  const before = result.current.drawing.flip.value!;
  expect(before.slots.map(({ from }) => from).join('')).toBe('0:10');
  startNext();
  expect(result.current.drawing.text.value).toBe('5');
  expect(result.current.drawing.flip.value).toEqual(before);
  advance(50);
  expect(result.current.drawing.flip.value?.elapsed).toBeCloseTo(76);
  advance(180);
  expect(result.current.drawing.flip.value?.slots.at(-1)).toMatchObject({ from: '9', to: '5' });
});

it.each([{ next: 3, label: 'a timed step' }, { next: null, label: 'a step without a timer' }])(
  'a second Next carries the in-progress digit turn into $label', ({ next }) => {
    const { result, startNext } = renderTimeMotion(12, 5, next);
    startNext();
    advance(120);
    const before = result.current.drawing.flip.value;
    expect(before?.elapsed).toBeCloseTo(120);
    startNext();
    const drawing = result.current.drawing;
    const after = next == null ? drawing.ghostFlip.value : drawing.flip.value;
    expect(after).toEqual(before);
  },
);

it.each([
  { when: 'the reps layout changes after Pause', moving: false },
  { when: 'the reps layout was already moving at Pause', moving: true },
])('Pause holds the countdown at its current vertical offset and Resume eases to the pending offset when $when', ({ moving }) => {
  const { result, setPaused, lift } = arrival(12, 5);
  act(() => { lift.value = -12; });
  if (moving) {
    act(() => { lift.value = animation.withTiming(-30, { duration: 500 }); });
    advance(150);
  }
  const held = result.current.drawing.lift.value;
  const left = moving ? 4_850 : 5_000;
  setPaused(true, left);
  if (!moving) act(() => { lift.value = -30; });
  advance(600);
  expect(result.current.drawing.lift.value).toBe(held);

  setPaused(false, left);
  expect(result.current.drawing.lift.value).toBe(held);
  advance(200);
  expect(result.current.drawing.lift.value).toBeLessThan(held);
  expect(result.current.drawing.lift.value).toBeGreaterThan(-30);
  advance(300);
  expect(result.current.drawing.lift.value).toBe(-30);
});

it('two quick Next presses preserve the fading countdown and background shade through an untimed step', () => {
  const { result, startNext } = renderTimeMotion(12, null, 5);
  advance(11_000);
  startNext();
  advance(100);
  const before = result.current.focus.value;
  expect(before.darkness).toBeGreaterThan(0);
  expect(result.current.drawing.ghost.value).not.toBeNull();
  startNext();
  expect(result.current.focus.value).toEqual(before);
  expect(result.current.drawing.ghost.value).not.toBeNull();
  advance(400);
  expect(result.current.drawing.ghost.value).toBeNull();
});
