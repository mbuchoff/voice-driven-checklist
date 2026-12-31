import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { BackHandler, Platform, StyleSheet } from 'react-native';

import {
  flushRunEffects as flush,
  runSnapshot,
  setupRunScreen as setup,
} from './RunScreen.testSupport';
const defaultPlatformOS = Platform.OS;
const defaultPlatformVersion = Platform.Version;
let mockHardwareBackHandler: (() => boolean | null | undefined) | null = null;

function useAndroidHardwareBack() {
  Object.defineProperty(Platform, 'OS', {
    configurable: true,
    get: () => 'android',
  });
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
    mockHardwareBackHandler = handler;
    return { remove: jest.fn() };
  });
}

/** Taps the mic, which shows what you can say (or why voice is off). */
function openVoiceCard() {
  fireEvent.press(screen.getByTestId('run-mic'));
}

describe('RunScreen', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    mockHardwareBackHandler = null;
    Object.defineProperty(Platform, 'OS', {
      configurable: true,
      get: () => defaultPlatformOS,
    });
    Object.defineProperty(Platform, 'Version', {
      configurable: true,
      get: () => defaultPlatformVersion,
    });
  });

  it('shows a timed step\'s full time on Android, where the countdown loads its power module', async () => {
    useAndroidHardwareBack();
    setup({
      snapshot: { ...runSnapshot, steps: runSnapshot.steps.map((step) => ({ ...step, timerSeconds: 30 })) },
      screenReaderEnabled: true,
    });
    await flush();

    // The time is drawn; TalkBack reads its label.
    expect(screen.getByTestId('run-countdown')).toHaveProp('accessibilityLabel', '30 seconds left');
  });

  it.each(['left', 'right'] as const)('with a camera cutout on the %s, the step and countdown keep their horizontal positions and the header clears the cutout', async (side) => {
    const options = {
      initialAvailability: { spokenPlaybackAvailable: false, listeningAccess: { kind: 'off' } as const },
      snapshot: { ...runSnapshot, steps: [{ ...runSnapshot.steps[0], timerSeconds: 14 }] },
    };
    const positions = () => {
      const time = screen.getByTestId('run-countdown').props.style;
      const step = screen.getByTestId('run-step-0').props.style;
      const header = StyleSheet.flatten(screen.getByTestId('run-header').props.style);
      return {
        timeCentre: time.left + time.width / 2,
        stepCentre: step.left + step.width / 2,
        headerLeft: header.left,
        headerRight: header.left + header.width,
      };
    };
    const plain = setup(options);
    await flush();
    const baseline = positions();
    plain.unmount();

    const left = side === 'left' ? 52 : 0;
    const right = side === 'right' ? 52 : 0;
    setup({ ...options, insets: { top: 0, bottom: 0, left, right } });
    await flush();

    expect(positions()).toEqual({
      ...baseline,
      headerLeft: baseline.headerLeft + left,
      headerRight: baseline.headerRight - right,
    });
  });

  describe('initial render', () => {

    it('skips initial playback when spoken playback is unavailable and goes straight to listening', async () => {
      const { playback, recognition } = setup({
        initialAvailability: { spokenPlaybackAvailable: false, listeningAccess: { kind: 'available' } },
      });
      await flush();
      expect(playback.spoken).toEqual([]);
      expect(recognition.startCount).toBe(1);
    });

    it('shows voice off on the mic, says on its card that speech recognition isn\'t available, and Next still moves on', async () => {
      const { recognition } = setup({
        initialAvailability: { spokenPlaybackAvailable: true, listeningAccess: { kind: 'unavailable', issue: 'recognizer' } },
      });
      await flush();
      expect(screen.getByTestId('run-mic')).toHaveProp('accessibilityValue', { text: 'Off' });
      openVoiceCard();
      expect(screen.getByTestId('voice-unavailable')).toHaveTextContent(
        'Speech recognition isn\u2019t available on this phone right now. The buttons still work.',
      );
      expect(recognition.startCount).toBe(0);
      fireEvent.press(screen.getByTestId('manual-next'));
      await flush();
      expect(screen.getByLabelText('Item two')).toBeOnTheScreen();
    });
  });

  describe('when voice or reading aloud isn\'t available', () => {
    it('says to allow the microphone when it was refused', async () => {
      setup({ initialAvailability: { spokenPlaybackAvailable: true, listeningAccess: { kind: 'unavailable', issue: 'microphone' } } });
      await flush();
      expect(screen.getByTestId('run-mic')).toHaveProp('accessibilityValue', { text: 'Off' });
      openVoiceCard();
      expect(screen.getByTestId('voice-unavailable')).toHaveTextContent(
        'Allow the microphone to use listening. The buttons still work. Open Settings → Listening to fix it.',
      );
    });

    it('says to allow the microphone when it\'s refused during the run', async () => {
      const { playback, recognition } = setup();
      await flush();
      playback.completePlayback();
      await flush();
      act(() => recognition.emitError('not-allowed'));
      await flush();
      openVoiceCard();
      expect(screen.getByTestId('voice-unavailable')).toHaveTextContent(/allow the microphone/i);
    });

    it('shows the mic listening without reading aloud when steps can\'t be read aloud, and its card lists the commands and says steps aren\'t read aloud', async () => {
      setup({ initialAvailability: { spokenPlaybackAvailable: false, listeningAccess: { kind: 'available' } } });
      await flush();
      expect(screen.getByTestId('run-mic')).toHaveProp('accessibilityValue', { text: 'Listening; steps aren\u2019t read aloud' });
      openVoiceCard();
      for (const command of ['Next', 'Previous', 'Repeat']) expect(screen.getByText(`\u201c${command}\u201d`)).toBeOnTheScreen();
      expect(screen.getByTestId('playback-unavailable')).toBeOnTheScreen();
    });
  });

  describe('voice commands', () => {
    it('advances on "next"', async () => {
      const { playback, recognition } = setup();
      await flush();
      playback.completePlayback();
      await flush();

      act(() => recognition.emitResult({ transcript: 'next', isFinal: true }));
      await flush();

      expect(screen.getByLabelText('Item two')).toBeOnTheScreen();
      expect(screen.getByLabelText(/step 2 of 3/i)).toBeOnTheScreen();
      expect(playback.spoken).toEqual(['Item one', 'Item two']);
    });

    it('advances on a strict non-final "next" command', async () => {
      const { playback, recognition } = setup();
      await flush();
      playback.completePlayback();
      await flush();

      act(() => recognition.emitResult({ transcript: 'next', isFinal: false }));
      await flush();

      expect(screen.getByLabelText('Item two')).toBeOnTheScreen();
      expect(screen.getByLabelText(/step 2 of 3/i)).toBeOnTheScreen();
      expect(playback.spoken).toEqual(['Item one', 'Item two']);
    });

    it('waits for finalization before accepting loose command phrases', async () => {
      const { playback, recognition } = setup();
      await flush();
      playback.completePlayback();
      await flush();

      act(() => recognition.emitResult({ transcript: 'go to the next one please', isFinal: false }));
      await flush();

      expect(screen.getByLabelText('Item one')).toBeOnTheScreen();
      expect(playback.spoken).toEqual(['Item one']);

      act(() => recognition.emitResult({ transcript: 'go to the next one please', isFinal: true }));
      await flush();

      expect(screen.getByLabelText('Item two')).toBeOnTheScreen();
      expect(playback.spoken).toEqual(['Item one', 'Item two']);
    });

    it('ignores extra finalized commands from the same listening cycle', async () => {
      const { playback, recognition } = setup();
      await flush();
      playback.completePlayback();
      await flush();

      act(() => {
        recognition.emitResult({ transcript: 'next', isFinal: true });
        recognition.emitResult({ transcript: 'next', isFinal: true });
      });
      await flush();

      expect(screen.getByLabelText('Item two')).toBeOnTheScreen();
      expect(screen.getByLabelText(/step 2 of 3/i)).toBeOnTheScreen();
      expect(screen.queryByLabelText('Item three')).toBeNull();
    });

    it('ignores a final command repeated after an accepted interim command', async () => {
      const { playback, recognition } = setup();
      await flush();
      playback.completePlayback();
      await flush();

      act(() => {
        recognition.emitResult({ transcript: 'next', isFinal: false });
        recognition.emitResult({ transcript: 'next', isFinal: true });
      });
      await flush();

      expect(screen.getByLabelText('Item two')).toBeOnTheScreen();
      expect(screen.getByLabelText(/step 2 of 3/i)).toBeOnTheScreen();
      expect(screen.queryByLabelText('Item three')).toBeNull();
    });

    it('does not reopen the mic when a command result is immediately followed by recognition end', async () => {
      const { playback, recognition } = setup();
      await flush();
      playback.completePlayback();
      await flush();
      const startsBefore = recognition.startCount;

      act(() => {
        recognition.emitResult({ transcript: 'next', isFinal: true });
        recognition.emitError('aborted');
      });

      expect(recognition.startCount).toBe(startsBefore);
      await flush();
      expect(screen.getByLabelText('Item two')).toBeOnTheScreen();
    });

    it('rearms listening after a command when spoken playback is unavailable', async () => {
      const { recognition } = setup({
        initialAvailability: { spokenPlaybackAvailable: false, listeningAccess: { kind: 'available' } },
      });
      await flush();
      const startsBefore = recognition.startCount;

      act(() => {
        recognition.emitResult({ transcript: 'next', isFinal: true });
        recognition.emitError('aborted');
      });
      await flush();

      expect(screen.getByLabelText('Item two')).toBeOnTheScreen();
      expect(recognition.startCount).toBeGreaterThan(startsBefore);
      expect(recognition.isListening()).toBe(true);
    });

    it('repeats the current item on "repeat" without changing progress', async () => {
      const { playback, recognition } = setup();
      await flush();
      playback.completePlayback();
      await flush();

      act(() => recognition.emitResult({ transcript: 'repeat', isFinal: true }));
      await flush();

      expect(screen.getByLabelText('Item one')).toBeOnTheScreen();
      expect(screen.getByLabelText(/step 1 of 3/i)).toBeOnTheScreen();
      expect(playback.spoken).toEqual(['Item one', 'Item one']);
    });

    it('moves back on "previous" and re-speaks', async () => {
      const { playback, recognition } = setup();
      await flush();
      // advance to item 2 first
      playback.completePlayback();
      await flush();
      act(() => recognition.emitResult({ transcript: 'next', isFinal: true }));
      await flush();
      playback.completePlayback();
      await flush();

      act(() => recognition.emitResult({ transcript: 'previous', isFinal: true }));
      await flush();

      expect(screen.getByLabelText('Item one')).toBeOnTheScreen();
      expect(playback.spoken).toEqual(['Item one', 'Item two', 'Item one']);
    });

    it('stays on the same item for non-command speech', async () => {
      const { playback, recognition } = setup();
      await flush();
      playback.completePlayback();
      await flush();

      act(() => recognition.emitResult({ transcript: 'hello world', isFinal: true }));
      await flush();

      expect(screen.getByLabelText('Item one')).toBeOnTheScreen();
      expect(playback.spoken).toEqual(['Item one']);
    });

    it('keeps the same continuous listening session after non-command speech', async () => {
      const { playback, recognition } = setup();
      await flush();
      playback.completePlayback();
      await flush();
      const startsBefore = recognition.startCount;

      act(() => recognition.emitResult({ transcript: 'gibberish', isFinal: true }));
      await flush();

      expect(recognition.startCount).toBe(startsBefore);
      expect(recognition.isListening()).toBe(true);
    });

    it('restarts after non-command speech when a non-continuous recognizer ends', async () => {
      const { playback, recognition } = setup();
      await flush();
      playback.completePlayback();
      await flush();
      const startsBefore = recognition.startCount;

      act(() => {
        recognition.emitResult({ transcript: 'gibberish', isFinal: true });
        recognition.emitError('aborted');
      });
      await flush();

      await waitFor(() => expect(recognition.startCount).toBeGreaterThan(startsBefore));
      expect(recognition.isListening()).toBe(true);
    });

    it('accepts a command that arrives immediately after a non-command phrase ends', async () => {
      const { playback, recognition } = setup();
      await flush();
      playback.completePlayback();
      await flush();

      act(() => {
        recognition.emitResult({ transcript: 'hello how are you doing', isFinal: true });
        recognition.emitError('aborted');
        recognition.emitResult({ transcript: 'next', isFinal: true });
      });
      await flush();

      expect(screen.getByLabelText('Item two')).toBeOnTheScreen();
      expect(screen.getByLabelText(/step 2 of 3/i)).toBeOnTheScreen();
      expect(playback.spoken).toEqual(['Item one', 'Item two']);
    });

    it('ignores non-final recognition results', async () => {
      const { playback, recognition } = setup();
      await flush();
      playback.completePlayback();
      await flush();

      act(() => recognition.emitResult({ transcript: 'ne', isFinal: false }));
      await flush();

      expect(playback.spoken).toEqual(['Item one']);
      expect(screen.queryByText('ne')).toBeNull();
    });
  });

  describe('manual controls', () => {
    it('interrupts speech and advances when Next is pressed mid-playback', async () => {
      const { playback } = setup();
      await flush();
      const stopBefore = playback.stopCount;

      fireEvent.press(screen.getByTestId('manual-next'));
      await flush();

      expect(playback.stopCount).toBeGreaterThan(stopBefore);
      expect(screen.getByLabelText('Item two')).toBeOnTheScreen();
      expect(playback.spoken).toEqual(['Item one', 'Item two']);
    });

    it('moves back when Previous is pressed', async () => {
      const { playback } = setup();
      await flush();
      // get to item 2
      fireEvent.press(screen.getByTestId('manual-next'));
      await flush();

      fireEvent.press(screen.getByTestId('manual-previous'));
      await flush();

      expect(screen.getByLabelText('Item one')).toBeOnTheScreen();
      expect(playback.spoken).toEqual(['Item one', 'Item two', 'Item one']);
    });

    it('dims Previous on the first step, where it does nothing', async () => {
      const { playback } = setup();
      await flush();
      const before = playback.spoken.length;

      expect(screen.getByTestId('manual-previous')).toBeDisabled();
      fireEvent.press(screen.getByTestId('manual-previous'));
      await flush();

      expect(screen.getByLabelText('Item one')).toBeOnTheScreen();
      expect(playback.spoken.length).toBe(before);
    });

    it('plays the action cue before beginning speech roughly 175ms later', async () => {
      const onCue = jest.fn();
      const { playback } = setup({ onCue });
      await flush();
      jest.useFakeTimers();

      fireEvent.press(screen.getByTestId('manual-next'));
      // The cue starts just after the press (the screen moves first).
      await act(async () => Promise.resolve());

      expect(onCue).toHaveBeenCalledWith('next');
      expect(playback.spoken).toEqual(['Item one']);
      await act(async () => Promise.resolve());

      await act(async () => {
        jest.advanceTimersByTime(174);
        await Promise.resolve();
      });
      expect(playback.spoken).toEqual(['Item one']);

      await act(async () => {
        jest.advanceTimersByTime(1);
        await Promise.resolve();
      });
      expect(playback.spoken).toEqual(['Item one', 'Item two']);
      jest.useRealTimers();
    });

    it('starts the speech delay only after the cue has begun playing', async () => {
      let cueStarted: () => void = () => undefined;
      const onCue = jest.fn(
        () => new Promise<boolean>((resolve) => {
          cueStarted = () => resolve(true);
        }),
      );
      const { playback } = setup({ onCue });
      await flush();
      jest.useFakeTimers();

      fireEvent.press(screen.getByTestId('manual-next'));
      await act(async () => Promise.resolve());
      act(() => jest.advanceTimersByTime(500));
      expect(playback.spoken).toEqual(['Item one']);

      await act(async () => cueStarted());
      act(() => jest.advanceTimersByTime(174));
      expect(playback.spoken).toEqual(['Item one']);

      await act(async () => jest.advanceTimersByTime(1));
      expect(playback.spoken).toEqual(['Item one', 'Item two']);
      jest.useRealTimers();
    });

    it('speaks immediately when the selected cue is silent', async () => {
      const { playback } = setup({ onCue: async () => false });
      await flush();
      jest.useFakeTimers();

      fireEvent.press(screen.getByTestId('manual-next'));
      await act(async () => Promise.resolve());

      expect(playback.spoken).toEqual(['Item one', 'Item two']);
      jest.useRealTimers();
    });

    it('uses distinct cues for Next, Repeat and Previous', async () => {
      const onCue = jest.fn();
      const { playback, recognition } = setup({ onCue });
      await flush();

      playback.completePlayback();
      await flush();
      act(() => recognition.emitResult({ transcript: 'repeat', isFinal: true }));
      await flush();
      fireEvent.press(screen.getByTestId('manual-next'));
      await flush();
      fireEvent.press(screen.getByTestId('manual-previous'));
      await flush();

      expect(onCue.mock.calls.map(([action]) => action)).toEqual(['repeat', 'next', 'previous']);
    });

    it('requests confirmation when Android back is pressed during an active run', async () => {
      useAndroidHardwareBack();
      const { onExit, onRequestStop } = setup();
      await flush();

      let handled = false;
      act(() => {
        handled = mockHardwareBackHandler?.() ?? false;
      });

      expect(handled).toBe(true);
      expect(onRequestStop).toHaveBeenCalledTimes(1);
      expect(onExit).not.toHaveBeenCalled();
    });

  });

  describe('completion', () => {
    it('shows the completed view after Next on the final item', async () => {
      const { playback, recognition, onCompletion } = setup();
      await flush();
      // advance to last item
      fireEvent.press(screen.getByTestId('manual-next'));
      await flush();
      fireEvent.press(screen.getByTestId('manual-next'));
      await flush();
      // press Next on final item
      fireEvent.press(screen.getByTestId('manual-next'));
      await flush();

      expect(screen.getByText('All done')).toBeOnTheScreen();
      expect(screen.getByTestId('completion-return')).toBeEnabled();
      expect(recognition.isListening()).toBe(false);
      expect(onCompletion).toHaveBeenCalledTimes(1);
      expect(playback.spoken).toEqual(['Item one', 'Item two', 'Item three']);
    });

    it('returns to the library when Android back is pressed after completion', async () => {
      useAndroidHardwareBack();
      const { onExit, onRequestStop } = setup();
      await flush();
      fireEvent.press(screen.getByTestId('manual-next'));
      await flush();
      fireEvent.press(screen.getByTestId('manual-next'));
      await flush();
      fireEvent.press(screen.getByTestId('manual-next'));
      await flush();

      let handled = false;
      act(() => {
        handled = mockHardwareBackHandler?.() ?? false;
      });

      expect(handled).toBe(true);
      expect(onExit).toHaveBeenCalledTimes(1);
      expect(onRequestStop).not.toHaveBeenCalled();
    });

    it('stops the listening service after the completion callback resolves', async () => {
      let resolveCompletion!: () => void;
      const completionFinished = new Promise<void>((resolve) => {
        resolveCompletion = resolve;
      });
      const onCompletion = jest.fn(() => completionFinished);
      const onVoiceRunStop = jest.fn();
      setup({ onCompletion, onVoiceRunStart: jest.fn(), onVoiceRunStop });
      await flush();

      fireEvent.press(screen.getByTestId('manual-next'));
      await flush();
      fireEvent.press(screen.getByTestId('manual-next'));
      await flush();
      fireEvent.press(screen.getByTestId('manual-next'));
      await flush();

      expect(onCompletion).toHaveBeenCalledTimes(1);
      expect(onVoiceRunStop).not.toHaveBeenCalled();

      await act(async () => {
        resolveCompletion();
        await completionFinished;
      });
      await flush();

      expect(onVoiceRunStop).toHaveBeenCalledTimes(1);
    });

    it('waits for pending listening-service startup before stopping it on completion', async () => {
      let resolveNotification!: () => void;
      const notificationStarted = new Promise<void>((resolve) => {
        resolveNotification = resolve;
      });
      const onCompletion = jest.fn();
      const onVoiceRunStop = jest.fn();
      setup({
        initialAvailability: { spokenPlaybackAvailable: false, listeningAccess: { kind: 'available' } },
        onCompletion,
        onVoiceRunStart: jest.fn(() => notificationStarted),
        onVoiceRunStop,
      });
      await flush();

      fireEvent.press(screen.getByTestId('manual-next'));
      await flush();
      fireEvent.press(screen.getByTestId('manual-next'));
      await flush();
      fireEvent.press(screen.getByTestId('manual-next'));
      await flush();

      expect(onCompletion).toHaveBeenCalledTimes(1);
      expect(onVoiceRunStop).not.toHaveBeenCalled();

      await act(async () => {
        resolveNotification();
        await notificationStarted;
      });
      await flush();

      expect(onVoiceRunStop).toHaveBeenCalledTimes(1);
    });

    it('Back to Routines calls onExit from "All done"', async () => {
      const { onExit } = setup();
      await flush();
      fireEvent.press(screen.getByTestId('manual-next'));
      await flush();
      fireEvent.press(screen.getByTestId('manual-next'));
      await flush();
      fireEvent.press(screen.getByTestId('manual-next'));
      await flush();

      fireEvent.press(screen.getByTestId('completion-return'));
      await flush();
      expect(onExit).toHaveBeenCalledTimes(1);
    });

    it('does not act on voice commands once completed', async () => {
      const { recognition, playback } = setup();
      await flush();
      fireEvent.press(screen.getByTestId('manual-next'));
      await flush();
      fireEvent.press(screen.getByTestId('manual-next'));
      await flush();
      fireEvent.press(screen.getByTestId('manual-next'));
      await flush();

      const before = playback.spoken.length;
      // Recognition is no longer listening — emit anyway and ensure nothing
      // happens at the screen level.
      act(() => recognition.emitResult({ transcript: 'next', isFinal: true }));
      await flush();
      expect(playback.spoken.length).toBe(before);
      expect(screen.getByText('All done')).toBeOnTheScreen();
    });
  });

  describe('failure modes', () => {
    it('falls back to listening when playback fails mid-run', async () => {
      const { playback, recognition } = setup();
      await flush();

      playback.failPlayback();
      await flush();

      openVoiceCard();
      expect(screen.getByTestId('playback-unavailable')).toBeOnTheScreen();
      expect(recognition.isListening()).toBe(true);
    });

    it('marks voice unavailable without restarting after a fatal recognition error', async () => {
      const { playback, recognition } = setup();
      await flush();
      playback.completePlayback();
      await flush();
      const startsBefore = recognition.startCount;

      act(() => {
        recognition.emitError('not-allowed');
        recognition.emitError('aborted');
      });
      await flush();

      openVoiceCard();
      expect(screen.getByTestId('voice-unavailable')).toBeOnTheScreen();
      expect(recognition.startCount).toBe(startsBefore);
    });

    it('restarts the listening cycle when recognition emits "no-speech"', async () => {
      const { playback, recognition } = setup();
      await flush();
      playback.completePlayback();
      await flush();
      const startsBefore = recognition.startCount;

      act(() => recognition.emitError('no-speech'));
      await flush();

      expect(screen.queryByTestId('voice-unavailable')).toBeNull();
      expect(recognition.startCount).toBe(startsBefore);

      await act(async () => {
        await new Promise<void>((resolve) => setTimeout(resolve, 550));
      });

      expect(recognition.startCount).toBeGreaterThan(startsBefore);
      expect(recognition.isListening()).toBe(true);
    });

    it('restarts promptly when the recognizer ends naturally', async () => {
      const { playback, recognition } = setup();
      await flush();
      playback.completePlayback();
      await flush();
      const startsBefore = recognition.startCount;

      act(() => recognition.emitError('aborted'));
      await flush();

      expect(recognition.startCount).toBeGreaterThan(startsBefore);
      expect(recognition.isListening()).toBe(true);
    });

    it('restarts the listening cycle when Android reports no finalized speech match', async () => {
      const { playback, recognition } = setup();
      await flush();
      playback.completePlayback();
      await flush();
      const startsBefore = recognition.startCount;

      act(() => recognition.emitError('no-match'));
      await flush();

      expect(screen.queryByTestId('voice-unavailable')).toBeNull();
      expect(recognition.startCount).toBe(startsBefore);

      await act(async () => {
        await new Promise<void>((resolve) => setTimeout(resolve, 550));
      });

      expect(recognition.startCount).toBeGreaterThan(startsBefore);
      expect(recognition.isListening()).toBe(true);
    });
  });

  describe('teardown', () => {
    it('disposes both adapters when the screen unmounts', async () => {
      const { unmount, playback, recognition } = setup();
      await flush();

      const playbackDispose = jest.spyOn(playback, 'dispose');
      const recognitionDispose = jest.spyOn(recognition, 'dispose');

      unmount();
      await flush();

      expect(playbackDispose).toHaveBeenCalled();
      expect(recognitionDispose).toHaveBeenCalled();
    });
  });

  describe('stray callbacks', () => {
    it('ignores recognition results that arrive while speaking', async () => {
      const { playback, recognition } = setup();
      await flush();
      // Force-emit a result while still in speaking state. Our orchestrator
      // should have cleared the listener so nothing happens; verify state stays.
      act(() => recognition.emitResult({ transcript: 'next', isFinal: true }));
      await flush();
      expect(playback.spoken).toEqual(['Item one']);
      expect(screen.getByLabelText('Item one')).toBeOnTheScreen();
    });
  });

  describe('foreground listening notification', () => {
    it('waits for the Android listening notification before opening the mic', async () => {
      let resolveNotification!: () => void;
      const notificationStarted = new Promise<void>((resolve) => {
        resolveNotification = resolve;
      });
      const { recognition } = setup({
        initialAvailability: { spokenPlaybackAvailable: false, listeningAccess: { kind: 'available' } },
        onVoiceRunStart: jest.fn(() => notificationStarted),
      });
      await flush();

      expect(recognition.startCount).toBe(0);

      await act(async () => {
        resolveNotification();
        await notificationStarted;
      });
      await flush();

      expect(recognition.startCount).toBe(1);
      expect(recognition.isListening()).toBe(true);
    });

    it('stops the Android listening notification if startup finishes after exit', async () => {
      let resolveNotification!: () => void;
      const notificationStarted = new Promise<void>((resolve) => {
        resolveNotification = resolve;
      });
      const onVoiceRunStop = jest.fn();
      const { unmount } = setup({
        initialAvailability: { spokenPlaybackAvailable: false, listeningAccess: { kind: 'available' } },
        onVoiceRunStart: jest.fn(() => notificationStarted),
        onVoiceRunStop,
      });
      await flush();

      unmount();
      await flush();
      expect(onVoiceRunStop).not.toHaveBeenCalled();

      await act(async () => {
        resolveNotification();
        await notificationStarted;
      });
      await flush();

      expect(onVoiceRunStop).toHaveBeenCalledTimes(1);
    });

    it('marks voice unavailable when the Android listening notification cannot start', async () => {
      const { playback, recognition } = setup({
        onVoiceRunStart: jest.fn(async () => {
          throw new Error('notification permission denied');
        }),
      });
      await flush();
      await flush();

      openVoiceCard();
      expect(screen.getByTestId('voice-unavailable')).toBeOnTheScreen();
      expect(recognition.startCount).toBe(0);
      expect(playback.spoken).toEqual(['Item one']);
    });
  });
});
