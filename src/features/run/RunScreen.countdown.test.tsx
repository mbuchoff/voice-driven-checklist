import { act, fireEvent, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';

import { setupRunScreen as setupBase } from './RunScreen.testSupport';
import type { RoutineRunSnapshot } from './types';

jest.mock('@/src/services/power/countdownWakeLock', () => ({
  acquireCountdownWakeLock: jest.fn(),
  releaseCountdownWakeLock: jest.fn(),
}));

const timed: RoutineRunSnapshot = {
  routineId: 'stretch',
  routineTitle: 'Stretch',
  steps: [
    { id: 's1', text: 'Plank', order: 0, timerSeconds: 5, targetReps: null },
    { id: 's2', text: 'Rest', order: 1, timerSeconds: null, targetReps: null },
    { id: 's3', text: 'Side plank', order: 2, timerSeconds: 3, targetReps: null },
  ],
};

/** These runs have TalkBack on: it reads the drawn time's label, kept to the second. */
const setupRunScreen = (options: Parameters<typeof setupBase>[0]) => setupBase({ screenReaderEnabled: true, ...options });

/** What TalkBack reads for the drawn time. */
const timeLeft = () => screen.getByTestId('run-countdown').props.accessibilityLabel as string;

async function advance(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
    await Promise.resolve();
  });
}

describe('RunScreen countdowns', () => {
  const defaultAppState = AppState.currentState;
  beforeEach(() => {
    AppState.currentState = 'active';
    jest.useFakeTimers();
  });

  afterEach(() => {
    AppState.currentState = defaultAppState;
    jest.useRealTimers();
  });

  it('starts a timed step’s countdown on arrival, cuts the reading off at zero and moves on with the next cue', async () => {
    const onCue = jest.fn();
    const { playback } = setupRunScreen({ snapshot: timed, onCue });
    await advance(0);
    // Still reading step one when its time runs out.
    expect(playback.spoken).toEqual(['Plank']);
    expect(timeLeft()).toBe('5 seconds left');

    await advance(3000);
    expect(timeLeft()).toBe('2 seconds left');
    await advance(2000);

    expect(onCue).toHaveBeenCalledWith('next');
    expect(playback.stopCount).toBeGreaterThan(0);
    expect(screen.getByTestId('run-step-1')).toBeOnTheScreen();
    expect(screen.queryByTestId('run-countdown')).toBeNull();
  });

  it.each([
    [60, [50, 51, 52, 53, 54, 55, 56, 57, 58, 59]],
    [10, [1, 2, 3, 4, 5, 6, 7, 8, 9]],
    [5, [1, 2, 3, 4]],
    [1, []],
  ])('a %i-second step requests tick sounds at elapsed seconds %j and the Next sound at zero', async (seconds, expected) => {
    const snapshot = { ...timed, steps: [{ ...timed.steps[0], timerSeconds: seconds }, timed.steps[1]] };
    const heard: number[] = [];
    const startedAt = performance.now();
    const cueTimes: number[] = [];
    const onCue = jest.fn(() => { cueTimes.push((performance.now() - startedAt) / 1000); });
    const prepareTick = () => ({ play: () => heard.push((performance.now() - startedAt) / 1000), cancel: () => {} });
    setupRunScreen({ snapshot, onCue, prepareTick });
    await advance(0);

    await advance(seconds * 1000 - 1);
    expect(onCue).not.toHaveBeenCalled();
    await advance(1);
    expect(heard).toEqual(expected);
    expect(onCue.mock.calls).toEqual([['next']]);
    expect(cueTimes).toEqual([seconds]);
  });

  it('pausing between ticks keeps the step quiet until the countdown reaches its next second after Resume', async () => {
    const heard = jest.fn();
    const prepareTick = () => ({ play: heard, cancel: () => {} });
    setupRunScreen({ snapshot: timed, prepareTick });
    await advance(0);

    await advance(475);
    fireEvent.press(screen.getByRole('button', { name: 'Pause' }));
    await advance(20_000);
    expect(heard).not.toHaveBeenCalled();
    fireEvent.press(screen.getByRole('button', { name: 'Resume' }));
    await advance(524);
    expect(heard).not.toHaveBeenCalled();
    await advance(1);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it.each([
    { when: 'started in front and moved to the background', opensInBackground: false },
    { when: 'started in the background', opensInBackground: true },
  ])('with Listening Off, the countdown requests no sounds in the background and advances one step on return after expiry when the run $when', async ({ opensInBackground }) => {
    const listeners = new Set<(state: 'active' | 'background') => void>();
    const original = Object.getOwnPropertyDescriptor(AppState, 'addEventListener')!;
    const originalState = AppState.currentState;
    AppState.currentState = opensInBackground ? 'background' : 'active';
    Object.defineProperty(AppState, 'addEventListener', {
      configurable: true,
      value: (event: string, listener: (state: 'active' | 'background') => void) => {
        if (event === 'change') listeners.add(listener);
        return { remove: () => { listeners.delete(listener); } };
      },
    });
    const changeTo = (state: 'active' | 'background') => act(() => {
      AppState.currentState = state;
      for (const listener of [...listeners]) listener(state);
    });
    const play = jest.fn();
    const onCue = jest.fn();
    const unmount = setupRunScreen({
      initialAvailability: { spokenPlaybackAvailable: false, listeningAccess: { kind: 'off' } as const },
      snapshot: timed,
      prepareTick: () => ({ play, cancel: () => {} }),
      onCue,
    }).unmount;
    try {
      await advance(0);
      if (!opensInBackground) changeTo('background');
      await advance(7000);
      expect(play).not.toHaveBeenCalled();
      expect(onCue).not.toHaveBeenCalled();
      expect(screen.getByTestId('run-step-0')).toBeOnTheScreen();
      changeTo('active');
      await advance(0);
      expect(onCue.mock.calls).toEqual([['next']]);
      expect(screen.getByTestId('run-step-1')).toBeOnTheScreen();
      expect(play).not.toHaveBeenCalled();
    } finally {
      unmount();
      AppState.currentState = originalState;
      Object.defineProperty(AppState, 'addEventListener', original);
    }
  });

  it('Next cancels the queued tick and schedules no more ticks for the step it left', async () => {
    const play = jest.fn();
    const cancel = jest.fn();
    const prepareTick = jest.fn(() => ({ play, cancel }));
    setupRunScreen({ snapshot: timed, prepareTick });
    await advance(0);
    await advance(975);
    expect(prepareTick).toHaveBeenCalledTimes(1);

    // Let the scheduled playback and next preparation come due before React cleans up the old step.
    await act(async () => {
      fireEvent.press(screen.getByTestId('manual-next'));
      jest.advanceTimersByTime(1_100);
    });
    expect(screen.getByTestId('run-step-1')).toBeOnTheScreen();
    expect(play).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(prepareTick).toHaveBeenCalledTimes(1);
  });

  describe('when "next" and zero come together', () => {
    const threeTimed: RoutineRunSnapshot = {
      ...timed,
      steps: timed.steps.map((step) => ({ ...step, timerSeconds: 5 })),
    };
    async function listeningNearZero() {
      const onCue = jest.fn();
      const run = setupRunScreen({ snapshot: threeTimed, onCue });
      await advance(0);
      await act(async () => run.playback.completePlayback());
      await advance(4750);
      return { ...run, onCue };
    }
    const onStep = (index: number) => expect(screen.getByTestId(`run-step-${index}`)).toBeOnTheScreen();

    it('moves on once when "next" is heard just before zero', async () => {
      const { recognition, onCue } = await listeningNearZero();

      await act(async () => {
        recognition.emitResult({ transcript: 'next', isFinal: true });
        jest.advanceTimersByTime(250);
      });

      onStep(1);
      expect(onCue).toHaveBeenCalledTimes(1);
    });

    it('moves on once when "next" is heard just after zero', async () => {
      const { recognition, onCue } = await listeningNearZero();

      await act(async () => {
        jest.advanceTimersByTime(250);
        recognition.emitResult({ transcript: 'next', isFinal: true });
      });

      onStep(1);
      expect(onCue).toHaveBeenCalledTimes(1);
    });
  });

  it('waits on an untimed step as today', async () => {
    setupRunScreen({ snapshot: timed });
    await advance(0);
    await advance(5000);
    expect(screen.getByTestId('run-step-1')).toBeOnTheScreen();

    await advance(60_000);
    expect(screen.getByTestId('run-step-1')).toBeOnTheScreen();
  });

  it('keeps the countdown running through a repeat', async () => {
    const { playback, recognition } = setupRunScreen({ snapshot: timed });
    await advance(0);
    await act(async () => playback.completePlayback());
    await advance(3000);

    await act(async () => recognition.emitResult({ transcript: 'repeat', isFinal: true }));
    await advance(1000);
    expect(timeLeft()).toBe('1 second left');
    await advance(1000);
    expect(screen.getByTestId('run-step-1')).toBeOnTheScreen();
  });

  it('starts the step you land on from its full time after next or previous', async () => {
    setupRunScreen({ snapshot: timed });
    await advance(0);
    await advance(4000);

    fireEvent.press(screen.getByTestId('manual-next'));
    fireEvent.press(screen.getByTestId('manual-previous'));
    await advance(0);

    expect(timeLeft()).toBe('5 seconds left');
    await advance(4000);
    expect(screen.getByTestId('run-step-0')).toBeOnTheScreen();
  });

  it('finishes the run when the last step’s countdown runs out', async () => {
    const onCompletion = jest.fn();
    setupRunScreen({ snapshot: timed, onCompletion });
    await advance(0);
    await advance(5000);
    fireEvent.press(screen.getByTestId('manual-next'));
    await advance(3000);

    expect(screen.getByTestId('completion-screen')).toBeOnTheScreen();
  });

  describe('Previous on a timed step', () => {
    it('restarts the timer more than 2 s in, with the previous cue and the step read again', async () => {
      const onCue = jest.fn();
      const { playback } = setupRunScreen({ snapshot: timed, onCue });
      await advance(0);
      await act(async () => playback.completePlayback());
      await advance(3000);
      expect(timeLeft()).toBe('2 seconds left');
      expect(screen.getByTestId('manual-previous')).toHaveProp('accessibilityLabel', 'Restart the timer');

      fireEvent.press(screen.getByTestId('manual-previous'));
      await advance(0);

      expect(onCue).toHaveBeenCalledWith('previous');
      expect(screen.getByTestId('run-step-0')).toBeOnTheScreen();
      expect(timeLeft()).toBe('5 seconds left');
      await advance(300);
      expect(playback.spoken).toEqual(['Plank', 'Plank']);
    });

    it('restarts the timer when pressed just past 2 s, between two checks of the countdown', async () => {
      const onCue = jest.fn();
      const { playback } = setupRunScreen({ snapshot: timed, onCue });
      await advance(0);
      await act(async () => playback.completePlayback());
      await advance(2000);
      // The countdown last checked the time exactly 2 s in; 2.1 s in is past it.
      await advance(100);

      fireEvent.press(screen.getByTestId('manual-previous'));
      await advance(0);

      expect(onCue).toHaveBeenCalledWith('previous');
      expect(timeLeft()).toBe('5 seconds left');
    });

    it.each([false, true])('Restart the timer restores the first step’s full time and disables Previous (starts paused: %s)', async (paused) => {
      setupRunScreen({ snapshot: timed });
      await advance(0);
      await advance(3000);
      if (paused) fireEvent.press(screen.getByRole('button', { name: 'Pause' }));

      fireEvent.press(screen.getByTestId('manual-previous'));
      await advance(0);

      expect(timeLeft()).toBe('5 seconds left');
      expect(screen.getByTestId('manual-previous')).toHaveProp('accessibilityLabel', 'Previous');
      expect(screen.getByTestId('manual-previous')).toHaveProp('accessibilityState', { disabled: true });
      if (paused) {
        expect(screen.getByRole('button', { name: 'Resume' })).toBeOnTheScreen();
        await advance(6000);
        expect(timeLeft()).toBe('5 seconds left');
      }
    });

    it('goes back a step in the first 2 s', async () => {
      setupRunScreen({ snapshot: timed });
      await advance(0);
      fireEvent.press(screen.getByTestId('manual-next'));
      await advance(0);
      fireEvent.press(screen.getByTestId('manual-next'));
      await advance(1000);

      expect(screen.getByTestId('manual-previous')).toHaveProp('accessibilityLabel', 'Previous');
      fireEvent.press(screen.getByTestId('manual-previous'));
      await advance(0);
      expect(screen.getByTestId('run-step-1')).toBeOnTheScreen();
    });
  });

  describe('spoken Previous on a timed step', () => {
    async function listenOnSecondStep(delayReadiness = false) {
      const snapshot = { ...timed, steps: [timed.steps[1], { ...timed.steps[0], timerSeconds: 30 }] };
      const { playback, recognition } = setupRunScreen({ snapshot });
      const say = async (transcript: string) => {
        await act(async () => recognition.emitResult({ transcript, isFinal: true }));
      };
      await advance(0);
      await act(async () => playback.completePlayback());
      await say('next');
      await advance(3000);
      recognition.readyImmediately = !delayReadiness;
      await act(async () => playback.completePlayback());
      return { playback, recognition, say };
    }

    it('goes back when you say Previous 4.7 seconds after listening starts, even if recognition failed to start at first', async () => {
      const { playback, recognition, say } = await listenOnSecondStep(true);
      await act(async () => recognition.emitError('busy'));
      await advance(500);
      await act(async () => recognition.emitReady());
      await advance(4700);

      await say('previous');

      expect(playback.spoken.at(-1)).toBe('Rest');
    });

    it('goes back when “Previous” is recognized exactly five seconds after listening begins', async () => {
      const { playback, say } = await listenOnSecondStep();
      await advance(5000);

      await say('previous');

      expect(playback.spoken.at(-1)).toBe('Rest');
    });

    it('restarts the timer when “Previous” is recognized more than five seconds after listening begins', async () => {
      const { playback, say } = await listenOnSecondStep();
      await advance(5001);

      await say('previous');

      expect(timeLeft()).toBe('30 seconds left');
      expect(playback.spoken.at(-1)).toBe('Plank');
    });

    it('goes back when “Previous” is recognized as soon as listening begins on a restarted timer', async () => {
      const { playback, say } = await listenOnSecondStep();
      await advance(6000);
      await say('previous');
      await advance(3000);
      await act(async () => playback.completePlayback());

      await say('previous');

      expect(playback.spoken.at(-1)).toBe('Rest');
    });

    it('goes back when “Previous” is recognized five unpaused seconds after listening begins', async () => {
      const { playback, say } = await listenOnSecondStep();
      await advance(1000);
      fireEvent.press(screen.getByRole('button', { name: 'Pause' }));
      await advance(20_000);
      fireEvent.press(screen.getByRole('button', { name: 'Resume' }));
      await advance(4000);

      await say('previous');

      expect(playback.spoken.at(-1)).toBe('Rest');
    });

    it('goes back when “Previous” is recognized after Repeat and within five seconds of first listening', async () => {
      const { playback, say } = await listenOnSecondStep();
      await advance(1000);
      await say('repeat');
      await advance(2000);
      await act(async () => playback.completePlayback());
      await advance(1000);

      await say('previous');

      expect(playback.spoken.at(-1)).toBe('Rest');
    });

    it('restarts the timer when “Previous” follows a Repeat that finishes more than five seconds after listening first begins', async () => {
      const { playback, say } = await listenOnSecondStep();
      await advance(4000);
      await say('repeat');
      await advance(2000);
      await act(async () => playback.completePlayback());

      await say('previous');

      expect(timeLeft()).toBe('30 seconds left');
    });
  });

  it('holds a paused timer, however long, and carries on from where it was', async () => {
    setupRunScreen({ snapshot: timed });
    await advance(0);
    await advance(2000);

    fireEvent.press(screen.getByTestId('run-pause'));
    await advance(60_000);
    expect(timeLeft()).toBe('3 seconds left');
    expect(screen.getByTestId('run-step-0')).toBeOnTheScreen();
    expect(screen.getByTestId('run-pause')).toHaveProp('accessibilityLabel', 'Resume');

    fireEvent.press(screen.getByTestId('run-pause'));
    await advance(3000);
    expect(screen.getByTestId('run-step-1')).toBeOnTheScreen();
  });

  it('lets Pause be pressed only on a step with a timer', async () => {
    setupRunScreen({ snapshot: timed });
    await advance(0);
    expect(screen.getByTestId('run-pause')).toBeEnabled();
    fireEvent.press(screen.getByTestId('manual-next'));
    await advance(0);
    expect(screen.queryByTestId('run-pause')).toBeNull();
  });
});
