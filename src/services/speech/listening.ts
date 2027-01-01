import { AppState, Linking, Platform } from 'react-native';

import type { SpeechRecognitionAdapter } from './adapters';
import {
  checkListeningNotification,
  openListeningNotificationSettings,
  requestListeningNotification,
  subscribeToListeningNotificationIssues,
} from './foregroundService';
import type { ListeningIssue, ListeningPermissionIssue } from './listeningIssue';

export type { ListeningIssue } from './listeningIssue';

function unavailableMicrophone() {
  return Platform.OS === 'web' ? 'browser-microphone' : 'recognizer';
}

/** Runs and Settings' status check only read permissions. */
export async function checkListening(recognition: SpeechRecognitionAdapter): Promise<ListeningIssue | null> {
  if (!await recognition.isAvailable()) return 'recognizer';
  const mic = await recognition.checkPermission();
  if (mic === 'unavailable') return unavailableMicrophone();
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
  | { issue: ListeningPermissionIssue; offerAndroidSettings: boolean }
  | { issue: Exclude<ListeningIssue, ListeningPermissionIssue> | null; offerAndroidSettings: false };

export async function requestListening(recognition: SpeechRecognitionAdapter): Promise<ListeningRecovery> {
  if (!await recognition.isAvailable()) return { issue: 'recognizer', offerAndroidSettings: false };
  const mic = await recognition.requestPermissionsIfNeeded();
  if (mic === 'unavailable') return { issue: unavailableMicrophone(), offerAndroidSettings: false };
  if (mic !== 'granted') {
    return { issue: 'microphone', offerAndroidSettings: Platform.OS === 'android' };
  }
  const issue = await requestListeningNotification();
  return issue ? { issue, offerAndroidSettings: true } : { issue: null, offerAndroidSettings: false };
}

export async function openListeningSettings(issue: ListeningPermissionIssue): Promise<void> {
  if (issue === 'microphone') await Linking.openSettings();
  else await openListeningNotificationSettings(issue);
}
