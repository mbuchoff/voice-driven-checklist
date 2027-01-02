import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import type { PreparedTick } from '@/src/services/audio/cues';
import { elapsedRealtimeMs } from '@/src/services/clock/elapsedRealtime';
import {
  acquireCountdownWakeLock,
  releaseCountdownWakeLock,
} from '@/src/services/power/countdownWakeLock';

import { scheduleCountdownTicks } from './countdownTicks';

const TICK_MS = 250;
/** The wake lock outlasts the countdown a little, as a safety net. */
const WAKE_LOCK_MARGIN_MS = 60_000;

type TimeListener = (remainingMs: number, returning?: true) => void;

type Options = {
  /** The current step's timer, or null for an untimed step. */
  timerSeconds: number | null;
  /** Changes each time the run arrives at a step (not on a repeat). */
  arrival: number;
  /** False once the run is over. */
  active: boolean;
  /**
   * True for a voice run, whose listening service keeps the app working with
   * the screen off; the countdown then holds a wake lock and moves on in the
   * background. Otherwise it waits until the app is back in front.
   */
  keepsRunningInBackground: boolean;
  /** The countdown holds its time left, however long, until resumed. */
  paused?: boolean;
  /** Publish a React snapshot for readers such as TalkBack. */
  publishTimeLeft?: boolean;
  /** Called once when the countdown for `arrival` reaches zero. */
  onExpire: (arrival: number, whileAway?: true) => void;
  prepareTick?: () => PreparedTick | null;
  isArrivalCurrent?: (arrival: number) => boolean;
};

export type StepCountdown = {
  /** Whole seconds left, rounded up: what the time shows. */
  remainingSeconds: number;
  totalSeconds: number;
  arrival: number;
  /** Milliseconds left right now (between checks), for rules decided at a press. */
  remainingNow: () => number;
  /** Clock samples for the animated timer, independent of React renders. */
  subscribe: (listener: TimeListener) => () => void;
};

/**
 * A step's countdown: it starts the moment the run arrives at a timed step,
 * keeps running through a repeat, holds while paused, and reports zero
 * exactly once. Time is measured on a clock that keeps counting while the
 * phone sleeps, so it stays right when timers run late or the time of day
 * changes. Null for an untimed step or once the run is over.
 */
export function useStepCountdown({
  timerSeconds,
  arrival,
  active,
  keepsRunningInBackground,
  paused = false,
  publishTimeLeft = true,
  onExpire,
  prepareTick,
  isArrivalCurrent,
}: Options): StepCountdown | null {
  // A change to the spoken second marks its label for a render.
  const [, setPublishedSecond] = useState<{ arrival: number; seconds: number } | null>(null);
  const listeners = useRef(new Set<TimeListener>());
  const subscribe = useCallback((listener: TimeListener) => {
    listeners.current.add(listener);
    return () => { listeners.current.delete(listener); };
  }, []);
  const publishRef = useRef(publishTimeLeft);
  publishRef.current = publishTimeLeft;
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;
  const backgroundRef = useRef(keepsRunningInBackground);
  backgroundRef.current = keepsRunningInBackground;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const inFrontRef = useRef(AppState.currentState == null || AppState.currentState === 'active');
  // The current countdown's check, run again when the app comes back to front.
  const tickRef = useRef<((returning?: true) => void) | null>(null);
  const armSoundsRef = useRef<(() => void) | null>(null);
  // When the countdown reaches zero (elapsed-clock ms), and the time left it
  // holds while paused.
  const deadlineRef = useRef(0);
  const heldRef = useRef<number | null>(null);
  // The step's time while the run is on it.
  const seconds = active && timerSeconds ? timerSeconds : null;
  // The arrival the deadline belongs to; the one rendered, and its time (for
  // remainingNow). The rendered one is set during render, since remainingNow
  // is read during that same render (what Previous shows on arrival).
  const countingRef = useRef<number | null>(null);
  const shownRef = useRef({ arrival, seconds });
  shownRef.current = { arrival, seconds };

  useEffect(() => {
    const update = (inFront: boolean) => {
      const returned = inFront && !inFrontRef.current;
      if (inFront === inFrontRef.current) return;
      inFrontRef.current = inFront;
      if (returned) tickRef.current?.(true);
      // Voice runs keep their existing schedule through a screen lock.
      if (!backgroundRef.current) armSoundsRef.current?.();
    };
    const subscription = AppState.addEventListener('change', (state) => update(state === 'active'));
    update(AppState.currentState == null || AppState.currentState === 'active');
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!seconds) return;
    countingRef.current = arrival;
    deadlineRef.current = elapsedRealtimeMs() + seconds * 1000;
    // A run that's paused when it arrives (a restarted timer) holds its full time.
    heldRef.current = pausedRef.current ? seconds * 1000 : null;
    let fired = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = (returning?: true) => {
      clearTimeout(timer);
      if (fired || shownRef.current.arrival !== arrival || shownRef.current.seconds !== seconds) return;
      const held = heldRef.current;
      const remaining = held ?? deadlineRef.current - elapsedRealtimeMs();
      const ms = Math.max(0, remaining);
      if (publishRef.current) {
        const secondsLeft = Math.ceil(ms / 1000);
        setPublishedSecond((current) => (
          current?.arrival === arrival && current.seconds === secondsLeft ? current : { arrival, seconds: secondsLeft }
        ));
      }
      for (const listener of listeners.current) listener(ms, returning);
      if (held != null) return;
      if (remaining > 0) {
        timer = setTimeout(tick, Math.min(TICK_MS, Math.ceil(remaining)));
        return;
      }
      // Without the listening service, a countdown that ran out while the
      // app was in the background moves the run on once it's back in front.
      if (!backgroundRef.current && !inFrontRef.current) return;
      fired = true;
      if (returning || !inFrontRef.current) onExpireRef.current(arrival, true);
      else onExpireRef.current(arrival);
    };
    tickRef.current = tick;
    timer = setTimeout(tick, TICK_MS);
    return () => {
      clearTimeout(timer);
      if (tickRef.current === tick) tickRef.current = null;
    };
  }, [arrival, seconds]);

  // Pausing holds the time left; resuming counts on from it.
  useEffect(() => {
    if (!seconds) return;
    if (paused && heldRef.current == null) {
      heldRef.current = Math.max(0, deadlineRef.current - elapsedRealtimeMs());
    } else if (!paused && heldRef.current != null) {
      deadlineRef.current = elapsedRealtimeMs() + heldRef.current;
      heldRef.current = null;
    }
    tickRef.current?.();
  }, [paused, seconds]);

  useEffect(() => {
    if (!seconds || !prepareTick || paused) return;
    let cancel = () => {};
    const canPlay = () => shownRef.current.arrival === arrival && isArrivalCurrent?.(arrival) !== false
      && !pausedRef.current && (backgroundRef.current || inFrontRef.current);
    const arm = () => {
      cancel();
      cancel = scheduleCountdownTicks({
        deadline: deadlineRef.current,
        prepare: prepareTick,
        canPlay,
      });
    };
    armSoundsRef.current = arm;
    arm();
    return () => {
      cancel();
      if (armSoundsRef.current === arm) armSoundsRef.current = null;
    };
  }, [arrival, isArrivalCurrent, keepsRunningInBackground, paused, prepareTick, seconds]);

  // A voice run holds a wake lock while it's on a timed step, from arrival
  // until it moves on (the next step's lock takes over without a gap), and
  // lets go if voice is lost or the countdown is paused (taken again for the
  // time left on resume). Its timeout is only a safety net.
  const holdsWakeLock = !!seconds && keepsRunningInBackground && !paused;
  useEffect(() => {
    if (!holdsWakeLock || !seconds) return;
    const leftMs = Math.max(0, deadlineRef.current - elapsedRealtimeMs());
    acquireCountdownWakeLock(leftMs + WAKE_LOCK_MARGIN_MS);
    return releaseCountdownWakeLock;
  }, [arrival, holdsWakeLock, seconds]);

  const remainingNow = useCallback(() => {
    // A new arrival has its full time until its countdown starts (just after its first render).
    const shown = shownRef.current;
    if (countingRef.current !== shown.arrival) return (shown.seconds ?? 0) * 1000;
    return Math.max(0, heldRef.current ?? deadlineRef.current - elapsedRealtimeMs());
  }, []);

  if (!seconds) return null;
  return {
    remainingSeconds: Math.ceil(remainingNow() / 1000),
    totalSeconds: seconds,
    arrival,
    remainingNow,
    subscribe,
  };
}
