import type { PreparedTick } from '@/src/services/audio/cues';
import { elapsedRealtimeMs } from '@/src/services/clock/elapsedRealtime';

import { RUNNING_OUT_SECONDS } from './countdownTiming';

const PREPARE_MS = 40;
const SECOND_MS = 1000;
// Leave time for the 300 ms clip and audio startup before the next prepare or expiry.
const MAX_TICK_DELAY_MS = 600;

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
    const seconds = Math.min(RUNNING_OUT_SECONDS, Math.ceil((deadline - now) / SECOND_MS) - 1);
    if (seconds < 1) return;
    const at = deadline - seconds * SECOND_MS;
    timer = setTimeout(() => prepareAt(at), Math.max(0, at - now - PREPARE_MS));
  }

  function prepareAt(at: number) {
    if (!canPlay()) return;
    if (elapsedRealtimeMs() > at + MAX_TICK_DELAY_MS) {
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
    if (canPlay() && delay >= -MAX_TICK_DELAY_MS) tick?.play();
    else tick?.cancel();
    tick = null;
    scheduleNext();
  }

  scheduleNext();
  return () => {
    clearTimeout(timer);
    tick?.cancel();
    tick = null;
  };
}
