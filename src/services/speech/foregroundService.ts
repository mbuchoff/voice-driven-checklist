import notifee, {
  AuthorizationStatus,
  AndroidForegroundServiceType,
  AndroidImportance,
  EventType,
  type Event,
} from '@notifee/react-native';
import { Platform } from 'react-native';

import type { ListeningNotificationIssue } from './listeningIssue';

const LISTENING_NOTIFICATION_ID = 'voice-checklist-listening';
const LISTENING_CHANNEL_ID = 'voice-checklist-listening';
const STOP_ACTION_ID = 'stop';

type StopHandler = () => void | Promise<void>;
let registered = false;
let stopResolver: (() => void) | null = null;
let stopHandler: StopHandler | null = null;
let stoppingNotification: Promise<void> | undefined;
let pendingNotificationWork = Promise.resolve();

/** The microphone service and its notification ID are shared by all runs. */
export function serializeListeningNotification<T>(work: () => Promise<T>): Promise<T> {
  const result = pendingNotificationWork.then(work);
  pendingNotificationWork = result.then(() => undefined, () => undefined);
  return result;
}
const issueListeners = new Set<(issue: ListeningNotificationIssue) => void>();

export function registerListeningService(): void {
  if (registered || Platform.OS !== 'android') return;
  registered = true;

  notifee.registerForegroundService(
    () =>
      new Promise<void>((resolve) => {
        stopResolver = resolve;
      }),
  );

  notifee.onBackgroundEvent(handleNotificationEvent);
  notifee.onForegroundEvent((event) => {
    void handleNotificationEvent(event);
  });
}

export function setListeningNotificationStopHandler(handler: StopHandler): () => void {
  stopHandler = handler;
  return () => {
    if (stopHandler === handler) stopHandler = null;
  };
}

export class ListeningNotificationUnavailable extends Error {
  constructor(readonly issue: ListeningNotificationIssue) {
    super('The listening notification is unavailable.');
  }
}

export function subscribeToListeningNotificationIssues(listener: (issue: ListeningNotificationIssue) => void): () => void {
  issueListeners.add(listener);
  return () => { issueListeners.delete(listener); };
}

export async function checkListeningNotification(): Promise<ListeningNotificationIssue | null> {
  if (Platform.OS !== 'android') return null;
  const settings = await notifee.getNotificationSettings();
  if (settings.authorizationStatus === AuthorizationStatus.DENIED) return 'notifications';
  const channel = await notifee.getChannel(LISTENING_CHANNEL_ID);
  return channel?.blocked ? 'listening-channel' : null;
}

export async function requestListeningNotification(): Promise<ListeningNotificationIssue | null> {
  const issue = await checkListeningNotification();
  if (issue === 'notifications' && Number(Platform.Version) >= 33) {
    await notifee.requestPermission();
    return checkListeningNotification();
  }
  return issue;
}

export function openListeningNotificationSettings(issue: ListeningNotificationIssue): Promise<void> {
  return notifee.openNotificationSettings(issue === 'listening-channel' ? LISTENING_CHANNEL_ID : undefined);
}

export async function startListeningNotification(routineTitle: string): Promise<void> {
  if (Platform.OS !== 'android') return;

  const issue = await checkListeningNotification();
  if (issue) throw new ListeningNotificationUnavailable(issue);

  await notifee.createChannel({
    id: LISTENING_CHANNEL_ID,
    name: 'Voice checklist listening',
    importance: AndroidImportance.HIGH,
  });

  try {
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
  } catch (error) {
    const issue = await checkListeningNotification();
    if (issue) throw new ListeningNotificationUnavailable(issue);
    throw error;
  }
  const postedIssue = await checkListeningNotification();
  if (postedIssue) throw new ListeningNotificationUnavailable(postedIssue);
}

export function stopListeningNotification(): Promise<void> {
  return stoppingNotification ??= stopNotification().finally(() => { stoppingNotification = undefined; });
}

async function stopNotification(): Promise<void> {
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

async function handleNotificationEvent(event: Event): Promise<void> {
  const { type, detail } = event;
  if (type === EventType.CHANNEL_BLOCKED && detail.channel?.id === LISTENING_CHANNEL_ID && detail.channel.blocked) {
    issueListeners.forEach((listener) => listener('listening-channel'));
  } else if (type === EventType.APP_BLOCKED && detail.blocked) {
    issueListeners.forEach((listener) => listener('notifications'));
  }
  if (
    type !== EventType.ACTION_PRESS ||
    detail.pressAction?.id !== STOP_ACTION_ID
  ) {
    return;
  }

  if (stopHandler) {
    await stopHandler();
    return;
  }

  // A late event can see no handler while the previous owner is still stopping.
  // Otherwise, recheck ownership in the queue before cleaning up a cold-start orphan.
  await (stoppingNotification ?? serializeListeningNotification(async () => {
    if (!stopHandler) await stopListeningNotification();
  }));
}
