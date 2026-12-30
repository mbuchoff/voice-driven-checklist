type ForegroundEvent = {
  type: number;
  detail: { pressAction?: { id: string }; blocked?: boolean; channel?: { id: string; blocked: boolean } };
};

let mockForegroundObserver: ((event: ForegroundEvent) => void) | null = null;
let mockBackgroundObserver: ((event: ForegroundEvent) => Promise<void>) | null = null;
const mockUnsubscribe = jest.fn();
const mockNotifee = {
  cancelNotification: jest.fn(async () => undefined),
  createChannel: jest.fn(async () => 'voice-checklist-listening'),
  displayNotification: jest.fn(async () => 'voice-checklist-listening'),
  onBackgroundEvent: jest.fn((observer: (event: ForegroundEvent) => Promise<void>) => {
    mockBackgroundObserver = observer;
  }),
  onForegroundEvent: jest.fn((observer: (event: ForegroundEvent) => void) => {
    mockForegroundObserver = observer;
    return mockUnsubscribe;
  }),
  registerForegroundService: jest.fn(),
  getNotificationSettings: jest.fn(async () => ({ authorizationStatus: 1 })),
  getChannel: jest.fn<Promise<{ blocked: boolean } | null>, [string]>(async () => null),
  requestPermission: jest.fn(async () => ({ authorizationStatus: 1 })),
  stopForegroundService: jest.fn(async () => undefined),
};

jest.mock('react-native', () => ({
  Platform: { OS: 'android', Version: 33 },
}));

jest.mock('@notifee/react-native', () => ({
  __esModule: true,
  default: mockNotifee,
  AndroidForegroundServiceType: {
    FOREGROUND_SERVICE_TYPE_MICROPHONE: 128,
  },
  AuthorizationStatus: {
    DENIED: 0,
    AUTHORIZED: 1,
  },
  AndroidImportance: {
    HIGH: 4,
  },
  EventType: {
    ACTION_PRESS: 1,
    APP_BLOCKED: 4,
    CHANNEL_BLOCKED: 5,
  },
}));

function loadService() {
  jest.resetModules();
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('./foregroundService') as typeof import('./foregroundService');
}

beforeEach(() => {
  mockForegroundObserver = null;
  mockBackgroundObserver = null;
  mockNotifee.cancelNotification.mockClear();
  mockUnsubscribe.mockClear();
  mockNotifee.createChannel.mockClear();
  mockNotifee.displayNotification.mockClear();
  mockNotifee.onBackgroundEvent.mockClear();
  mockNotifee.onForegroundEvent.mockClear();
  mockNotifee.registerForegroundService.mockClear();
  mockNotifee.getNotificationSettings.mockClear();
  mockNotifee.getChannel.mockClear();
  mockNotifee.requestPermission.mockClear();
  mockNotifee.stopForegroundService.mockClear();
});

describe('foreground speech service', () => {
  it('registers the foreground service task once', async () => {
    const { registerListeningService } = await loadService();

    registerListeningService();
    registerListeningService();

    expect(mockNotifee.registerForegroundService).toHaveBeenCalledTimes(1);
    expect(mockNotifee.onBackgroundEvent).toHaveBeenCalledTimes(1);
    expect(mockNotifee.onForegroundEvent).toHaveBeenCalledTimes(1);
  });

  it('starts an ongoing microphone foreground-service notification', async () => {
    const { startListeningNotification } = await loadService();

    await startListeningNotification('Morning checklist');

    expect(mockNotifee.requestPermission).not.toHaveBeenCalled();
    expect(mockNotifee.createChannel).toHaveBeenCalledWith({
      id: 'voice-checklist-listening',
      name: 'Voice checklist listening',
      importance: 4,
    });
    expect(mockNotifee.displayNotification).toHaveBeenCalledWith({
      id: 'voice-checklist-listening',
      title: 'Listening - Morning checklist',
      body: 'Say next, repeat, or previous',
      android: expect.objectContaining({
        asForegroundService: true,
        channelId: 'voice-checklist-listening',
        foregroundServiceTypes: [128],
        ongoing: true,
      }),
    });
  });

  it('rejects when Android notification permission is denied', async () => {
    mockNotifee.getNotificationSettings.mockResolvedValueOnce({ authorizationStatus: 0 });
    const { startListeningNotification } = await loadService();

    await expect(startListeningNotification('Morning checklist')).rejects.toThrow(
      /listening notification is unavailable/i,
    );
    expect(mockNotifee.displayNotification).not.toHaveBeenCalled();
  });

  it('reports blocks of the Listening notification or all app notifications to the active run', async () => {
    const { registerListeningService, subscribeToListeningNotificationIssues } = await loadService();
    registerListeningService();
    const onIssue = jest.fn();
    const unsubscribe = subscribeToListeningNotificationIssues(onIssue);

    mockForegroundObserver?.({ type: 5, detail: { channel: { id: 'other', blocked: true } } });
    mockForegroundObserver?.({ type: 5, detail: { channel: { id: 'voice-checklist-listening', blocked: false } } });
    mockForegroundObserver?.({ type: 5, detail: { channel: { id: 'voice-checklist-listening', blocked: true } } });
    await mockBackgroundObserver?.({ type: 4, detail: { blocked: true } });
    unsubscribe();
    mockForegroundObserver?.({ type: 4, detail: { blocked: true } });

    expect(onIssue.mock.calls).toEqual([['listening-channel'], ['notifications']]);
  });

  it('keeps the registered task alive until the notification stops', async () => {
    const { registerListeningService, stopListeningNotification } = await loadService();
    registerListeningService();
    const runner = mockNotifee.registerForegroundService.mock.calls[0][0];

    let resolved = false;
    const pending = runner({}).then(() => {
      resolved = true;
    });
    await Promise.resolve();
    expect(resolved).toBe(false);

    await stopListeningNotification();
    await pending;

    expect(resolved).toBe(true);
    expect(mockNotifee.stopForegroundService).toHaveBeenCalledTimes(1);
  });

  it('cancels the listening notification when the foreground service stops', async () => {
    const { stopListeningNotification } = await loadService();

    await stopListeningNotification();

    expect(mockNotifee.cancelNotification).toHaveBeenCalledWith(
      'voice-checklist-listening',
    );
  });

  it('still cancels the listening notification when the service is already stopped', async () => {
    mockNotifee.stopForegroundService.mockRejectedValueOnce(
      new Error('service missing'),
    );
    const { stopListeningNotification } = await loadService();

    await stopListeningNotification();

    expect(mockNotifee.cancelNotification).toHaveBeenCalledWith(
      'voice-checklist-listening',
    );
  });

  it('routes the notification Stop action to the active run callback', async () => {
    const { registerListeningService, setListeningNotificationStopHandler } =
      await loadService();
    const onStop = jest.fn();

    registerListeningService();
    const clearHandler = setListeningNotificationStopHandler(onStop);
    mockForegroundObserver?.({ type: 1, detail: { pressAction: { id: 'stop' } } });
    clearHandler();
    mockForegroundObserver?.({ type: 1, detail: { pressAction: { id: 'stop' } } });

    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it('routes the notification Stop action from background events', async () => {
    const { registerListeningService, setListeningNotificationStopHandler } =
      await loadService();
    const onStop = jest.fn();

    registerListeningService();
    setListeningNotificationStopHandler(onStop);
    await mockBackgroundObserver?.({ type: 1, detail: { pressAction: { id: 'stop' } } });

    expect(onStop).toHaveBeenCalledTimes(1);
  });
});
