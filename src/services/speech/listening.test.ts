import notifee, { AuthorizationStatus, type NotificationSettings } from '@notifee/react-native';
import { AppState, Platform, type AppStateStatus } from 'react-native';

import { FakeSpeechRecognitionAdapter } from './fakes';
import { checkListening, requestListening, watchListeningAccess } from './listening';

const getSettings = jest.mocked(notifee.getNotificationSettings);
const getChannel = jest.mocked(notifee.getChannel);
const requestNotifications = jest.mocked(notifee.requestPermission);
const blockedChannel = {
  id: 'voice-checklist-listening',
  name: 'Voice checklist listening',
  blocked: true,
};
const originalPlatform = ['OS', 'Version'].map((name) => [name, Object.getOwnPropertyDescriptor(Platform, name)!] as const);
const originalListener = Object.getOwnPropertyDescriptor(AppState, 'addEventListener')!;

function android(version: number) {
  Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
  Object.defineProperty(Platform, 'Version', { configurable: true, value: version });
}

function notificationPermission(status: AuthorizationStatus) {
  const settings = { authorizationStatus: status } as NotificationSettings;
  getSettings.mockResolvedValue(settings);
  return settings;
}

beforeEach(() => {
  jest.clearAllMocks();
  getChannel.mockReset().mockResolvedValue(null);
  requestNotifications.mockReset();
  android(33);
  notificationPermission(AuthorizationStatus.AUTHORIZED);
});

afterEach(() => {
  for (const [name, descriptor] of originalPlatform) Object.defineProperty(Platform, name, descriptor);
  Object.defineProperty(AppState, 'addEventListener', originalListener);
});

it('turning Listening On asks for the microphone before notifications', async () => {
  notificationPermission(AuthorizationStatus.DENIED);
  requestNotifications.mockImplementationOnce(async () => notificationPermission(AuthorizationStatus.AUTHORIZED));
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
  getChannel.mockResolvedValueOnce(blockedChannel);

  await expect(checkListening(new FakeSpeechRecognitionAdapter())).resolves.toBe('listening-channel');
  expect(requestNotifications).not.toHaveBeenCalled();
});

it.each([
  ['when Settings loses focus', true],
  ['when Settings retains focus', false],
] as const)('offers Android settings for a blocked channel %s', async (_description, losesFocus) => {
  android(36);
  const listeners = new Map<string, (state?: AppStateStatus) => void>();
  Object.defineProperty(AppState, 'addEventListener', {
    configurable: true,
    value: (event: string, listener: (state?: AppStateStatus) => void) => {
      listeners.set(event, listener);
      return { remove: () => { listeners.delete(event); } };
    },
  });
  getChannel.mockImplementationOnce(async () => {
    if (losesFocus) {
      listeners.get('blur')?.();
      listeners.get('change')?.('inactive');
    }
    return blockedChannel;
  });

  await expect(requestListening(new FakeSpeechRecognitionAdapter())).resolves.toEqual({
    issue: 'listening-channel',
    offerAndroidSettings: true,
  });
  expect(requestNotifications).not.toHaveBeenCalled();
});

it('accepts an unblocked listening channel without requesting granted notifications', async () => {
  getChannel.mockResolvedValueOnce({ ...blockedChannel, blocked: false });

  await expect(requestListening(new FakeSpeechRecognitionAdapter())).resolves.toEqual({
    issue: null,
    offerAndroidSettings: false,
  });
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
