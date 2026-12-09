import type { PreparedTick } from '@/src/services/audio/cues';
import { elapsedRealtimeMs } from '@/src/services/clock/elapsedRealtime';

import { RUNNING_OUT_SECONDS } from './sideways/runningOut';

const PREPARE_MS = 40;
// A delayed callback may belong to a different second, for example after
// Android wakes. Skip it rather than play a tick out of time.
const MAX_LATE_MS = 100;

export function scheduleCountdownTicks({
  deadline,
  prepare,
  canPlay,
}: {
  deadline: number;
  prepare: () => PreparedTick | null;
  canPlay: () => boolean;
}): () => void {
  let timer: ReturnType<typeof setTimeout>;
  let tick: PreparedTick | null = null;

  function scheduleNext() {
    if (!canPlay()) return;
    const now = elapsedRealtimeMs();
    // Strictly after now: arriving on a short step or resuming on a whole
    // second does not play the tick for the time the screen already shows.
    const seconds = Math.min(RUNNING_OUT_SECONDS, Math.ceil((deadline - now) / 1000) - 1);
    if (seconds < 1) return;
    const at = deadline - seconds * 1000;
    timer = setTimeout(() => prepareAt(at), Math.max(0, at - now - PREPARE_MS));
  }

  function prepareAt(at: number) {
    if (!canPlay()) return;
    if (elapsedRealtimeMs() > at + MAX_LATE_MS) {
      scheduleNext();
      return;
    }
    tick = prepare();
    playAt(at);
  }

  function playAt(at: number) {
    const delay = at - elapsedRealtimeMs();
    if (delay > 0) {
      timer = setTimeout(() => playAt(at), delay);
      return;
    }
    if (canPlay() && delay >= -MAX_LATE_MS) tick?.play();
    else tick?.cancel();
    tick = null;
    scheduleNext();
  }

  scheduleNext();
  return () => {
    clearTimeout(timer);
    tick?.cancel();
  };
}
