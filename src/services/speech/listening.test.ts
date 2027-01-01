import notifee, { AuthorizationStatus, type NotificationSettings } from '@notifee/react-native';
import { AppState, Platform } from 'react-native';

import { FakeSpeechRecognitionAdapter } from './fakes';
import { checkListening, requestListening, watchListeningAccess } from './listening';

const getSettings = jest.mocked(notifee.getNotificationSettings);
const requestNotifications = jest.mocked(notifee.requestPermission);
const originalPlatform = ['OS', 'Version'].map((name) => [name, Object.getOwnPropertyDescriptor(Platform, name)!] as const);
const originalListener = Object.getOwnPropertyDescriptor(AppState, 'addEventListener')!;

function android(version: number) {
  Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
  Object.defineProperty(Platform, 'Version', { configurable: true, value: version });
}

function notificationPermission(status: AuthorizationStatus) {
  getSettings.mockResolvedValue({ authorizationStatus: status } as NotificationSettings);
}

beforeEach(() => {
  jest.clearAllMocks();
  android(33);
  notificationPermission(AuthorizationStatus.AUTHORIZED);
});

afterEach(() => {
  for (const [name, descriptor] of originalPlatform) Object.defineProperty(Platform, name, descriptor);
  Object.defineProperty(AppState, 'addEventListener', originalListener);
});

it('turning Listening On asks for the microphone before notifications', async () => {
  const recognition = new FakeSpeechRecognitionAdapter();
  const requestMic = jest.spyOn(recognition, 'requestPermissionsIfNeeded');

  await expect(requestListening(recognition)).resolves.toMatchObject({ issue: null });

  expect(requestMic).toHaveBeenCalledTimes(1);
  expect(requestNotifications).toHaveBeenCalledTimes(1);
  expect(requestMic.mock.invocationCallOrder[0]).toBeLessThan(requestNotifications.mock.invocationCallOrder[0]);
});

it('denying microphone access in the Android dialog skips the notification prompt and permits another attempt', async () => {
  let blur: () => void = () => {};
  Object.defineProperty(AppState, 'addEventListener', {
    configurable: true,
    value: (name: string, listener: () => void) => {
      if (name === 'blur') blur = listener;
      return { remove() {} };
    },
  });
  const recognition = new FakeSpeechRecognitionAdapter();
  jest.spyOn(recognition, 'requestPermissionsIfNeeded').mockImplementation(async () => {
    blur();
    return 'denied';
  });

  await expect(requestListening(recognition)).resolves.toEqual({
    issue: 'microphone',
    offerAndroidSettings: false,
  });
  expect(requestNotifications).not.toHaveBeenCalled();
});

it('a refused microphone request with no dialog offers Android settings', async () => {
  const recognition = new FakeSpeechRecognitionAdapter();
  recognition.setPermissionResult('denied');

  await expect(requestListening(recognition)).resolves.toEqual({
    issue: 'microphone',
    offerAndroidSettings: true,
  });
});

it('when Android refuses notifications without a dialog, turning Listening On reports the refusal and offers Android settings', async () => {
  notificationPermission(AuthorizationStatus.DENIED);

  await expect(requestListening(new FakeSpeechRecognitionAdapter())).resolves.toEqual({
    issue: 'notifications',
    offerAndroidSettings: true,
  });
});

it('on Android below 13, checks whether notifications are allowed without opening a notification dialog', async () => {
  android(32);
  notificationPermission(AuthorizationStatus.DENIED);

  await expect(requestListening(new FakeSpeechRecognitionAdapter())).resolves.toMatchObject({ issue: 'notifications' });
  expect(requestNotifications).not.toHaveBeenCalled();
});

it('reports that the listening notification is blocked even when the app’s other notifications are allowed', async () => {
  const channel = { id: 'voice-checklist-listening', name: 'Voice checklist listening', blocked: true };
  jest.mocked(notifee.getChannel).mockResolvedValueOnce(channel as Awaited<ReturnType<typeof notifee.getChannel>>);

  await expect(checkListening(new FakeSpeechRecognitionAdapter())).resolves.toBe('listening-channel');
  expect(requestNotifications).not.toHaveBeenCalled();
});

it('detects that the app’s notifications were blocked when a run returns to the foreground', async () => {
  let change: (state: string) => void = () => {};
  const remove = jest.fn();
  Object.defineProperty(AppState, 'addEventListener', {
    configurable: true,
    value: (event: string, listener: (state: string) => void) => {
      if (event === 'change') change = listener;
      return { remove };
    },
  });
  const issue = jest.fn();
  const unsubscribe = watchListeningAccess(new FakeSpeechRecognitionAdapter(), issue);
  notificationPermission(AuthorizationStatus.DENIED);

  change('background');
  expect(getSettings).not.toHaveBeenCalled();
  change('active');
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(issue).toHaveBeenCalledWith('notifications');

  unsubscribe();
  expect(remove).toHaveBeenCalledTimes(1);
});
