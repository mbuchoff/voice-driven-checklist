import { act, fireEvent, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Alert, BackHandler, Platform } from 'react-native';

import { flushRunEffects as flush, setupRunScreen as setup } from './RunScreen.testSupport';
import type { RoutineRunSnapshot } from './types';

jest.mock('@/src/services/power/countdownWakeLock', () => ({
  acquireCountdownWakeLock: jest.fn(),
  releaseCountdownWakeLock: jest.fn(),
}));

const morning: RoutineRunSnapshot = {
  routineId: 'morning',
  routineTitle: 'Morning reset',
  steps: [
    { id: 'squats', text: 'Squats', order: 0, timerSeconds: null, targetReps: 15 },
    { id: 'lunges', text: 'Lunges', order: 1, timerSeconds: null, targetReps: 12 },
    { id: 'blinds', text: 'Open the blinds', order: 2, timerSeconds: null, targetReps: null },
  ],
};

const defaultPlatformOS = Platform.OS;

async function next() {
  fireEvent.press(screen.getByTestId('manual-next'));
  await flush();
}

describe('RunScreen reps', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => defaultPlatformOS });
  });

  it('shows the step\'s reps at its target, lets the dial change them, confirms them with ✓, and opens the dial again when they\'re tapped', async () => {
    setup({ snapshot: morning });
    await flush();

    expect(screen.getByTestId('run-reps-dial-0')).toHaveProp('accessibilityValue', expect.objectContaining({ now: 15, text: '15' }));
    fireEvent(screen.getByTestId('run-reps-dial-0'), 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
    await flush();
    expect(screen.getByTestId('run-reps-dial-0')).toHaveProp('accessibilityValue', expect.objectContaining({ now: 16 }));

    fireEvent.press(screen.getByTestId('run-reps-confirm-0'));
    await flush();
    expect(screen.getByTestId('run-reps-confirmed-0')).toHaveProp('accessibilityLabel', 'Squats, 16 of 15 reps, confirmed');
    expect(screen.queryByTestId('run-reps-dial-0')).toBeNull();

    // Tapping the count opens the dial again.
    fireEvent.press(screen.getByTestId('run-reps-confirmed-0'));
    await flush();
    expect(screen.getByTestId('run-reps-dial-0')).toBeOnTheScreen();
  });

  it('puts reps not confirmed in the next step\'s corner card, which TalkBack no longer reaches once they\'re confirmed there', async () => {
    setup({ snapshot: morning });
    await flush();
    await next();

    expect(screen.getByTestId('run-corner-0')).toBeOnTheScreen();
    expect(screen.getByTestId('run-corner-dial-0')).toHaveProp('accessibilityValue', expect.objectContaining({ now: 15 }));
    fireEvent.press(screen.getByTestId('run-corner-confirm-0'));
    await flush();
    expect(screen.queryByTestId('run-corner-0')).toBeNull();
  });

  it('keeps the corner card and the voice card clear of the screen\'s side insets', async () => {
    setup({ snapshot: morning, insets: { left: 48, right: 32, top: 0, bottom: 0 } });
    await flush();
    await next();
    fireEvent.press(screen.getByTestId('run-mic'));
    await flush();

    expect(screen.getByTestId('run-corner-0')).toHaveStyle({ left: 48 + 18 });
    expect(screen.getByTestId('voice-card')).toHaveStyle({ right: 32 + 14 });
  });

  it('announces a step\'s timer and reps on arrival with TalkBack', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
    setup({
      screenReaderEnabled: true,
      snapshot: { ...morning, steps: [{ ...morning.steps[0], timerSeconds: 45 }, ...morning.steps.slice(1)] },
    });
    await flush();
    expect(announce).toHaveBeenCalledWith('Timed step, 45 seconds. 15 reps.');
  });

  it('announces the reps as dialled in this run on coming back to a step, with TalkBack', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
    setup({ screenReaderEnabled: true, snapshot: morning });
    await flush();
    fireEvent(screen.getByTestId('run-reps-dial-0'), 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
    await flush();
    await next();

    fireEvent.press(screen.getByTestId('manual-previous'));
    await flush();

    expect(announce).toHaveBeenLastCalledWith('16 reps.');
  });

  describe('"All done"', () => {
    async function finish(options: Parameters<typeof setup>[0] = {}) {
      const run = setup({ snapshot: morning, ...options });
      await flush();
      await next();
      await next();
      await next();
      return run;
    }

    it('lists each step with reps, and waits for every one to be confirmed', async () => {
      await finish();

      expect(screen.getByText('All done')).toBeOnTheScreen();
      expect(screen.getByText('Morning reset · 3 steps')).toBeOnTheScreen();
      expect(screen.getByTestId('completion-dial-0')).toBeOnTheScreen();
      expect(screen.getByTestId('completion-dial-1')).toBeOnTheScreen();
      expect(screen.queryByTestId('completion-row-2')).toBeNull();
      expect(screen.getByTestId('completion-return')).toBeDisabled();
      expect(screen.getByText('Confirm the reps above to finish')).toBeOnTheScreen();
      expect(screen.queryByText(/run it again/i)).toBeNull();
    });

    it('saves each step\'s confirmed reps as its target (0 included) and leaves', async () => {
      const onSaveReps = jest.fn();
      const { onExit } = await finish({ onSaveReps });

      fireEvent.press(screen.getByTestId('completion-confirm-0'));
      fireEvent(screen.getByTestId('completion-dial-1'), 'accessibilityAction', { nativeEvent: { actionName: 'decrement' } });
      await flush();
      for (let i = 0; i < 11; i++) {
        fireEvent(screen.getByTestId('completion-dial-1'), 'accessibilityAction', { nativeEvent: { actionName: 'decrement' } });
      }
      await flush();
      expect(screen.getByTestId('completion-dial-1')).toHaveProp('accessibilityValue', expect.objectContaining({ now: 0 }));
      fireEvent.press(screen.getByTestId('completion-confirm-1'));
      await flush();

      expect(screen.getByTestId('completion-confirmed-0')).toHaveProp('accessibilityLabel', 'Squats, 15 of 15 reps, confirmed');
      expect(screen.getByTestId('completion-return')).toBeEnabled();
      fireEvent.press(screen.getByTestId('completion-return'));
      await flush();

      expect(onSaveReps).toHaveBeenCalledWith([
        { stepId: 'squats', reps: 15 },
        { stepId: 'lunges', reps: 0 },
      ]);
      expect(onExit).toHaveBeenCalledTimes(1);
    });

    it('says so when the reps can\'t be saved, and stays so it can be tried again', async () => {
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
      const onSaveReps = jest.fn().mockRejectedValueOnce(new Error('database is locked')).mockResolvedValueOnce(undefined);
      const { onExit } = await finish({ onSaveReps });
      fireEvent.press(screen.getByTestId('completion-confirm-0'));
      fireEvent.press(screen.getByTestId('completion-confirm-1'));
      await flush();

      fireEvent.press(screen.getByTestId('completion-return'));
      await flush();
      expect(alert).toHaveBeenCalledWith('Couldn\u2019t save your reps', expect.any(String));
      expect(onExit).not.toHaveBeenCalled();
      expect(screen.getByTestId('completion-return')).toBeEnabled();

      fireEvent.press(screen.getByTestId('completion-return'));
      await flush();
      expect(onSaveReps).toHaveBeenCalledTimes(2);
      expect(onExit).toHaveBeenCalledTimes(1);
    });

    it('lets confirmed reps be changed again', async () => {
      await finish();
      fireEvent.press(screen.getByTestId('completion-confirm-0'));
      fireEvent.press(screen.getByTestId('completion-confirm-1'));
      await flush();

      fireEvent.press(screen.getByTestId('completion-confirmed-1'));
      await flush();
      expect(screen.getByTestId('completion-dial-1')).toBeOnTheScreen();
      expect(screen.getByTestId('completion-return')).toBeDisabled();
    });

    describe('Android Back', () => {
      let backHandler: (() => boolean | null | undefined) | null = null;
      beforeEach(() => {
        Object.defineProperty(Platform, 'OS', { configurable: true, get: () => 'android' });
        jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
          backHandler = handler;
          return { remove: jest.fn() };
        });
      });

      it('asks before leaving without saving, and stays on "Keep going"', async () => {
        const onSaveReps = jest.fn();
        const confirmLeave = jest.fn(async () => false);
        const { onExit } = await finish({ onSaveReps, confirmLeave });

        await act(async () => {
          backHandler?.();
        });
        await flush();
        expect(confirmLeave).toHaveBeenCalledTimes(1);
        expect(onExit).not.toHaveBeenCalled();
        expect(screen.getByText('All done')).toBeOnTheScreen();
      });

      it('asks once when Back is pressed again while it\'s asking, and leaves once', async () => {
        let answer: (leave: boolean) => void = () => undefined;
        const confirmLeave = jest.fn(() => new Promise<boolean>((resolve) => { answer = resolve; }));
        const { onExit } = await finish({ onSaveReps: jest.fn(), confirmLeave });

        await act(async () => {
          backHandler?.();
          backHandler?.();
        });
        await act(async () => answer(true));
        await flush();

        expect(confirmLeave).toHaveBeenCalledTimes(1);
        expect(onExit).toHaveBeenCalledTimes(1);
      });

      it('leaves without saving anything on "Leave"', async () => {
        const onSaveReps = jest.fn();
        const confirmLeave = jest.fn(async () => true);
        const { onExit } = await finish({ onSaveReps, confirmLeave });
        fireEvent.press(screen.getByTestId('completion-confirm-0'));
        await flush();

        await act(async () => {
          backHandler?.();
        });
        await flush();
        expect(onExit).toHaveBeenCalledTimes(1);
        expect(onSaveReps).not.toHaveBeenCalled();
      });
    });
  });
});
