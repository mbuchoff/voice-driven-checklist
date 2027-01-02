import { act, fireEvent, screen } from '@testing-library/react-native';

import type { ListeningIssue } from '@/src/services/speech/listening';

import { flushRunEffects as flush, setupRunScreen as setup } from './RunScreen.testSupport';
import {
  applyHeldStopControlSizeIfActive,
  getHeldStopControlSize,
  getStopControlPosition,
} from './StopRunControl';

describe('RunScreen speech start-up', () => {
  it('explains that the Listening notification is blocked when Android refuses it during run startup', async () => {
    const { recognition } = setup({
      onVoiceRunStart: async () => ({ kind: 'unavailable', issue: 'listening-channel' }),
    });
    await flush();
    fireEvent.press(screen.getByTestId('run-mic'));

    expect(screen.getByTestId('voice-unavailable')).toHaveTextContent(/turn on the voice checklist listening notification/i);
    expect(recognition.startCount).toBe(0);
    fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByLabelText('Item two')).toBeOnTheScreen();
  });

  it('stops listening and keeps the current step when Android blocks the Listening notification during the run', async () => {
    let reportIssue!: (issue: ListeningIssue) => void;
    const stopService = jest.fn();
    const { playback, recognition } = setup({
      onVoiceRunStart: async () => ({ kind: 'ready' }),
      onVoiceRunStop: stopService,
      watchVoiceAccess: (report) => { reportIssue = report; return () => {}; },
    });
    await flush();
    await act(async () => playback.completePlayback());
    expect(recognition.isListening()).toBe(true);

    await act(async () => reportIssue('listening-channel'));
    await flush();
    fireEvent.press(screen.getByTestId('run-mic'));
    expect(screen.getByTestId('voice-unavailable')).toHaveTextContent(/turn on the voice checklist listening notification/i);
    expect(screen.getByLabelText('Item one')).toBeOnTheScreen();
    expect(recognition.isListening()).toBe(false);
    expect(stopService).toHaveBeenCalledTimes(1);
    fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByLabelText('Item two')).toBeOnTheScreen();
  });

  it('stops the Listening service after completion when its notification is blocked just before the final Next', async () => {
    let reportIssue!: (issue: ListeningIssue) => void;
    let finishCue!: () => void;
    const cue = new Promise<void>((resolve) => { finishCue = resolve; });
    const stopService = jest.fn();
    setup({
      onVoiceRunStart: async () => ({ kind: 'ready' }),
      onVoiceRunStop: stopService,
      onCompletion: () => cue,
      watchVoiceAccess: (report) => { reportIssue = report; return () => {}; },
    });
    await flush();
    fireEvent.press(screen.getByTestId('manual-next'));
    fireEvent.press(screen.getByTestId('manual-next'));
    await act(async () => {
      reportIssue('listening-channel');
      fireEvent.press(screen.getByTestId('manual-next'));
    });
    expect(screen.getByTestId('completion-screen')).toBeOnTheScreen();
    expect(stopService).not.toHaveBeenCalled();
    await act(async () => finishCue());
    expect(stopService).toHaveBeenCalledTimes(1);
  });

  it('begins playback of the first item when playback is available', async () => {
    const { playback } = setup();
    await flush();
    expect(playback.spoken).toEqual(['Item one']);
  });

  it('waits for the Android voice run startup before speaking the first item', async () => {
    let resolveStartup!: () => void;
    const startupFinished = new Promise<void>((resolve) => {
      resolveStartup = resolve;
    });
    const { playback, recognition } = setup({
      onVoiceRunStart: jest.fn(() => startupFinished.then(() => ({ kind: 'ready' as const }))),
    });
    await flush();

    expect(playback.spoken).toEqual([]);
    expect(recognition.startCount).toBe(0);

    await act(async () => {
      resolveStartup();
      await startupFinished;
    });
    await flush();

    expect(playback.spoken).toEqual(['Item one']);
    expect(recognition.startCount).toBe(0);
  });

  it('does not start recognition while speaking', async () => {
    const { recognition } = setup();
    await flush();
    expect(recognition.startCount).toBe(0);
    expect(recognition.isListening()).toBe(false);
  });

  it('starts recognition once playback finishes', async () => {
    const { playback, recognition } = setup();
    await flush();

    playback.completePlayback();
    await flush();

    expect(recognition.startCount).toBe(1);
    expect(recognition.isListening()).toBe(true);
  });
});

describe('RunScreen voice commands that do nothing', () => {
  it('keeps listening after "previous" on the first step, so "next" still moves on', async () => {
    const { playback, recognition } = setup();
    await flush();
    playback.completePlayback();
    await flush();

    act(() => recognition.emitResult({ transcript: 'previous', isFinal: true }));
    await flush();
    expect(recognition.isListening()).toBe(true);

    act(() => recognition.emitResult({ transcript: 'next', isFinal: true }));
    await flush();
    expect(playback.spoken).toEqual(['Item one', 'Item two']);
  });
});

describe('StopRunControl hold sizing', () => {
  it('grows with the pointer contact and stays centered as the pointer moves', () => {
    expect(getHeldStopControlSize(1, 1)).toBe(66);
    expect(getHeldStopControlSize(52, 44)).toBe(76);
    expect(getHeldStopControlSize(56, 48)).toBe(80);
    expect(getHeldStopControlSize(200, 200)).toBe(108);

    const bounds = { left: -40, top: -35, width: 300, height: 230 };
    expect(getStopControlPosition(76, 31, 27, bounds)).toEqual({ left: -7, top: -11 });
    expect(getStopControlPosition(76, 60, 10, bounds)).toEqual({ left: 22, top: -28 });
  });

  it('ignores pointer contact sizing after the hold has ended', () => {
    const size = { value: 44 };
    expect(applyHeldStopControlSizeIfActive(size, { value: false }, 56, 48)).toBe(false);
    expect(size.value).toBe(44);
    expect(applyHeldStopControlSizeIfActive(size, { value: true }, 56, 48)).toBe(true);
    expect(size.value).toBe(80);
  });
});
