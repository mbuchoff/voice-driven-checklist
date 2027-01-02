import { elapsedRealtimeMs } from '@/src/services/clock/elapsedRealtime';

import { scheduleCountdownTicks } from './countdownTicks';

jest.mock('@/src/services/clock/elapsedRealtime', () => ({ elapsedRealtimeMs: jest.fn() }));

function startCountdown() {
  let elapsedDuringStall = 0;
  jest.mocked(elapsedRealtimeMs).mockImplementation(() => performance.now() + elapsedDuringStall);
  const playedAt: number[] = [];
  const cancel = scheduleCountdownTicks({
    deadline: 14_000,
    prepare: () => ({ play: () => playedAt.push(elapsedRealtimeMs()), cancel: () => {} }),
    canPlay: () => true,
  });
  return {
    playedAt,
    cancel,
    stall: (ms: number) => { elapsedDuringStall += ms; },
  };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

it.each([
  ['before the first tick is prepared', 3800, 160, 4260],
  ['after the first tick is prepared', 3980, 20, 4300],
])('plays the 0:10 tick when the app stalls %s and resumes with 10 seconds left', (_when, before, after, delayedTick) => {
  const { playedAt, cancel, stall } = startCountdown();
  try {
    jest.advanceTimersByTime(before);
    stall(300);
    jest.advanceTimersByTime(after);
    expect(playedAt).toEqual([delayedTick]);
  } finally {
    cancel();
  }
});

it('after a delay spans several countdown seconds, skips the missed ticks and plays one when the next countdown second begins', () => {
  const { playedAt, cancel, stall } = startCountdown();
  try {
    jest.advanceTimersByTime(3800);
    stall(2500);
    jest.advanceTimersByTime(160);
    expect(playedAt).toEqual([]);

    jest.advanceTimersByTime(540);
    expect(playedAt).toEqual([7000]);
  } finally {
    cancel();
  }
});

it.each([
  { at: 4_000, next: 'the next tick', played: [5_000] },
  { at: 13_000, next: 'timer expiry', played: [] },
])('skips a late tick when a stall ends just before $next', ({ at, played }) => {
  const { playedAt, cancel, stall } = startCountdown();
  try {
    jest.advanceTimersByTime(at - 20);
    playedAt.length = 0;
    stall(990);
    jest.advanceTimersByTime(30);
    expect(playedAt).toEqual(played);
  } finally {
    cancel();
  }
});
