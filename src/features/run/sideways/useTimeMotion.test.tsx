import { act, renderHook } from '@testing-library/react-native';
import { useRef } from 'react';
import type { DerivedValue, SharedValue } from 'react-native-reanimated';

import { RUN_COLORS } from './runColors';
import { computeScene } from './runScene';
import type { RunClock } from './useRunClock';
import type { StepCountdown } from '../useStepCountdown';

type Timing = { to: number; duration: number; easing?: (phase: number) => number; finish?: (finished: boolean) => void };
const pending = new Set<(ms: number) => void>();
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
  jest.spyOn(animation, 'withTiming').mockImplementation((to, config, finish) => ({
    to, duration: config?.duration ?? 300, easing: config?.easing, finish,
  }) as never);
  jest.spyOn(animation, 'cancelAnimation').mockImplementation((phase) => { phase.value = phase.value; });
  useTimeMotion = jest.requireActual<typeof import('./useTimeMotion')>('./useTimeMotion').useTimeMotion;
});

afterEach(() => {
  pending.clear();
});

afterAll(() => jest.restoreAllMocks());

function advance(ms: number) {
  act(() => { for (const tick of [...pending]) tick(ms); });
}

function arrival(from: number | null, to: number) {
  const clock: RunClock = { elapsed: motionValue(0), pauseElapsed: motionValue(0), now: motionValue(0), paused: motionValue(false) };
  const unit = { width: 600, height: 320 };
  const steps = [from, to].map((timerSeconds, index) => ({
    id: String(index), order: index, text: `Step ${index + 1}`, timerSeconds, targetReps: null,
  }));
  const scenes = steps.map((_, stepIndex) => computeScene({ unit, steps, stepIndex, widths: {}, repsEmHeight: null }));
  // Use unequal fitted timer geometry to exercise size and position interpolation.
  if (scenes[1].time) scenes[1].time = { ...scenes[1].time, cx: 360, fontSize: 140 };
  const countdown = from ? { totalSeconds: from, remainingSeconds: from } as StepCountdown : null;
  const stage = { left: 0, top: 0 };
  const shownIndex = { current: 0 };
  const lift = motionValue(0);
  const hook = renderHook<ReturnType<typeof useTimeMotion>, { paused: boolean }>(({ paused }) => useTimeMotion({
    colors: RUN_COLORS.light, clock, countdown, paused, scenes, stage, shownIndex, lift,
  }), { initialProps: { paused: false } });
  act(() => {
    const { start, prepare } = hook.result.current;
    start(prepare(steps[1], scenes[1], undefined, false));
  });
  return hook;
}

it('pausing as a countdown appears freezes it and leaves the remaining animation time for Resume', () => {
  const { result, rerender } = arrival(null, 5);
  advance(250);
  expect(result.current.drawing.appear.value).toBeCloseTo(250 / 400);
  const scale = result.current.focus.value.scale;
  rerender({ paused: true });
  advance(500);
  expect(result.current.drawing.appear.value).toBeCloseTo(250 / 400);
  expect(result.current.focus.value.scale).toBe(scale);

  rerender({ paused: false });
  advance(50);
  expect(result.current.focus.value.scale).toBeGreaterThan(scale);
  advance(199);
  const almost = result.current.focus.value.scale;
  advance(1);
  expect(result.current.focus.value.scale).toBeGreaterThan(almost);
});

it('pausing between timed steps freezes the digit flip and position until Resume', () => {
  const { result, rerender } = arrival(8, 12);
  advance(100);
  const before = result.current.drawing.frame.value;
  const flip = result.current.drawing.flip.value?.elapsed;
  rerender({ paused: true });
  advance(600);
  expect(result.current.drawing.frame.value).toEqual(before);
  expect(result.current.drawing.flip.value?.elapsed).toBe(flip);

  rerender({ paused: false });
  advance(100);
  expect(result.current.drawing.frame.value.x).toBeGreaterThan(before.x);
  expect(result.current.drawing.flip.value?.elapsed).toBeGreaterThan(flip!);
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
