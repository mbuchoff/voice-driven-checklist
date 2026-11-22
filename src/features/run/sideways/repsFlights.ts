import { useLayoutEffect, useRef, useState } from 'react';
import type { LayoutRectangle, View } from 'react-native';
import {
  Easing,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
  type DerivedValue,
  type SharedValue,
  type WithTimingConfig,
} from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { GLIDE } from './bezier';
import { clamp01, lerp } from './motionMath';
import { LABEL_SIZE } from './RepsDial';
import { CHECK_CIRCLE, CHECK_TICK, COUNT_SIZE, DIAL_LINE_HEIGHT, DIAL_LINE_WIDTH, DIAL_WIDTH, PICKED_SIZE } from './repsLine';
import { landing, repsToCorner, type LabelPlace, type MoveState, type RepsPose } from './stepMoves';

/** Confirming or reopening a count: its flights (560 ms). */
const FLY_MS = 560;
/** Where the dial's picked number and its ✓ sit from the line's top centre, in em. */
const NUMBER_X = -DIAL_LINE_WIDTH / 2 + DIAL_WIDTH / 2;
const CHECK_X = DIAL_LINE_WIDTH / 2 - CHECK_CIRCLE / 2;
const LINE_Y = DIAL_LINE_HEIGHT / 2;
/** A word that isn't flying (the same array each time, so nothing is sent). */
const STILL = [{ translateX: 0 }, { translateY: 0 }, { scale: 1 }];

/**
 * Animates `value` from `from` to `to`, starting once the flight's views
 * have been drawn (the task runs on the UI thread after the mount, waits out
 * the next frame, and starts on the frame after): started earlier, the slow
 * first draw would show as a jump.
 */
function timingAfterMount(value: SharedValue<number>, from: number, to: number, config: WithTimingConfig, onDone: () => void) {
  value.value = from;
  scheduleOnUI(() => {
    'worklet';
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        value.value = withTiming(to, config, (finished) => {
          if (finished) scheduleOnRN(onDone);
        });
      });
    });
  });
}

/** The confirmed reps' parts (pill, number, tick), as measured where they sit. */
export type CountParts = { pill: LayoutRectangle; number?: LayoutRectangle; check?: LayoutRectangle };

/**
 * Confirming a step's count flies the dial's picked number into the count
 * and its ✓ into the count's small tick, while the dial fades and the count
 * gathers around them; reopening flies them back. Arriving at a step doesn't
 * fly. Positions are from the reps' top centre (`half` is half their width).
 */
export function useConfirmFlight({ stepIndex, confirmed, em, half }: { stepIndex: number; confirmed: boolean; em: number; half: number }) {
  const [flight, setFlight] = useState<'accept' | 'reopen' | null>(null);
  const progress = useSharedValue(1);
  const shownRef = useRef({ stepIndex, confirmed });
  const [count, setCount] = useState<{ numberX: number; numberY: number; checkX: number; checkY: number } | null>(null);

  useLayoutEffect(() => {
    const was = shownRef.current;
    shownRef.current = { stepIndex, confirmed };
    if (was.stepIndex !== stepIndex || was.confirmed === confirmed) return;
    setFlight(confirmed ? 'accept' : 'reopen');
    timingAfterMount(progress, 0, 1, { duration: FLY_MS, easing: Easing.linear }, () => setFlight(null));
  }, [confirmed, progress, stepIndex]);

  /** Where the count's number and tick sit (from the count measured out of sight). */
  const onCountParts = ({ pill, number, check }: CountParts) => {
    if (!number || !check) return;
    const left = pill.x - half;
    setCount({
      numberX: left + number.x + number.width / 2,
      numberY: pill.y + number.y + number.height / 2,
      checkX: left + check.x + check.width / 2,
      checkY: pill.y + check.y + check.height / 2,
    });
  };

  // Where the number and the ✓ fly between (centres).
  const dialNumber = { x: NUMBER_X * em, y: LINE_Y * em, size: PICKED_SIZE * em };
  const dialCheck = { x: CHECK_X * em, y: LINE_Y * em, icon: CHECK_TICK * em };
  const countNumber = count ? { x: count.numberX, y: count.numberY, size: COUNT_SIZE * em } : null;
  const countCheck = count ? { x: count.checkX, y: count.checkY, icon: em } : null;

  // The dial fading where it was, and the count gathering around the flown number.
  const dialGhost = useAnimatedStyle(() => {
    const t = Math.min(1, progress.value / 0.6);
    const e = 1 - Math.pow(1 - t, 2);
    return { opacity: 1 - e, transform: [{ scale: 1 - 0.1 * e }] };
  });
  const countRest = useAnimatedStyle(() => {
    if (flight !== 'accept') return { opacity: 1, transform: [{ translateX: 0 }] };
    const e = GLIDE(clamp01((progress.value - 0.45) / 0.6));
    return { opacity: e, transform: [{ translateX: -6 * (1 - e) }] };
  });
  const countGhost = useAnimatedStyle(() => {
    const t = Math.min(1, progress.value / 0.45);
    const e = t * t;
    return { opacity: 1 - e, transform: [{ translateX: 8 * e }] };
  });
  const dialIn = useAnimatedStyle(() => {
    if (flight !== 'reopen') return { opacity: 1, transform: [{ scale: 1 }] };
    const e = GLIDE(clamp01((progress.value - 0.3) / 0.7));
    return { opacity: e, transform: [{ scale: 0.92 + 0.08 * e }] };
  });
  const labelIn = useAnimatedStyle(() => {
    if (flight !== 'reopen') return { opacity: 1 };
    return { opacity: clamp01((progress.value - 0.4) / 0.6) };
  });
  const numberFlight = useAnimatedStyle(() => {
    if (!flight || !countNumber) return { opacity: 0 };
    const e = GLIDE(progress.value);
    const a = flight === 'accept' ? dialNumber : countNumber;
    const b = flight === 'accept' ? countNumber : dialNumber;
    return { opacity: 1, transform: [{ translateX: lerp(a.x, b.x, e) }, { translateY: lerp(a.y, b.y, e) }, { scale: lerp(a.size, b.size, e) / b.size }] };
  });
  const checkFlight = useAnimatedStyle(() => {
    if (!flight || !countCheck) return { opacity: 0 };
    const e = GLIDE(progress.value);
    const toSmall = flight === 'accept' ? e : 1 - e;
    return {
      opacity: 1,
      transform: [
        { translateX: lerp(dialCheck.x, countCheck.x, toSmall) },
        { translateY: lerp(dialCheck.y, countCheck.y, toSmall) },
        { scale: lerp(1, countCheck.icon / dialCheck.icon, toSmall) },
      ],
    };
  });
  // The ✓'s circle and white tick fade as it becomes the count's small tick.
  const checkCircle = useAnimatedStyle(() => {
    const e = GLIDE(progress.value);
    return { opacity: 1 - (flight === 'accept' ? e : 1 - e) };
  });

  return {
    flight,
    onCountParts,
    styles: { dialGhost, countRest, countGhost, dialIn, labelIn, numberFlight, checkFlight, checkCircle },
  };
}

/**
 * Going on with a step's reps not confirmed: its dial goes as the corner
 * card (CornerCard), the "reps" under the dial flies into the card's label,
 * and the rest of the label (and the haze) fades where it is.
 */
export function useCornerFlight({
  state,
  stepIndex,
  place,
  cardReps,
  half,
  em,
}: {
  state: MoveState;
  stepIndex: number;
  /** Where the reps are drawn this frame. */
  place: DerivedValue<RepsPose | null>;
  /** Where the corner card's "reps" sits (stage coordinates), once measured. */
  cardReps: LabelPlace | null;
  half: number;
  em: number;
}) {
  const toCorner = useDerivedValue(() => repsToCorner(state.move.value, state.t.value, stepIndex));
  // Where the label's "reps" sits in the reps' block (measured).
  const blockRef = useRef<View>(null);
  const repsRef = useRef<View>(null);
  const [repsRest, setRepsRest] = useState<{ cx: number; cy: number } | null>(null);
  const measureReps = () => {
    const block = blockRef.current;
    if (!block) return;
    repsRef.current?.measureLayout(block, (x, y, width, height) => setRepsRest({ cx: x + width / 2, cy: y + height / 2 }));
  };

  const dialToCorner = useAnimatedStyle(() => ({ opacity: toCorner.value == null ? 1 : 0 }));
  const restToCorner = useAnimatedStyle(() => {
    if (toCorner.value == null) return { opacity: 1 };
    return { opacity: Math.max(0, 1 - state.t.value / 0.35) };
  });
  const repsFlight = useAnimatedStyle(() => {
    const e = toCorner.value;
    if (e == null) return { opacity: 1, transform: STILL };
    const t = state.t.value;
    const pose = place.value;
    if (!pose || !cardReps || !repsRest) return { opacity: Math.max(0, 1 - t / 0.35), transform: STILL };
    // The card's "reps", in the block's own (unscaled) coordinates.
    const s = pose.scale;
    const dx = half + (cardReps.left + cardReps.width / 2 - pose.cx) / s - repsRest.cx;
    const dy = (cardReps.cy - pose.top) / s - repsRest.cy;
    const size = cardReps.height / (LABEL_SIZE * em * s);
    return { opacity: landing(t), transform: [{ translateX: dx * e }, { translateY: dy * e }, { scale: lerp(1, size, e) }] };
  });

  return { blockRef, repsRef, measureReps, styles: { dialToCorner, restToCorner, repsFlight } };
}
