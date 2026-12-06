import { useEffect, useLayoutEffect, useMemo, useRef, type MutableRefObject } from 'react';
import { PixelRatio } from 'react-native';
import { Easing, useDerivedValue, useSharedValue, withDelay, withTiming, type SharedValue } from 'react-native-reanimated';
import { scheduleOnUI } from 'react-native-worklets';

import type { Step } from '@/src/features/routines/types';

import type { StepCountdown } from '../useStepCountdown';
import { EASE_IN_OUT, GLIDE, GLIDE_EASING } from './bezier';
import { lerp } from './motionMath';
import type { RunColors } from './runColors';
import { arcFlickerOpacity, ALARM_RED, digitFlipPlan, formatClock, mixColor, runningOut, secondPop, TIME_BLUR, TIME_WEIGHT, TIME_WIDTH } from './runningOut';
import type { Scene } from './runScene';
import { STEP_MOVE_MS } from './stepMoves';
import type { FlipState, GhostState, RippleState, TimeDrawing, TimeFrame, TimeLook } from './timeDrawing';
import { DIGIT_ROOM, TIME_GLYPH_SIZE } from './timeMetrics';
import { pingPong, WAVE_MS, type RunClock } from './useRunClock';

/** Between two timed steps (or on a restart) the digits flip over 900 ms and the arc refills. */
const FLIP_MS = 900;
const RECEDE_MS = 520;
const CALM_MS = 450;
const GLIDE_MOVE = { duration: STEP_MOVE_MS, easing: GLIDE_EASING };

/** How the time changes with a step change, worked out on the JS thread and started on the UI thread. */
export type TimePlan = {
  /** Flip between two times, arrive from an untimed step, recede to one, or neither has a time. */
  mode: 'flip' | 'appear' | 'recede' | 'none';
  isTimed: boolean;
  /** The time as it was, and the arriving step's full time. */
  was: string;
  full: string;
  flip: FlipState | null;
  /** Where the arriving step's time sits (screen x, then its scene's centre line, size and scale), if it has one. */
  place: { x: number; cy: number; fontSize: number; scale: number } | null;
  remainingMs: number;
};

/**
 * The run screen's time: its place, digits, flips, arc, the last seconds'
 * look (narrowing, red, pops, ripples, the alarm) and easing back out of
 * them. Owns every shared value the time is drawn from; a step change
 * starts with `prepare` (JS thread) and `start` (a worklet).
 */
export function useTimeMotion({
  colors,
  clock,
  countdown,
  paused,
  timed,
  scenes,
  stage,
  shownIndex,
  lift,
}: {
  colors: RunColors;
  clock: RunClock;
  countdown: StepCountdown | null;
  paused: boolean;
  timed: boolean;
  scenes: Scene[];
  /** The stage's top left on screen (the scenes are in its coordinates; the time is drawn on a full-screen canvas). */
  stage: { left: number; top: number };
  /** The step the screen shows (moved at the press, before React catches up). */
  shownIndex: MutableRefObject<number>;
  lift: SharedValue<number>;
}) {
  // Drawn once it has a place (the first layout), then whenever the step has a timer.
  const shown = useSharedValue(false);
  const text = useSharedValue(countdown ? formatClock(countdown.remainingSeconds) : '');
  const flip = useSharedValue<FlipState | null>(null);
  const flipT = useSharedValue(0);
  const closing = useSharedValue(1);
  const closingWidth = useSharedValue(0);
  const fraction = useSharedValue(1);
  const appear = useSharedValue(1);
  const ghost = useSharedValue<GhostState | null>(null);
  const ghostT = useSharedValue(0);
  const ripples = useSharedValue<RippleState[]>([]);
  const frameX = useSharedValue(0);
  const frameY = useSharedValue(0);
  const frameSize = useSharedValue(0);
  const frameScale = useSharedValue(1);
  const remaining = useSharedValue(countdown?.remainingMs ?? 0);
  const timedSV = useSharedValue(timed);
  const pausedSV = useSharedValue(paused);
  const pop = useSharedValue(1);
  const swellOn = useSharedValue(1);
  const calmFrom = useSharedValue<TimeLook | null>(null);
  const calmT = useSharedValue(1);
  /** Eases the time's look over from what it is now (to the step's resting look, or the paused one). */
  const beginCalm = useMemo(
    () => (from: TimeLook) => {
      'worklet';
      calmFrom.value = from;
      calmT.value = 0;
      calmT.value = withTiming(1, { duration: CALM_MS, easing: Easing.linear });
    },
    [calmFrom, calmT],
  );
  /** The running-out colour step (0..1) the alarm glow follows; 0 when calm. */
  const alarm = useSharedValue(0);

  const frame = useDerivedValue<TimeFrame>(() => ({ x: frameX.value, y: frameY.value, fontSize: frameSize.value, scale: frameScale.value }));
  const look = useDerivedValue<TimeLook>(() => {
    const accent = colors.accent;
    const ring = colors.ring;
    const out = runningOut(remaining.value);
    const isTimed = timedSV.value;
    const isPaused = pausedSV.value;
    const inWindow = isTimed && !isPaused && out.inWindow;
    const shaped = isTimed && out.inWindow;
    const swelling = pingPong(clock.swell.value, 1 - 0.015, 1 + 0.04, EASE_IN_OUT);
    const next: TimeLook = {
      color: inWindow ? mixColor(ALARM_RED, accent, out.stepped) : accent,
      opacity: isPaused ? pingPong(clock.blink.value, 1, 0.35, EASE_IN_OUT) : 1,
      blur: shaped ? out.blur : TIME_BLUR,
      width: shaped ? out.width : TIME_WIDTH,
      weight: shaped ? out.weight : TIME_WEIGHT,
      swell: 1 + (swelling - 1) * swellOn.value,
      pop: pop.value,
      trackColor: ring,
      arcColor: inWindow ? mixColor(ALARM_RED, ring, out.stepped) : ring,
      arcOpacity: inWindow ? arcFlickerOpacity(clock.beat.value) : 1,
      glow: inWindow ? 6 : pingPong(clock.glow.value, 0, 12, EASE_IN_OUT),
      glowColor: inWindow ? accent : ring,
    };
    const from = calmFrom.value;
    if (!from || calmT.value >= 1) return next;
    // Easing back out of the last seconds (a restart, a step change or a pause).
    const e = GLIDE(calmT.value);
    return {
      ...next,
      color: mixColor(from.color, next.color, 1 - e),
      arcColor: mixColor(from.arcColor, next.arcColor, 1 - e),
      blur: lerp(from.blur, next.blur, e),
      width: lerp(from.width, next.width, e),
      weight: Math.round(lerp(from.weight, next.weight, e)),
      arcOpacity: lerp(from.arcOpacity, next.arcOpacity, e),
      glow: lerp(from.glow, next.glow, e),
    };
  });

  useEffect(() => {
    scheduleOnUI(() => {
      'worklet';
      clock.paused.value = paused;
      pausedSV.value = paused;
    });
  }, [clock.paused, paused, pausedSV]);

  // The digits are drawn once as images, big enough for the biggest time (and its swell).
  const glyphPixels = useMemo(() => {
    const biggest = Math.max(1, ...scenes.map((s) => (s.time ? s.time.fontSize * s.time.scale : 0)));
    return Math.ceil(((PixelRatio.get() * biggest * 1.05) / TIME_GLYPH_SIZE) * 8) / 8;
  }, [scenes]);
  const drawing = useMemo<TimeDrawing>(
    () => ({ shown, frame, lift, text, flip, flipT, closing, closingWidth, fraction, look, appear, ghost, ghostT, ripples, now: clock.now, rippleColor: colors.accent }),
    [appear, clock.now, closing, closingWidth, colors.accent, flip, flipT, fraction, frame, ghost, ghostT, lift, look, ripples, shown, text],
  );

  // Where the time sits for the step on screen, set straight away (first
  // placement, or the screen's size changed).
  useLayoutEffect(() => {
    const scene = scenes[shownIndex.current];
    const time = scene?.time;
    if (!time) return;
    const x = stage.left + time.cx;
    const y = stage.top + time.cy;
    scheduleOnUI(() => {
      'worklet';
      frameX.value = x;
      frameY.value = y;
      frameSize.value = time.fontSize;
      frameScale.value = time.scale;
      if (!shown.value && timedSV.value) shown.value = true;
    });
  }, [frameScale, frameSize, frameX, frameY, scenes, shown, shownIndex, stage, timedSV]);

  /** The time as drawn, and until when (Date.now()) its digits flip; ticks don't touch the arc meanwhile. */
  const shownText = useRef(countdown ? formatClock(countdown.remainingSeconds) : '');
  const flipping = useRef(0);

  /** How the time changes going from step `from` to step `to` (JS thread; moves the time as drawn along). */
  const prepare = (from: Step | undefined, to: Step, toScene: Scene | undefined): TimePlan => {
    const wasTimed = !!from?.timerSeconds;
    const isTimed = !!to.timerSeconds;
    const full = isTimed ? formatClock(to.timerSeconds!) : '';
    const mode = isTimed && wasTimed ? 'flip' : isTimed ? 'appear' : wasTimed ? 'recede' : 'none';
    const was = shownText.current;
    shownText.current = full;
    flipping.current = mode === 'flip' ? Date.now() + FLIP_MS : 0;
    const time = toScene?.time ?? null;
    return {
      mode,
      isTimed,
      was,
      full,
      flip: mode === 'flip' ? { slots: digitFlipPlan(was, full, FLIP_MS) } : null,
      place: time ? { x: stage.left + time.cx, cy: stage.top + time.cy, fontSize: time.fontSize, scale: time.scale } : null,
      remainingMs: (to.timerSeconds ?? 0) * 1000,
    };
  };

  /** Starts a step change's time on the UI thread: flip, arrive or recede, and calm down from the last seconds. */
  const start = useMemo(
    () => (plan: TimePlan) => {
      'worklet';
      const { mode, place } = plan;
      if (mode === 'recede') {
        ghost.value = { text: plan.was, fraction: fraction.value, frame: frame.value, look: look.value };
        ghostT.value = 0;
        shown.value = false;
        flip.value = null;
      }
      beginCalm(look.value);
      pop.value = 1;
      timedSV.value = plan.isTimed;
      alarm.value = 0;
      clock.waveMs.value = WAVE_MS;
      remaining.value = plan.remainingMs;
      swellOn.value = 1;
      if (place) {
        if (mode === 'flip') {
          frameX.value = withTiming(place.x, GLIDE_MOVE);
          frameY.value = withTiming(place.cy, GLIDE_MOVE);
          frameSize.value = withTiming(place.fontSize, GLIDE_MOVE);
          frameScale.value = withTiming(place.scale, GLIDE_MOVE);
        } else {
          frameX.value = place.x;
          frameY.value = place.cy;
          frameSize.value = place.fontSize;
          frameScale.value = place.scale;
        }
        shown.value = true;
      }
      if (mode === 'flip') {
        flip.value = plan.flip;
        text.value = plan.full;
        flipT.value = 0;
        flipT.value = withTiming(FLIP_MS, { duration: FLIP_MS, easing: Easing.linear }, (finished) => {
          if (finished) flip.value = null;
        });
        fraction.value = withTiming(1, { duration: FLIP_MS, easing: Easing.out(Easing.cubic) });
      } else if (mode === 'appear') {
        flip.value = null;
        text.value = plan.full;
        fraction.value = 1;
        appear.value = 0;
        appear.value = withDelay(120, withTiming(1, { duration: RECEDE_MS, easing: Easing.linear }));
      } else if (mode === 'recede') {
        ghostT.value = withTiming(1, { duration: RECEDE_MS, easing: Easing.linear }, (finished) => {
          if (finished) ghost.value = null;
        });
      }
    },
    [alarm, appear, beginCalm, clock.waveMs, flip, flipT, fraction, frame, frameScale, frameSize, frameX, frameY, ghost, ghostT, look, pop, remaining, shown, swellOn, text, timedSV],
  );

  // Each tick of the countdown: the digits, the arc, the last seconds' pops and ripples.
  // The countdown itself runs in React (useStepCountdown, every 250 ms), where
  // the run's rules live (moving on at zero, cues, the wake lock); a tick
  // changes no view, and the UI thread eases `remaining` on between ticks.
  const lastSecond = useRef<number | null>(null);
  const remainingMs = countdown?.remainingMs ?? null;
  const remainingSeconds = countdown?.remainingSeconds ?? null;
  const totalSeconds = countdown?.totalSeconds ?? null;
  useEffect(() => {
    if (remainingMs == null || remainingSeconds == null || !totalSeconds) return;
    const ms = remainingMs;
    const isFlipping = Date.now() < flipping.current;
    const next = formatClock(remainingSeconds);
    let closeRoom = false;
    let newText: string | null = null;
    if (next !== shownText.current) {
      const was = shownText.current;
      shownText.current = next;
      // A lost digit's room closes instead of the whole time jumping (10:00 → 9:59).
      closeRoom = !isFlipping && was.length > next.length && /^\d/.test(was);
      newText = next;
    }
    const newSecond = remainingSeconds !== lastSecond.current;
    lastSecond.current = remainingSeconds;
    const out = runningOut(ms);
    const lastSeconds = newSecond && !paused && out.inWindow;
    const calm = newSecond && !lastSeconds;
    const popNow = lastSeconds ? secondPop(remainingSeconds, out.stepped) : null;
    const fill = ms / 1000 / totalSeconds;
    // Applied on the UI thread, where reading the shared values costs nothing.
    scheduleOnUI(() => {
      'worklet';
      remaining.value = paused ? ms : withTiming(Math.max(0, ms - 250), { duration: 250, easing: Easing.linear });
      if (!isFlipping) fraction.value = withTiming(fill, { duration: 350, easing: Easing.linear });
      if (closeRoom) {
        closingWidth.value = DIGIT_ROOM;
        closing.value = 0;
        closing.value = withTiming(1, { duration: 400, easing: Easing.linear });
      }
      if (newText != null) text.value = newText;
      if (lastSeconds) {
        alarm.value = out.stepped;
        clock.beatMs.value = out.beatMs;
        clock.waveMs.value = 2 * out.beatMs;
        if (swellOn.value === 1) swellOn.value = withTiming(0, { duration: 350, easing: GLIDE_EASING });
        if (popNow) {
          pop.value = popNow.scale;
          pop.value = withTiming(1, { duration: popNow.durationMs, easing: Easing.bezier(0.2, 0.8, 0.3, 1) });
          if (popNow.ripple) ripples.value = [...ripples.value.filter((r) => clock.now.value - r.start < 800), { to: popNow.ripple, start: clock.now.value }];
        }
      } else if (calm) {
        alarm.value = 0;
        clock.waveMs.value = WAVE_MS;
      }
    });
  }, [alarm, clock.beatMs, clock.now, clock.waveMs, closing, closingWidth, fraction, paused, pop, remaining, remainingMs, remainingSeconds, ripples, swellOn, text, totalSeconds]);

  // A timer that reaches zero sends out one bigger ripple as the run moves on.
  const prevRemaining = useRef(remainingMs);
  useEffect(() => {
    const was = prevRemaining.current;
    prevRemaining.current = remainingMs;
    if (was != null && was > 0 && remainingMs != null && remainingMs <= 0) {
      scheduleOnUI(() => {
        'worklet';
        ripples.value = [...ripples.value, { to: 2.4, start: clock.now.value }];
      });
    }
  }, [clock.now, remainingMs, ripples]);

  // Pausing or resuming in the last seconds eases the look over, rather than switching.
  const wasPaused = useRef(paused);
  useEffect(() => {
    if (wasPaused.current === paused) return;
    wasPaused.current = paused;
    scheduleOnUI(() => {
      'worklet';
      beginCalm(look.value);
      swellOn.value = withTiming(paused ? 0 : 1, { duration: 350 });
      if (paused) alarm.value = 0;
    });
  }, [alarm, beginCalm, look, paused, swellOn]);

  return { drawing, alarm, glyphPixels, prepare, start };
}
