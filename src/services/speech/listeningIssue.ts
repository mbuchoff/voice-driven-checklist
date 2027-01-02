export type ListeningNotificationIssue = 'notifications' | 'listening-channel';
export type ListeningPermissionIssue = 'microphone' | ListeningNotificationIssue;
export type ListeningIssue = ListeningPermissionIssue | 'recognizer' | 'browser-microphone';

export const LISTENING_ISSUE_TEXT: Record<ListeningIssue, string> = {
  microphone: 'Allow the microphone to use listening.',
  notifications: 'Allow notifications to use listening.',
  'listening-channel': 'Turn on the Voice checklist listening notification to use listening.',
  recognizer: 'Speech recognition isn’t available on this phone right now.',
  'browser-microphone': 'Voice Checklist couldn’t confirm microphone access in this browser. Listening is unavailable.',
};

export function canRestoreListeningPermission(issue: ListeningIssue | null): issue is ListeningPermissionIssue {
  return issue === 'microphone' || issue === 'notifications' || issue === 'listening-channel';
}
