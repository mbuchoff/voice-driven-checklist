import { useLayoutEffect, useMemo, type MutableRefObject } from 'react';
import { PixelRatio } from 'react-native';
import {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedReaction,
  useDerivedValue,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnUI } from 'react-native-worklets';

import type { Step } from '@/src/features/routines/types';

import type { StepMove } from '../types';
import type { StepCountdown } from '../useStepCountdown';
import { EASE_IN_OUT, GLIDE, GLIDE_EASING } from './bezier';
import { clamp01, lerp } from './motionMath';
import type { RunColors } from './runColors';
import {
  countdownFlipMs,
  countdownFlipPlan,
  countdownText,
  digitFlipPlan,
  MAX_TIME_SCALE,
  mixColor,
  RUNNING_OUT_EASE_MS,
  RUNNING_OUT_MS,
  RUNNING_OUT_RED,
  RUNNING_OUT_SECONDS,
  runningOut,
} from './runningOut';
import type { Scene } from './runScene';
import { STEP_MOVE_MS } from './stepMoves';
import type { TimeDrawing, TimeFrame, TimeLook } from './timeDrawing';
import { TIME_GLYPH_SIZE } from './timeMetrics';
import { BLINK_MS, GLOW_MS, pingPong, SWELL_MS, type RunClock } from './useRunClock';

const FLIP_MS = 900;
const RECEDE_MS = 400;
const MOVE = { duration: STEP_MOVE_MS, easing: GLIDE_EASING, reduceMotion: ReduceMotion.Never };
const EASE_IN = { duration: RUNNING_OUT_EASE_MS, easing: GLIDE_EASING, reduceMotion: ReduceMotion.Never };
const LINEAR = { easing: Easing.linear, reduceMotion: ReduceMotion.Never };

/** Arrival and outgoing look are planned before the new step renders. */
type TimePlan = {
  total: number;
  place: TimeFrame | null;
  expiry: StepMove['expiry'];
  restart: boolean;
};

type Focus = ReturnType<typeof runningOut>;
type TickFlip = { start: number; duration: number; slots: ReturnType<typeof countdownFlipPlan> };

export function useTimeMotion({
  colors,
  clock,
  countdown,
  paused,
  scenes,
  stage,
  shownIndex,
  lift,
}: {
  colors: RunColors;
  clock: RunClock;
  countdown: StepCountdown | null;
  paused: boolean;
  scenes: Scene[];
  stage: { left: number; top: number };
  shownIndex: MutableRefObject<number>;
  lift: SharedValue<number>;
}) {
  const initialMs = (countdown?.totalSeconds ?? 0) * 1000;
  const { elapsed, pauseElapsed, paused: clockPaused } = clock;
  const total = useSharedValue(initialMs);
  const remaining = useSharedValue(initialMs);
  const frameX = useSharedValue(0);
  const frameY = useSharedValue(0);
  const frameSize = useSharedValue(0);
  const frameScale = useSharedValue(1);
  const shown = useSharedValue(false);
  const text = useSharedValue(countdown ? countdownText(countdown.remainingSeconds) : '');
  const tickFlip = useSharedValue<TickFlip | null>(null);
  const handoff = useSharedValue<ReturnType<typeof digitFlipPlan> | null>(null);
  const handoffT = useSharedValue(1);
  const ringFrom = useSharedValue(1);
  const closing = useSharedValue(1);
  const appear = useSharedValue(1);
  const ghost = useSharedValue<TimeDrawing['ghost']['value']>(null);
  const ghostT = useSharedValue(1);
  const focusFrom = useSharedValue<Focus | null>(null);
  const focusT = useSharedValue(1);
  const controlsDarkening = useSharedValue(paused ? 0 : 1);

  const frame = useDerivedValue<TimeFrame>(() => ({
    x: frameX.value, y: frameY.value, fontSize: frameSize.value, scale: frameScale.value,
  }));

  const focus = useDerivedValue<Focus>(() => {
    const left = total.value > 0 ? remaining.value : RUNNING_OUT_MS;
    const next = runningOut(left, total.value);
    const from = focusFrom.value;
    const t = focusT.value;
    if (!from || t >= 1) return next;
    return {
      approach: lerp(from.approach, next.approach, t),
      scale: lerp(from.scale, next.scale, t),
      weight: lerp(from.weight, next.weight, t),
      outline: lerp(from.outline, next.outline, t),
      red: lerp(from.red, next.red, t),
      darkness: lerp(from.darkness, next.darkness, t),
      blur: lerp(from.blur, next.blur, t),
      center: lerp(from.center, next.center, t),
    };
  });

  // Settle the resting swell and glow on the way into the last ten seconds.
  const resting = useDerivedValue(() => clamp01((remaining.value - RUNNING_OUT_MS) / 350));
  const look = useDerivedValue<TimeLook>(() => {
    const current = focus.value;
    const rest = resting.value;
    const swell = rest === 0 ? 1 : lerp(1, pingPong(elapsed.value / SWELL_MS, 0.985, 1.04, EASE_IN_OUT), rest);
    return {
      color: current.red > 0 ? mixColor(RUNNING_OUT_RED, colors.accent, current.red) : colors.accent,
      opacity: clockPaused.value ? pingPong(pauseElapsed.value / BLINK_MS, 1, 0.35, EASE_IN_OUT) : 1,
      weight: current.weight,
      outline: current.outline,
      scale: current.scale * swell,
      approach: current.approach,
      center: current.center,
    };
  });
  const fraction = useDerivedValue(() => {
    if (total.value <= 0) return 0;
    const target = remaining.value / total.value;
    return handoff.value ? lerp(ringFrom.value, target, GLIDE(handoffT.value)) : target;
  });
  const glow = useDerivedValue(() => {
    const rest = resting.value;
    return rest === 0 ? 6 : lerp(6, pingPong(elapsed.value / GLOW_MS, 0, 12, EASE_IN_OUT), rest);
  });
  const glowColor = useDerivedValue(() => mixColor(colors.ring, colors.accent, resting.value));
  const steadyGlow = useDerivedValue(() => resting.value === 0);
  const flip = useDerivedValue(() => {
    const move = handoff.value;
    if (move) return { slots: move, elapsed: handoffT.value * FLIP_MS };
    const tick = tickFlip.value;
    if (!tick) return null;
    const elapsed = tick.start - remaining.value;
    return elapsed < tick.duration ? { slots: tick.slots, elapsed } : null;
  });

  useAnimatedReaction(
    () => total.value > 0 ? Math.ceil(remaining.value / 1000) : 0,
    (seconds, previous) => {
      // Zero belongs to the actual expiry hand-off, not a late or suspended drawing clock.
      if (seconds <= 0 || seconds === previous) return;
      const next = countdownText(seconds);
      const was = text.value;
      if (next === was) return;
      text.value = next;
      if (seconds <= RUNNING_OUT_SECONDS && previous === seconds + 1) {
        const duration = countdownFlipMs(seconds);
        tickFlip.value = { start: seconds * 1000, duration, slots: countdownFlipPlan(was, next, duration) };
      } else {
        tickFlip.value = null;
        if (previous === seconds + 1 && was.length > next.length && next.length > 1 && !handoff.value) {
          closing.value = 0;
          closing.value = withTiming(1, { duration: 400, ...LINEAR });
        }
      }
    },
  );

  const glyphPixels = useMemo(() => {
    const biggest = Math.max(0, ...scenes.map((scene) => scene.time ? scene.time.fontSize * scene.time.scale : 0));
    return Math.ceil((PixelRatio.get() * biggest * MAX_TIME_SCALE / TIME_GLYPH_SIZE) * 8) / 8;
  }, [scenes]);

  const drawing = useMemo<TimeDrawing>(
    () => ({ shown, frame, lift, text, flip, closing, fraction, look, ring: colors.ring, glow, glowColor, steadyGlow, appear, ghost, ghostT }),
    [appear, closing, colors.ring, flip, fraction, frame, ghost, ghostT, glow, glowColor, lift, look, shown, steadyGlow, text],
  );

  useLayoutEffect(() => {
    const place = timePlace(scenes[shownIndex.current], stage);
    if (!place) return;
    scheduleOnUI(() => {
      'worklet';
      frameX.value = place.x;
      frameY.value = place.y;
      frameSize.value = place.fontSize;
      frameScale.value = place.scale;
      if (total.value > 0) shown.value = true;
    });
  }, [frameScale, frameSize, frameX, frameY, scenes, shown, shownIndex, stage, total]);

  const prepare = (to: Step, scene: Scene | undefined, expiry: StepMove['expiry'], restart: boolean): TimePlan => ({
    total: (to.timerSeconds ?? 0) * 1000,
    place: timePlace(scene, stage),
    expiry,
    restart,
  });

  const start = useMemo(() => (plan: TimePlan) => {
    'worklet';
    const wasTimed = shown.value;
    const oldText = plan.expiry ? '0' : text.value;
    const oldFraction = plan.expiry ? 0 : fraction.value;
    const oldLook = look.value;
    const oldFocus = focus.value;
    const departure = plan.expiry === 'while-away' ? runningOut(RUNNING_OUT_MS)
      : plan.expiry === 'on-time' ? runningOut(0, total.value) : null;

    cancelAnimation(remaining);
    tickFlip.value = null;
    closing.value = 1;
    ghost.value = null;
    ghostT.value = 1;
    handoff.value = null;
    focusT.value = 1;

    if (wasTimed && !plan.place) {
      ghost.value = {
        text: oldText,
        fraction: oldFraction,
        frame: frame.value,
        lift: lift.value,
        look: departure ? {
          ...oldLook,
          approach: departure.approach,
          scale: departure.scale,
          center: departure.center,
          weight: departure.weight,
          outline: departure.outline,
          color: departure.red > 0 ? RUNNING_OUT_RED : colors.accent,
          opacity: 1,
        } : oldLook,
      };
      ghostT.value = 0;
      ghostT.value = withTiming(1, { duration: RECEDE_MS, ...LINEAR }, (finished) => {
        if (finished) ghost.value = null;
      });
    }

    total.value = plan.total;
    remaining.value = plan.total;
    shown.value = plan.place != null;
    if (plan.place) {
      const { x, y, fontSize, scale } = plan.place;
      const next = countdownText(plan.total / 1000);
      text.value = next;
      appear.value = 1;
      if (wasTimed) {
        ringFrom.value = oldFraction;
        handoff.value = digitFlipPlan(oldText, next, FLIP_MS);
        handoffT.value = 0;
        handoffT.value = withTiming(1, { duration: FLIP_MS, ...LINEAR }, (finished) => {
          if (finished) handoff.value = null;
        });
        frameX.value = withTiming(x, MOVE);
        frameY.value = withTiming(y, MOVE);
        frameSize.value = withTiming(fontSize, MOVE);
        frameScale.value = withTiming(scale, MOVE);
      } else {
        frameX.value = x;
        frameY.value = y;
        frameSize.value = fontSize;
        frameScale.value = scale;
        appear.value = 0;
        appear.value = withTiming(1, { duration: RECEDE_MS, ...LINEAR });
      }
    }
    focusFrom.value = plan.total > 0 && plan.total <= RUNNING_OUT_MS && !plan.restart
      ? runningOut(RUNNING_OUT_MS)
      : departure ?? oldFocus;
    focusT.value = 0;
    focusT.value = withTiming(1, EASE_IN);
  }, [
    appear, closing, colors.accent, focus, focusFrom, focusT, fraction, frame, frameScale, frameSize, frameX, frameY,
    ghost, ghostT, handoff, handoffT, lift, look, remaining, ringFrom, shown, text, tickFlip, total,
  ]);

  const arrival = countdown?.arrival;
  const remainingNow = countdown?.remainingNow;
  const subscribe = countdown?.subscribe;
  const syncClock = useMemo(() => (ms: number | undefined, paused: boolean, enteringForeground = false, restart = false) => {
    'worklet';
    const alreadyPaused = clockPaused.value;
    if (alreadyPaused !== paused) clockPaused.value = paused;
    if (alreadyPaused !== paused) {
      controlsDarkening.value = withTiming(paused ? 0 : 1, { duration: 250, ...LINEAR });
      if (paused) {
        cancelAnimation(focusT);
        cancelAnimation(handoffT);
      } else {
        if (focusT.value < 1) {
          focusT.value = withTiming(1, { ...EASE_IN, duration: (1 - focusT.value) * RUNNING_OUT_EASE_MS });
        }
        if (handoff.value) {
          handoffT.value = withTiming(1, { duration: (1 - handoffT.value) * FLIP_MS, ...LINEAR }, (finished) => {
            if (finished) handoff.value = null;
          });
        }
      }
    }
    if (ms == null) return;
    if (paused) {
      remaining.value = ms;
      return;
    }
    if (enteringForeground && ms > 0 && ms < RUNNING_OUT_MS) {
      focusFrom.value = runningOut(RUNNING_OUT_MS);
      focusT.value = 0;
      focusT.value = withTiming(1, EASE_IN);
    }
    if (ms <= 0) return;
    // Reanimated can reuse the previous start time when the target stays zero.
    // Leave an aligned animation alone. A correction cancels it before restarting.
    if (!restart && !alreadyPaused && !enteringForeground && Math.abs(remaining.value - ms) <= 32) return;
    remaining.value = ms;
    remaining.value = withTiming(0, { duration: ms, ...LINEAR });
  }, [clockPaused, controlsDarkening, focusFrom, focusT, handoff, handoffT, remaining]);
  useLayoutEffect(() => {
    scheduleOnUI(syncClock, remainingNow?.(), paused, false, true);
    return subscribe?.((ms, returning) => scheduleOnUI(syncClock, ms, paused, returning));
  }, [arrival, paused, remainingNow, subscribe, syncClock]);

  useLayoutEffect(() => {
    if (initialMs <= 0 || initialMs > RUNNING_OUT_MS) return;
    scheduleOnUI(() => {
      'worklet';
      focusFrom.value = runningOut(RUNNING_OUT_MS);
      focusT.value = 0;
      focusT.value = withTiming(1, EASE_IN);
    });
    // Subsequent arrivals use start(), alongside their step motion.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const front = useDerivedValue(() =>
    (shown.value && remaining.value <= RUNNING_OUT_MS) || focus.value.approach > 0 || ghost.value != null,
  );
  return { drawing, focus, controlsDarkening, front, glyphPixels, prepare, start };
}

function timePlace(scene: Scene | undefined, stage: { left: number; top: number }): TimeFrame | null {
  const time = scene?.time;
  return time ? { x: stage.left + time.cx, y: stage.top + time.cy, fontSize: time.fontSize, scale: time.scale } : null;
}
