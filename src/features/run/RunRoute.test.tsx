import notifee, { AuthorizationStatus } from '@notifee/react-native';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo, Platform } from 'react-native';

import RunRoute from '@/app/run/[id]';
import { confirmAction } from '@/src/components/confirm';
import { runMigrations } from '@/src/db/migrations';
import { createRoutine } from '@/src/features/routines/repository';
import { MemoryDevicePreferenceStore } from '@/src/features/settings/preferences';
import { createSpeechAdapters } from '@/src/services/speech/createSpeechAdapters';
import { FakeSpeechPlaybackAdapter, FakeSpeechRecognitionAdapter } from '@/src/services/speech/fakes';
import { createRunListeningSession } from '@/src/services/speech/runListeningSession';
import { createTestDatabase } from '@/src/test/createTestDatabase';
import { renderWithDatabase } from '@/src/test/renderWithDatabase';

let mockRoutineId: string;
const mockReplace = jest.fn();
jest.mock('expo-audio', () => ({ createAudioPlayer: jest.fn() }));
jest.mock('expo-router', () => ({
  useFocusEffect: jest.fn(),
  useLocalSearchParams: () => ({ id: mockRoutineId }),
  useRouter: () => ({ replace: mockReplace }),
}));
jest.mock('@/src/services/speech/createSpeechAdapters', () => ({
  createSpeechAdapters: jest.fn(),
}));
jest.mock('@/src/components/confirm', () => ({
  ...jest.requireActual('@/src/components/confirm'),
  confirmAction: jest.fn(async () => true),
}));

async function openRun({ playbackAvailable, listening = false, micGranted = true }: {
  playbackAvailable: boolean; listening?: boolean; micGranted?: boolean;
}) {
  const database = createTestDatabase();
  await runMigrations(database);
  const routine = await createRoutine(database, {
    title: 'Morning',
    steps: [{ text: 'Put the kettle on' }, { text: 'Open the curtains' }],
  });
  mockRoutineId = routine.id;
  const preferences = new MemoryDevicePreferenceStore();
  await preferences.saveListening(listening);
  await preferences.saveSound('quiet');
  const playback = new FakeSpeechPlaybackAdapter();
  playback.setAvailable(playbackAvailable);
  const recognition = new FakeSpeechRecognitionAdapter();
  if (!micGranted) recognition.setPermissionResult('denied');
  const checkRecognizer = jest.spyOn(recognition, 'isAvailable');
  const checkPermission = jest.spyOn(recognition, 'checkPermission');
  const requestPermission = jest.spyOn(recognition, 'requestPermissionsIfNeeded');
  const stopListening = jest.spyOn(recognition, 'stopListening');
  jest.mocked(createSpeechAdapters).mockReturnValue({ playback, recognition });

  const { unmount } = await renderWithDatabase(<RunRoute />, { database, preferences });
  return { checkRecognizer, checkPermission, requestPermission, stopListening, playback, recognition, unmount };
}

describe('starting a run', () => {
  const originalOS = Object.getOwnPropertyDescriptor(Platform, 'OS')!;
  beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
    jest.mocked(AccessibilityInfo.isScreenReaderEnabled).mockResolvedValue(false);
    jest.mocked(notifee.getNotificationSettings).mockResolvedValue({ authorizationStatus: AuthorizationStatus.AUTHORIZED } as Awaited<ReturnType<typeof notifee.getNotificationSettings>>);
  });
  afterEach(() => Object.defineProperty(Platform, 'OS', originalOS));

  async function finishAndExit() {
    fireEvent.press(screen.getByTestId('manual-next'));
    fireEvent.press(screen.getByTestId('manual-next'));
    const done = await screen.findByTestId('completion-return');
    await act(async () => fireEvent.press(done));
    expect(mockReplace).toHaveBeenCalledWith('/');
  }

  it('with Listening Off, Android reads the step aloud and lets you finish and return to the library without checking permissions or opening the microphone', async () => {
    const { checkRecognizer, checkPermission, requestPermission, stopListening, playback, recognition, unmount } = await openRun({ playbackAvailable: true });

    expect(playback.spoken).toEqual(['Put the kettle on']);
    expect(screen.queryByTestId('run-mic')).toBeNull();
    expect(screen.queryByTestId('voice-card')).toBeNull();
    await act(async () => playback.completePlayback());
    await finishAndExit();
    unmount();
    expect(checkRecognizer).not.toHaveBeenCalled();
    expect(checkPermission).not.toHaveBeenCalled();
    expect(requestPermission).not.toHaveBeenCalled();
    expect(stopListening).not.toHaveBeenCalled();
    expect(recognition.startCount).toBe(0);
    expect(notifee.getNotificationSettings).not.toHaveBeenCalled();
    expect(notifee.createChannel).not.toHaveBeenCalled();
    expect(notifee.displayNotification).not.toHaveBeenCalled();
    expect(notifee.stopForegroundService).not.toHaveBeenCalled();
  });

  it('with Listening On and existing grants, Android listens after reading and removes the notification on exit', async () => {
    const { checkPermission, requestPermission, stopListening, playback, recognition, unmount } = await openRun({ listening: true, playbackAvailable: true });
    await waitFor(() => expect(playback.spoken).toEqual(['Put the kettle on']));
    expect(checkPermission).toHaveBeenCalled();
    expect(notifee.displayNotification).toHaveBeenCalledWith(expect.objectContaining({
      id: 'voice-checklist-listening', android: expect.objectContaining({ asForegroundService: true }),
    }));
    expect(recognition.startCount).toBe(0);
    await act(async () => playback.completePlayback());
    expect(recognition.isListening()).toBe(true);

    await finishAndExit();
    unmount();
    expect(requestPermission).not.toHaveBeenCalled();
    expect(notifee.requestPermission).not.toHaveBeenCalled();
    expect(stopListening).toHaveBeenCalled();
    expect(recognition.isListening()).toBe(false);
    expect(notifee.stopForegroundService).toHaveBeenCalled();
    expect(notifee.cancelNotification).toHaveBeenCalledWith('voice-checklist-listening');
  });

  it('with Listening Off, Next advances and the run shows no warning about reading aloud', async () => {
    await openRun({ playbackAvailable: false });

    expect(screen.queryByTestId('playback-unavailable')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByLabelText('Open the curtains')).toBeOnTheScreen();
  });

  it('starting a run with Listening On and microphone permission revoked shows recovery guidance without opening a permission dialog', async () => {
    const { requestPermission, recognition } = await openRun({ listening: true, playbackAvailable: false, micGranted: false });

    fireEvent.press(screen.getByTestId('run-mic'));
    expect(screen.getByTestId('voice-unavailable')).toHaveTextContent(/allow the microphone.*Settings → Listening/i);
    expect(requestPermission).not.toHaveBeenCalled();
    expect(recognition.startCount).toBe(0);
  });

  it('Stop during notification startup removes the Listening notification before returning to the library', async () => {
    jest.mocked(AccessibilityInfo.isScreenReaderEnabled).mockResolvedValue(true);
    let finishPosting!: (id: string) => void;
    const posted = new Promise<string>((resolve) => { finishPosting = resolve; });
    jest.mocked(notifee.displayNotification).mockReturnValueOnce(posted);
    try {
      const { recognition, unmount } = await openRun({ listening: true, playbackAvailable: true });
      await waitFor(() => expect(notifee.displayNotification).toHaveBeenCalled());
      await act(async () => fireEvent.press(screen.getByRole('button', { name: 'Stop run' })));
      expect(confirmAction).toHaveBeenCalled();
      expect(mockReplace).not.toHaveBeenCalled();
      expect(notifee.cancelNotification).not.toHaveBeenCalled();

      await act(async () => finishPosting('voice-checklist-listening'));
      await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/'));
      expect(notifee.cancelNotification).toHaveBeenCalledTimes(1);
      expect(jest.mocked(notifee.cancelNotification).mock.invocationCallOrder[0]).toBeLessThan(mockReplace.mock.invocationCallOrder[0]);
      expect(recognition.startCount).toBe(0);
      unmount();
    } finally {
      finishPosting('voice-checklist-listening');
    }
  });

  it('finishing the run during notification startup removes the notification after it arrives', async () => {
    let finishPosting!: (id: string) => void;
    const posted = new Promise<string>((resolve) => { finishPosting = resolve; });
    jest.mocked(notifee.displayNotification).mockReturnValueOnce(posted);
    let unmount: (() => void) | undefined;
    try {
      const run = await openRun({ listening: true, playbackAvailable: false });
      unmount = run.unmount;
      await waitFor(() => expect(notifee.displayNotification).toHaveBeenCalledTimes(1));
      fireEvent.press(screen.getByTestId('manual-next'));
      fireEvent.press(screen.getByTestId('manual-next'));
      expect(await screen.findByTestId('completion-screen')).toBeOnTheScreen();
      expect(notifee.cancelNotification).not.toHaveBeenCalled();
      await act(async () => finishPosting('voice-checklist-listening'));
      await waitFor(() => expect(notifee.cancelNotification).toHaveBeenCalledTimes(1));
      expect(run.recognition.startCount).toBe(0);
    } finally {
      finishPosting('voice-checklist-listening');
      unmount?.();
    }
  });

  it('stopping an earlier run after the next one starts leaves the new Listening notification in place', async () => {
    const first = createRunListeningSession(new FakeSpeechRecognitionAdapter());
    const next = createRunListeningSession(new FakeSpeechRecognitionAdapter());
    const onStop = jest.fn();
    try {
      await expect(first.start('Earlier routine', onStop)).resolves.toEqual({ kind: 'ready' });
      await expect(next.start('Next routine', onStop)).resolves.toEqual({ kind: 'ready' });
      expect(notifee.cancelNotification).toHaveBeenCalledTimes(1);
      await first.stop();
      await first.stop();
      expect(notifee.cancelNotification).toHaveBeenCalledTimes(1);
      expect(notifee.displayNotification).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Listening - Next routine' }));
    } finally {
      await Promise.all([first.stop(), next.stop()]);
    }
  });
});
