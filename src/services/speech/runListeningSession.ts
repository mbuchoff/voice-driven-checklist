import type { SpeechRecognitionAdapter } from './adapters';
import {
  ListeningNotificationUnavailable,
  setListeningNotificationStopHandler,
  startListeningNotification,
  stopListeningNotification,
} from './foregroundService';
import type { ListeningIssue } from './listeningIssue';

export type ListeningStartup =
  | { kind: 'ready' }
  | { kind: 'closed' }
  | { kind: 'unavailable'; issue: ListeningIssue };

let releaseOwner: (() => Promise<void>) | null = null;
let pending = Promise.resolve();

function serialize<T>(work: () => Promise<T>): Promise<T> {
  const result = pending.then(work);
  pending = result.then(() => undefined, () => undefined);
  return result;
}

/** Android has one listening notification and service across all runs. */
export function createRunListeningSession(recognition: SpeechRecognitionAdapter) {
  let closed = false;
  let startup: Promise<ListeningStartup> | undefined;
  let shutdown: Promise<void> | undefined;
  let removeStopHandler: (() => void) | undefined;

  async function release() {
    if (releaseOwner !== release) return;
    closed = true;
    releaseOwner = null;
    removeStopHandler?.();
    await Promise.allSettled([
      Promise.resolve().then(() => recognition.dispose()),
      stopListeningNotification(),
    ]);
  }

  return {
    start(title: string, onStop: () => Promise<void>): Promise<ListeningStartup> {
      if (closed) return Promise.resolve({ kind: 'closed' });
      return startup ??= serialize(async () => {
        if (closed) return { kind: 'closed' };
        await releaseOwner?.();
        if (closed) return { kind: 'closed' };
        releaseOwner = release;
        removeStopHandler = setListeningNotificationStopHandler(onStop);
        try {
          await startListeningNotification(title);
          return closed ? { kind: 'closed' } : { kind: 'ready' };
        } catch (error) {
          const issue = error instanceof ListeningNotificationUnavailable ? error.issue : 'recognizer';
          return closed ? { kind: 'closed' } : { kind: 'unavailable', issue };
        }
      });
    },
    stop(): Promise<void> {
      closed = true;
      return shutdown ??= startup ? serialize(release) : Promise.resolve();
    },
  };
}
