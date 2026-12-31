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
import { EASE_IN_OUT, GLIDE } from './bezier';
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
  ZERO_FLIP_MS,
} from './runningOut';
import type { Scene } from './runScene';
import { STEP_MOVE_MS } from './stepMoves';
import { TIME_RECEDE_MS, type TimeDrawing, type TimeFrame, type TimeLook } from './timeDrawing';
import { TIME_GLYPH_SIZE } from './timeMetrics';
import { BLINK_MS, GLOW_MS, pingPong, SWELL_MS, type RunClock } from './useRunClock';

const FLIP_MS = 900;
const PREFIX_CLOSE_MS = 400;
const LINEAR = { easing: Easing.linear, reduceMotion: ReduceMotion.Never };

type MotionPhase = readonly [progress: SharedValue<number>, duration: number];

function runPhase([phase, duration]: MotionPhase, paused: boolean, start = false) {
  'worklet';
  if (start) phase.value = 0;
  else if (paused) cancelAnimation(phase);
  // Keep linear elapsed progress so resuming uses the time left, even when the picture is eased.
  if (!paused && phase.value < 1) {
    phase.value = withTiming(1, { duration: (1 - phase.value) * duration, ...LINEAR });
  }
}

/** Arrival and outgoing look are planned before the new step renders. */
type TimePlan = {
  total: number;
  place: TimeFrame | null;
  expiry: StepMove['expiry'];
  restart: boolean;
};

type Focus = ReturnType<typeof runningOut>;
type Handoff = {
  slots: ReturnType<typeof digitFlipPlan>;
  zeroSlots: ReturnType<typeof countdownFlipPlan> | null;
  fromReserve: number;
  toReserve: number;
};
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
  const frameFrom = useSharedValue<TimeFrame | null>(null);
  const frameT = useSharedValue(1);
  const shown = useSharedValue(false);
  const text = useSharedValue(countdown ? countdownText(countdown.remainingSeconds) : '');
  const tickFlip = useSharedValue<TickFlip | null>(null);
  const handoff = useSharedValue<Handoff | null>(null);
  const handoffT = useSharedValue(1);
  const ringFrom = useSharedValue(1);
  const closing = useSharedValue(1);
  const appear = useSharedValue(1);
  const ghostFrom = useSharedValue<TimeDrawing['ghost']['value']>(null);
  const ghostT = useSharedValue(1);
  const focusFrom = useSharedValue<Focus | null>(null);
  const focusT = useSharedValue(1);
  const restingFrom = useSharedValue(0);
  const controlsDarkening = useSharedValue(paused ? 0 : 1);
  const phases = useMemo(() => ({
    focus: [focusT, RUNNING_OUT_EASE_MS],
    handoff: [handoffT, FLIP_MS],
    frame: [frameT, STEP_MOVE_MS],
    appear: [appear, TIME_RECEDE_MS],
    ghost: [ghostT, TIME_RECEDE_MS],
    closing: [closing, PREFIX_CLOSE_MS],
  } as const), [appear, closing, focusT, frameT, ghostT, handoffT]);

  const ghost = useDerivedValue(() => ghostT.value < 1 ? ghostFrom.value : null);
  const frame = useDerivedValue<TimeFrame>(() => {
    const to = { x: frameX.value, y: frameY.value, fontSize: frameSize.value, scale: frameScale.value };
    const from = frameFrom.value;
    if (!from || frameT.value >= 1) return to;
    const t = GLIDE(frameT.value);
    return {
      x: lerp(from.x, to.x, t),
      y: lerp(from.y, to.y, t),
      fontSize: lerp(from.fontSize, to.fontSize, t),
      scale: lerp(from.scale, to.scale, t),
    };
  });

  const focus = useDerivedValue<Focus>(() => {
    const left = total.value > 0 ? remaining.value : RUNNING_OUT_MS;
    const next = runningOut(left, total.value);
    const from = focusFrom.value;
    const t = GLIDE(focusT.value);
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
  const resting = useDerivedValue(() => {
    const target = clamp01((remaining.value - RUNNING_OUT_MS) / 350);
    const phase = focusT.value;
    return phase < 1 ? lerp(restingFrom.value, target, GLIDE(phase)) : target;
  });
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
    return handoffT.value < 1 ? lerp(ringFrom.value, target, GLIDE(handoffT.value)) : target;
  });
  const glow = useDerivedValue(() => {
    const rest = resting.value;
    return rest === 0 ? 6 : lerp(6, pingPong(elapsed.value / GLOW_MS, 0, 12, EASE_IN_OUT), rest);
  });
  const glowColor = useDerivedValue(() => mixColor(colors.ring, colors.accent, resting.value));
  const steadyGlow = useDerivedValue(() => resting.value === 0);
  const flip = useDerivedValue(() => {
    const move = handoff.value;
    if (move && handoffT.value < 1) {
      const elapsed = handoffT.value * FLIP_MS;
      const zeroMs = move.zeroSlots ? ZERO_FLIP_MS : 0;
      if (move.zeroSlots && elapsed < zeroMs) {
        return { slots: move.zeroSlots, elapsed, prefixReserve: move.fromReserve };
      }
      return {
        slots: move.slots,
        elapsed: elapsed - zeroMs,
        prefixReserve: lerp(move.fromReserve, move.toReserve, GLIDE((elapsed - zeroMs) / (FLIP_MS - zeroMs))),
      };
    }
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
        if (previous === seconds + 1 && was.length > next.length && next.length > 1 && handoffT.value >= 1) {
          runPhase(phases.closing, clockPaused.value, true);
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
      frameT.value = 1;
      if (total.value > 0) shown.value = true;
    });
  }, [frameScale, frameSize, frameT, frameX, frameY, scenes, shown, shownIndex, stage, total]);

  const prepare = (to: Step, scene: Scene | undefined, expiry: StepMove['expiry'], restart: boolean): TimePlan => ({
    total: (to.timerSeconds ?? 0) * 1000,
    place: timePlace(scene, stage),
    expiry,
    restart,
  });

  const start = useMemo(() => (plan: TimePlan) => {
    'worklet';
    const wasTimed = shown.value;
    const zeroSlots = wasTimed && plan.expiry === 'on-time' ? countdownFlipPlan(text.value, '0', ZERO_FLIP_MS) : null;
    const oldText = zeroSlots ? '0' : text.value;
    const oldFraction = plan.expiry ? 0 : fraction.value;
    const oldLook = look.value;
    const oldFocus = focus.value;
    const oldResting = resting.value;
    const oldFrame = frame.value;
    const oldReserve = flip.value?.prefixReserve ?? Number(oldText.length === 1);
    const paused = clockPaused.value;
    const restartingPaused = paused && plan.restart;
    const away = plan.expiry === 'while-away';
    const departure = away ? runningOut(RUNNING_OUT_MS) : null;

    cancelAnimation(remaining);
    tickFlip.value = null;
    ghostFrom.value = null;
    handoff.value = null;
    for (const [phase] of Object.values(phases)) phase.value = 1;

    if (wasTimed && !plan.place) {
      ghostFrom.value = {
        text: oldText,
        zeroSlots,
        fraction: oldFraction,
        frame: oldFrame,
        lift: lift.value,
        look: departure ? {
          ...oldLook,
          approach: departure.approach,
          scale: departure.scale,
          center: departure.center,
          weight: departure.weight,
          outline: departure.outline,
          color: colors.accent,
          opacity: 1,
        } : oldLook,
      };
      runPhase(phases.ghost, paused, true);
    }

    total.value = plan.total;
    remaining.value = plan.total;
    shown.value = plan.place != null;
    if (plan.place) {
      const { x, y, fontSize, scale } = plan.place;
      const next = countdownText(plan.total / 1000);
      text.value = next;
      frameX.value = x;
      frameY.value = y;
      frameSize.value = fontSize;
      frameScale.value = scale;
      if (wasTimed && !restartingPaused) {
        ringFrom.value = oldFraction;
        handoff.value = {
          slots: digitFlipPlan(oldText, next, FLIP_MS - (zeroSlots ? ZERO_FLIP_MS : 0)),
          zeroSlots,
          fromReserve: oldReserve,
          toReserve: Number(next.length === 1),
        };
        runPhase(phases.handoff, paused, true);
        frameFrom.value = oldFrame;
        runPhase(phases.frame, paused, true);
      } else if (!wasTimed) {
        runPhase(phases.appear, paused, true);
      }
    }
    const startsFromRest = away || (!wasTimed && plan.total > 0 && plan.total <= RUNNING_OUT_MS);
    focusFrom.value = startsFromRest ? runningOut(RUNNING_OUT_MS) : oldFocus;
    restingFrom.value = startsFromRest ? 0 : oldResting;
    // Restart updates the held number and ring immediately and settles its look without ticking or flipping.
    runPhase(phases.focus, paused && !restartingPaused, true);
  }, [
    clockPaused, colors.accent, flip, focus, focusFrom, fraction, frame, frameFrom, frameScale, frameSize,
    frameX, frameY, ghostFrom, handoff, lift, look, phases, remaining, resting, restingFrom, ringFrom, shown, text, tickFlip, total,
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
      for (const phase of Object.values(phases)) runPhase(phase, paused);
    }
    if (ms == null) return;
    if (paused) {
      remaining.value = ms;
      return;
    }
    if (enteringForeground && ms > 0 && ms < RUNNING_OUT_MS) {
      focusFrom.value = runningOut(RUNNING_OUT_MS);
      restingFrom.value = 0;
      runPhase(phases.focus, false, true);
    }
    if (ms <= 0) return;
    // Reanimated can reuse the previous start time when the target stays zero.
    // Leave an aligned animation alone. A correction cancels it before restarting.
    if (!restart && !alreadyPaused && !enteringForeground && Math.abs(remaining.value - ms) <= 32) return;
    remaining.value = ms;
    remaining.value = withTiming(0, { duration: ms, ...LINEAR });
  }, [clockPaused, controlsDarkening, focusFrom, phases, remaining, restingFrom]);
  useLayoutEffect(() => {
    scheduleOnUI(syncClock, remainingNow?.(), paused, false, true);
    return subscribe?.((ms, returning) => scheduleOnUI(syncClock, ms, paused, returning));
  }, [arrival, paused, remainingNow, subscribe, syncClock]);

  useLayoutEffect(() => {
    if (initialMs <= 0 || initialMs > RUNNING_OUT_MS) return;
    scheduleOnUI(() => {
      'worklet';
      focusFrom.value = runningOut(RUNNING_OUT_MS);
      runPhase(phases.focus, clockPaused.value, true);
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
