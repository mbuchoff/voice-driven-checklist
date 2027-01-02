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
import { TIME_RECEDE_MS, type DigitFlip, type GhostState, type TimeDrawing, type TimeFrame, type TimeLook } from './timeDrawing';
import { TIME_GLYPH_SIZE } from './timeMetrics';
import { BLINK_MS, GLOW_MS, pingPong, SWELL_MS, type RunClock } from './useRunClock';

const FLIP_MS = 900;
const MIN_NEW_TURN_MS = 300;
const LIFT_RESUME_MS = 500;
const PREFIX_CLOSE_MS = 400;
const PAUSE_TURN_MS = 250;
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
type ActiveTurn = DigitFlip & { duration: number };
type ContinuingTurn = { frame: ActiveTurn; duration: number; target: string };
type OpeningTurns = { continuing: ContinuingTurn | null; zeroSlots: ReturnType<typeof countdownFlipPlan> | null; fromReserve: number };
type Handoff = {
  slots: ReturnType<typeof digitFlipPlan>;
  toReserve: number;
} & OpeningTurns;
type SettlingTurn = { frame: ActiveTurn; prefixTo?: number };
type Ghost = {
  state: GhostState;
  settling?: { turn: SettlingTurn; fromMs: number; endMs: number };
} & OpeningTurns;
type TickFlip = { start: number; duration: number; slots: ReturnType<typeof countdownFlipPlan> };

function openingDuration(turns: OpeningTurns) {
  'worklet';
  return (turns.continuing?.duration ?? 0) + (turns.zeroSlots ? ZERO_FLIP_MS : 0);
}

function openingTurnEnd(turns: OpeningTurns, elapsed: number) {
  'worklet';
  const continuingEnd = turns.continuing?.duration ?? 0;
  return elapsed < continuingEnd ? continuingEnd : openingDuration(turns);
}

function finishTurn({ frame, prefixTo }: SettlingTurn, phase: number): ActiveTurn {
  'worklet';
  return {
    ...frame,
    elapsed: lerp(frame.elapsed, frame.duration, phase),
    prefixReserve: frame.prefixReserve === undefined || prefixTo === undefined
      ? frame.prefixReserve
      : lerp(frame.prefixReserve, prefixTo, GLIDE(phase)),
  };
}

function openingTurn(turns: OpeningTurns, elapsed: number): ActiveTurn | null {
  'worklet';
  const continuing = turns.continuing;
  if (continuing && elapsed < continuing.duration) {
    const { frame } = continuing;
    const t = elapsed / continuing.duration;
    return {
      ...frame,
      elapsed: lerp(frame.elapsed, frame.duration, t),
      prefixReserve: frame.prefixReserve === undefined
        ? undefined
        : lerp(frame.prefixReserve, turns.fromReserve, GLIDE(t)),
    };
  }
  const zeroElapsed = elapsed - (continuing?.duration ?? 0);
  if (turns.zeroSlots && zeroElapsed < ZERO_FLIP_MS) {
    return { slots: turns.zeroSlots, elapsed: zeroElapsed, duration: ZERO_FLIP_MS, prefixReserve: turns.fromReserve };
  }
  return null;
}

function handoffTurn(move: Handoff, elapsed: number): ActiveTurn {
  'worklet';
  const opening = openingTurn(move, elapsed);
  if (opening) return opening;
  const lead = openingDuration(move);
  const duration = FLIP_MS - lead;
  return {
    slots: move.slots,
    elapsed: elapsed - lead,
    duration,
    prefixReserve: lerp(move.fromReserve, move.toReserve, GLIDE((elapsed - lead) / duration)),
  };
}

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
  const pauseTurn = useSharedValue<SettlingTurn | null>(null);
  const pauseTurnT = useSharedValue(1);
  const ringFrom = useSharedValue(1);
  const closing = useSharedValue(1);
  const appear = useSharedValue(1);
  const ghostFrom = useSharedValue<Ghost | null>(null);
  const ghostT = useSharedValue(1);
  const finishingGhost = useSharedValue(false);
  const pauseArrivalT = useSharedValue(0);
  const focusFrom = useSharedValue<Focus | null>(null);
  const focusT = useSharedValue(1);
  const restingFrom = useSharedValue(0);
  const heldLift = useSharedValue(0);
  const liftT = useSharedValue(1);
  const controlsDarkening = useSharedValue(paused ? 0 : 1);
  const phases = useMemo(() => ({
    focus: [focusT, RUNNING_OUT_EASE_MS],
    handoff: [handoffT, FLIP_MS],
    frame: [frameT, STEP_MOVE_MS],
    appear: [appear, TIME_RECEDE_MS],
    ghost: [ghostT, TIME_RECEDE_MS],
    closing: [closing, PREFIX_CLOSE_MS],
  } as const), [appear, closing, focusT, frameT, ghostT, handoffT]);

  const ghost = useDerivedValue(() => ghostT.value < 1 ? ghostFrom.value?.state ?? null : null);
  const ghostFlip = useDerivedValue(() => {
    const plan = ghostFrom.value;
    if (!plan || ghostT.value >= 1) return null;
    const elapsed = ghostT.value * TIME_RECEDE_MS;
    const settling = plan.settling;
    return settling
      ? finishTurn(settling.turn, clamp01((elapsed - settling.fromMs) / (settling.endMs - settling.fromMs)))
      : openingTurn(plan, elapsed);
  });
  // Pause can finish making the current number readable while holding its
  // entrance position, even if Pause caught the first transparent frame.
  const arrivalOpacity = useDerivedValue(() => lerp(GLIDE(appear.value), 1, pauseArrivalT.value));
  const timeLift = useDerivedValue(() => {
    const phase = liftT.value;
    return phase < 1 ? lerp(heldLift.value, lift.value, GLIDE(phase)) : lift.value;
  });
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
  const flip = useDerivedValue<ActiveTurn | null>(() => {
    const settling = pauseTurn.value;
    const phase = pauseTurnT.value;
    if (settling && phase < 1) return finishTurn(settling, phase);
    const move = handoff.value;
    if (move && handoffT.value < 1) return handoffTurn(move, handoffT.value * FLIP_MS);
    const tick = tickFlip.value;
    if (!tick) return null;
    const elapsed = tick.start - remaining.value;
    return elapsed < tick.duration ? { slots: tick.slots, elapsed, duration: tick.duration } : null;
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
      if (!clockPaused.value && seconds <= RUNNING_OUT_SECONDS && previous === seconds + 1) {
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
    () => ({ shown, frame, lift: timeLift, text, flip, closing, fraction, look, ring: colors.ring, glow, glowColor, steadyGlow, appear, arrivalOpacity, ghost, ghostFlip, ghostT }),
    [appear, arrivalOpacity, closing, colors.ring, flip, fraction, frame, ghost, ghostFlip, ghostT, glow, glowColor, look, shown, steadyGlow, text, timeLift],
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
    const away = plan.expiry === 'while-away';
    const paused = clockPaused.value;
    const restartingPaused = paused && plan.restart;
    const toZero = wasTimed && plan.expiry === 'on-time';
    const activeTurn = wasTimed && !away && !restartingPaused ? flip.value : null;
    const continuing = activeTurn && activeTurn.elapsed < activeTurn.duration ? {
      frame: activeTurn,
      duration: Math.min(activeTurn.duration - activeTurn.elapsed,
        (plan.place ? FLIP_MS - MIN_NEW_TURN_MS : TIME_RECEDE_MS) - (toZero ? ZERO_FLIP_MS : 0)),
      target: activeTurn.slots.map((slot) => slot.to).join(''),
    } : null;
    const outgoingText = continuing?.target ?? text.value;
    const zeroSlots = toZero ? countdownFlipPlan(outgoingText, '0', ZERO_FLIP_MS) : null;
    const oldText = zeroSlots ? '0' : outgoingText;
    const oldFraction = plan.expiry ? 0 : fraction.value;
    const oldLook = look.value;
    const oldFocus = focus.value;
    const oldResting = resting.value;
    const oldFrame = frame.value;
    const fromReserve = Number(oldText.length === 1);
    const oldClosing = closing.value;
    const keepGhost = !away && !wasTimed && ghost.value !== null;
    const departure = away ? runningOut(RUNNING_OUT_MS) : null;
    const turns = { continuing, zeroSlots, fromReserve };

    cancelAnimation(remaining);
    tickFlip.value = null;
    pauseTurn.value = null;
    pauseTurnT.value = 1;
    finishingGhost.value = false;
    pauseArrivalT.value = 0;
    if (!keepGhost) ghostFrom.value = null;
    handoff.value = null;
    for (const [name, [phase]] of Object.entries(phases)) {
      if (!keepGhost || name !== 'ghost') phase.value = 1;
    }

    if (wasTimed && !plan.place) {
      ghostFrom.value = {
        ...turns,
        state: {
          text: oldText,
          closing: oldClosing,
          fraction: oldFraction,
          frame: oldFrame,
          lift: timeLift.value,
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
        },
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
          ...turns,
          slots: digitFlipPlan(oldText, next, FLIP_MS - openingDuration(turns)),
          toReserve: Number(next.length === 1),
        };
        runPhase(phases.handoff, paused, true);
        frameFrom.value = oldFrame;
        runPhase(phases.frame, paused, true);
      } else if (!wasTimed) {
        runPhase(phases.appear, paused, true);
      }
    }
    const startsFromRest = away || (!wasTimed && !keepGhost && oldFocus.approach === 0 && plan.total > 0 && plan.total <= RUNNING_OUT_MS);
    focusFrom.value = startsFromRest ? runningOut(RUNNING_OUT_MS) : oldFocus;
    restingFrom.value = startsFromRest ? 0 : oldResting;
    // Restart updates the held number and ring immediately and settles its look without ticking or flipping.
    runPhase(phases.focus, paused && !restartingPaused, true);
  }, [
    clockPaused, closing, colors.accent, flip, focus, focusFrom, fraction, frame, frameFrom, frameScale, frameSize,
    frameX, frameY, ghost, ghostFrom, handoff, look, finishingGhost, pauseArrivalT, pauseTurn, pauseTurnT, phases, remaining, resting, restingFrom, ringFrom, shown, text, tickFlip, timeLift, total,
  ]);

  const arrival = countdown?.arrival;
  const remainingNow = countdown?.remainingNow;
  const subscribe = countdown?.subscribe;
  const syncClock = useMemo(() => (ms: number | undefined, paused: boolean, enteringForeground = false, restart = false) => {
    'worklet';
    const alreadyPaused = clockPaused.value;
    if (alreadyPaused !== paused) {
      if (paused && pauseTurnT.value >= 1) {
        // Finish only the visible turn. A queued opening or handoff turn must
        // not run on Pause, and the ring keeps its original handoff phase.
        const move = handoffT.value < 1 ? handoff.value : null;
        const elapsed = handoffT.value * FLIP_MS;
        const active = flip.value;
        if (active) {
          const opening = move && elapsed < openingDuration(move);
          const left = move
            ? (opening ? openingTurnEnd(move, elapsed) : FLIP_MS) - elapsed
            : active.duration - active.elapsed;
          pauseTurn.value = { frame: active, prefixTo: move ? (opening ? move.fromReserve : move.toReserve) : active.prefixReserve };
          handoff.value = null;
          tickFlip.value = null;
          pauseTurnT.value = 0;
          pauseTurnT.value = withTiming(1, { duration: Math.min(left, PAUSE_TURN_MS), ...LINEAR });
        }
      }
      const departing = ghostFrom.value;
      const recession = ghostT.value;
      let fadeMs = PAUSE_TURN_MS;
      if (paused && shown.value && departing && recession < 1 && !finishingGhost.value) {
        const fromMs = recession * TIME_RECEDE_MS;
        const frame = openingTurn(departing, fromMs);
        if (frame) {
          ghostFrom.value = {
            ...departing,
            settling: {
              turn: { frame, prefixTo: departing.fromReserve },
              fromMs,
              endMs: openingTurnEnd(departing, fromMs),
            },
          };
        }
        finishingGhost.value = true;
        fadeMs = Math.min(TIME_RECEDE_MS - fromMs, PAUSE_TURN_MS);
        cancelAnimation(ghostT);
        ghostT.value = withTiming(1, { duration: fadeMs, ...LINEAR });
      }
      if (paused && shown.value && appear.value < 1 && pauseArrivalT.value === 0) {
        pauseArrivalT.value = withTiming(1, { duration: fadeMs, ...LINEAR });
      }
      clockPaused.value = paused;
      controlsDarkening.value = withTiming(paused ? 0 : 1, { duration: 250, ...LINEAR });
      for (const [name, phase] of Object.entries(phases)) {
        if (name !== 'ghost' || !finishingGhost.value) runPhase(phase, paused);
      }
      if (paused) {
        heldLift.value = timeLift.value;
        liftT.value = 0;
      } else {
        runPhase([liftT, LIFT_RESUME_MS], false);
      }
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
  }, [
    appear, clockPaused, controlsDarkening, finishingGhost, flip, focusFrom, ghostFrom, ghostT, handoff, handoffT, heldLift, liftT,
    pauseArrivalT, pauseTurn, pauseTurnT, phases, remaining, restingFrom, shown, tickFlip, timeLift,
  ]);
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
