import { act, fireEvent, screen } from '@testing-library/react-native';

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
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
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

    it('dims Previous straight after it restarts the first step\'s timer', async () => {
      setupRunScreen({ snapshot: timed });
      await advance(0);
      await advance(3000);

      fireEvent.press(screen.getByTestId('manual-previous'));
      await advance(0);

      expect(timeLeft()).toBe('5 seconds left');
      expect(screen.getByTestId('manual-previous')).toHaveProp('accessibilityLabel', 'Previous');
      expect(screen.getByTestId('manual-previous')).toHaveProp('accessibilityState', { disabled: true });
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
    expect(screen.getByTestId('run-pause')).toBeDisabled();
  });
});
