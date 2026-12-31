import { AppState, Linking, Platform } from 'react-native';

import type { SpeechRecognitionAdapter } from './adapters';
import {
  checkListeningNotification,
  openListeningNotificationSettings,
  requestListeningNotification,
  subscribeToListeningNotificationIssues,
  type ListeningNotificationIssue,
} from './foregroundService';

export type ListeningIssue = 'microphone' | 'recognizer' | ListeningNotificationIssue;

export const LISTENING_ISSUE_TEXT: Record<ListeningIssue, string> = {
  microphone: 'Allow the microphone to use listening.',
  notifications: 'Allow notifications to use listening.',
  'listening-channel': 'Turn on the Voice checklist listening notification to use listening.',
  recognizer: 'Speech recognition isn’t available on this phone right now.',
};

/** Runs and Settings' status check only read permissions. */
export async function checkListening(recognition: SpeechRecognitionAdapter): Promise<ListeningIssue | null> {
  if (!await recognition.isAvailable()) return 'recognizer';
  const mic = await recognition.checkPermission();
  if (mic === 'unavailable') return 'recognizer';
  if (mic !== 'granted') return 'microphone';
  return checkListeningNotification();
}

export function watchListeningAccess(recognition: SpeechRecognitionAdapter, onIssue: (issue: ListeningIssue) => void): () => void {
  let active = true;
  const recheck = () => {
    void checkListening(recognition).then((issue) => {
      if (active && issue) onIssue(issue);
    }).catch(() => {
      if (active) onIssue('recognizer');
    });
  };
  const notification = subscribeToListeningNotificationIssues(onIssue);
  const appState = AppState.addEventListener('change', (state) => {
    if (state === 'active') recheck();
  });
  return () => {
    active = false;
    notification();
    appState.remove();
  };
}

export type ListeningRecovery =
  | { issue: Exclude<ListeningIssue, 'recognizer'>; offerAndroidSettings: boolean }
  | { issue: 'recognizer' | null; offerAndroidSettings: false };

export async function requestListening(recognition: SpeechRecognitionAdapter): Promise<ListeningRecovery> {
  if (!await recognition.isAvailable()) return { issue: 'recognizer', offerAndroidSettings: false };
  const mic = await observePermissionRequest(() => recognition.requestPermissionsIfNeeded());
  if (mic.result === 'unavailable') return { issue: 'recognizer', offerAndroidSettings: false };
  if (mic.result !== 'granted') {
    return { issue: 'microphone', offerAndroidSettings: Platform.OS === 'android' && !mic.showedDialog };
  }
  const notifications = await observePermissionRequest(requestListeningNotification);
  if (notifications.result === null) return { issue: null, offerAndroidSettings: false };
  return { issue: notifications.result, offerAndroidSettings: !notifications.showedDialog };
}

export async function openListeningSettings(issue: Exclude<ListeningIssue, 'recognizer'>): Promise<void> {
  if (issue === 'microphone') await Linking.openSettings();
  else await openListeningNotificationSettings(issue);
}

// Android reports focus loss for a permission dialog even when the activity
// stays active. A denied response alone also occurs when Android skips the
// dialog, and the recognizer's canAskAgain can be stale after Back or a reset.
async function observePermissionRequest<T>(request: () => Promise<T>): Promise<{ result: T; showedDialog: boolean }> {
  if (Platform.OS !== 'android') return { result: await request(), showedDialog: false };
  let showedDialog = false;
  const blur = AppState.addEventListener('blur', () => { showedDialog = true; });
  const state = AppState.addEventListener('change', (next) => {
    if (next !== 'active') showedDialog = true;
  });
  try {
    const result = await request();
    return { result, showedDialog };
  } finally {
    blur.remove();
    state.remove();
  }
}
