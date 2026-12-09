import notifee from '@notifee/react-native';
import { fireEvent, screen } from '@testing-library/react-native';

import RunRoute from '@/app/run/[id]';
import { runMigrations } from '@/src/db/migrations';
import { createRoutine } from '@/src/features/routines/repository';
import { MemoryDevicePreferenceStore } from '@/src/features/settings/preferences';
import { createSpeechAdapters } from '@/src/services/speech/createSpeechAdapters';
import { FakeSpeechPlaybackAdapter, FakeSpeechRecognitionAdapter } from '@/src/services/speech/fakes';
import { createTestDatabase } from '@/src/test/createTestDatabase';
import { renderWithDatabase } from '@/src/test/renderWithDatabase';

let mockRoutineId: string;
jest.mock('expo-audio', () => ({ createAudioPlayer: jest.fn() }));
jest.mock('expo-router', () => ({
  useFocusEffect: jest.fn(),
  useLocalSearchParams: () => ({ id: mockRoutineId }),
  useRouter: () => ({ replace: jest.fn() }),
}));
jest.mock('@/src/services/speech/createSpeechAdapters', () => ({
  createSpeechAdapters: jest.fn(),
}));

async function openRun({ playbackAvailable, listening = false }: { playbackAvailable: boolean; listening?: boolean }) {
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
  if (listening) recognition.setPermissionResult('denied');
  const checkRecognizer = jest.spyOn(recognition, 'isAvailable');
  const requestPermission = jest.spyOn(recognition, 'requestPermissionsIfNeeded');
  jest.mocked(createSpeechAdapters).mockReturnValue({ playback, recognition });

  const { unmount } = await renderWithDatabase(<RunRoute />, { database, preferences });
  return { checkRecognizer, requestPermission, playback, recognition, unmount };
}

describe('starting a run', () => {
  beforeEach(() => jest.clearAllMocks());

  it('with Listening Off, reads the first step without checking or requesting microphone permission or opening the microphone', async () => {
    const { checkRecognizer, requestPermission, playback, recognition, unmount } = await openRun({ playbackAvailable: true });

    expect(playback.spoken).toEqual(['Put the kettle on']);
    expect(screen.queryByTestId('run-mic')).toBeNull();
    expect(screen.queryByTestId('voice-card')).toBeNull();
    unmount();
    expect(checkRecognizer).not.toHaveBeenCalled();
    expect(requestPermission).not.toHaveBeenCalled();
    expect(recognition.startCount).toBe(0);
    expect(notifee.displayNotification).not.toHaveBeenCalled();
  });

  it('with Listening Off, Next advances and the run shows no warning about reading aloud', async () => {
    await openRun({ playbackAvailable: false });

    expect(screen.queryByTestId('playback-unavailable')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByLabelText('Open the curtains')).toBeOnTheScreen();
  });

  it('starting a run with Listening On and microphone permission revoked shows recovery guidance without opening a permission dialog', async () => {
    const { requestPermission, recognition } = await openRun({ listening: true, playbackAvailable: false });

    fireEvent.press(screen.getByTestId('run-mic'));
    expect(screen.getByTestId('voice-unavailable')).toHaveTextContent(/allow the microphone.*Settings → Listening/i);
    expect(requestPermission).not.toHaveBeenCalled();
    expect(recognition.startCount).toBe(0);
  });
});
