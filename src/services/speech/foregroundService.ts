import notifee, {
  AuthorizationStatus,
  AndroidForegroundServiceType,
  AndroidImportance,
  EventType,
} from '@notifee/react-native';
import { Platform } from 'react-native';

const LISTENING_NOTIFICATION_ID = 'voice-checklist-listening';
const LISTENING_CHANNEL_ID = 'voice-checklist-listening';
const STOP_ACTION_ID = 'stop';

type StopHandler = () => void | Promise<void>;
type NotificationActionEvent = {
  type: number;
  detail: { pressAction?: { id?: string } };
};

let registered = false;
let stopResolver: (() => void) | null = null;
let stopHandler: StopHandler | null = null;

export function registerListeningService(): void {
  if (registered || Platform.OS !== 'android') return;
  registered = true;

  notifee.registerForegroundService(
    () =>
      new Promise<void>((resolve) => {
        stopResolver = resolve;
      }),
  );

  notifee.onBackgroundEvent(handleNotificationAction);
  notifee.onForegroundEvent((event) => {
    void handleNotificationAction(event);
  });
}

export function setListeningNotificationStopHandler(handler: StopHandler): () => void {
  stopHandler = handler;
  return () => {
    stopHandler = null;
  };
}

export type ListeningNotificationIssue = 'notifications' | 'listening-channel';

export async function checkListeningNotification(): Promise<ListeningNotificationIssue | null> {
  if (Platform.OS !== 'android') return null;
  const settings = await notifee.getNotificationSettings();
  if (settings.authorizationStatus === AuthorizationStatus.DENIED) return 'notifications';
  const channel = await notifee.getChannel(LISTENING_CHANNEL_ID);
  return channel?.blocked ? 'listening-channel' : null;
}

export async function requestListeningNotification(): Promise<ListeningNotificationIssue | null> {
  if (Platform.OS === 'android' && Number(Platform.Version) >= 33) {
    await notifee.requestPermission();
  }
  return checkListeningNotification();
}

export function openListeningNotificationSettings(issue: ListeningNotificationIssue): Promise<void> {
  return notifee.openNotificationSettings(issue === 'listening-channel' ? LISTENING_CHANNEL_ID : undefined);
}

export async function startListeningNotification(routineTitle: string): Promise<void> {
  if (Platform.OS !== 'android') return;

  if (await checkListeningNotification()) {
    throw new Error('The listening notification is unavailable.');
  }

  await notifee.createChannel({
    id: LISTENING_CHANNEL_ID,
    name: 'Voice checklist listening',
    importance: AndroidImportance.HIGH,
  });

  await notifee.displayNotification({
    id: LISTENING_NOTIFICATION_ID,
    title: `Listening - ${routineTitle}`,
    body: 'Say next, repeat, or previous',
    android: {
      channelId: LISTENING_CHANNEL_ID,
      asForegroundService: true,
      foregroundServiceTypes: [
        AndroidForegroundServiceType.FOREGROUND_SERVICE_TYPE_MICROPHONE,
      ],
      ongoing: true,
      autoCancel: false,
      actions: [{ title: 'Stop', pressAction: { id: STOP_ACTION_ID } }],
    },
  });
}

export async function stopListeningNotification(): Promise<void> {
  const resolve = stopResolver;
  stopResolver = null;

  if (Platform.OS === 'android') {
    try {
      await notifee.stopForegroundService();
    } catch {
      // The service may already be gone when several stop paths converge.
    }

    try {
      await notifee.cancelNotification(LISTENING_NOTIFICATION_ID);
    } catch {
      // The notification may already be gone when several stop paths converge.
    }
  }

  resolve?.();
}

async function handleNotificationAction(event: NotificationActionEvent): Promise<void> {
  if (
    event.type !== EventType.ACTION_PRESS ||
    event.detail.pressAction?.id !== STOP_ACTION_ID
  ) {
    return;
  }

  if (stopHandler) {
    await stopHandler();
    return;
  }

  await stopListeningNotification();
}
