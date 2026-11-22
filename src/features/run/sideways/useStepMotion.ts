import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { Easing, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnUI } from 'react-native-worklets';

import type { Step } from '@/src/features/routines/types';

import { GLIDE_EASING } from './bezier';
import { LIFT, type Scene } from './runScene';
import { planMove, restingMove, STEP_MOVE_MS, type LabelPlace, type MoveState } from './stepMoves';

const LIFT_MOVE = { duration: 500, easing: GLIDE_EASING };

/** How high step `k` sits: everything above its reps rises while they wait for a ✓. */
function liftOf(steps: readonly Step[], confirmed: Record<number, boolean>, k: number) {
  return steps[k]?.targetReps != null && !confirmed[k] ? -LIFT : 0;
}

/**
 * The step's words and every step's line, moving between steps on the UI
 * thread (planMove and its poses), and the lift. A step change starts with
 * `prepare` (JS thread: the lift it arrives at) and `start` (a worklet).
 */
export function useStepMotion({
  scenes,
  steps,
  index,
  confirmed,
}: {
  scenes: Scene[];
  steps: readonly Step[];
  index: number;
  confirmed: Record<number, boolean>;
}) {
  const scenesSV = useSharedValue<Scene[]>(scenes);
  useLayoutEffect(() => {
    scenesSV.value = scenes;
  }, [scenes, scenesSV]);
  const move = useSharedValue(restingMove(index));
  const moveT = useSharedValue(1);
  const lift = useSharedValue(liftOf(steps, confirmed, index));
  const state = useMemo<MoveState>(() => ({ scenes: scenesSV, move, t: moveT, lift }), [lift, move, moveT, scenesSV]);

  // How high the screen's step sits, as last set (by a move, or by confirming).
  const liftTarget = useRef(liftOf(steps, confirmed, index));
  const confirmedRef = useRef(confirmed);
  confirmedRef.current = confirmed;
  /** The lift step `k` arrives at (JS thread; a move about to start takes it). */
  const prepare = (k: number) => {
    const to = liftOf(steps, confirmedRef.current, k);
    liftTarget.current = to;
    return to;
  };

  /** Starts the words, lines and lift moving from step `from` to step `to`. */
  const start = useMemo(
    () => (from: number, to: number, carries: boolean, cardName: LabelPlace | null, liftTo: number) => {
      'worklet';
      move.value = planMove(scenesSV.value, from, to, move.value, moveT.value, carries, cardName);
      moveT.value = 0;
      moveT.value = withTiming(1, { duration: STEP_MOVE_MS, easing: Easing.linear });
      lift.value = withTiming(liftTo, LIFT_MOVE);
    },
    [lift, move, moveT, scenesSV],
  );

  // Confirming or reopening the reps lowers or raises everything above them.
  const waitingForReps = liftOf(steps, confirmed, index) !== 0;
  useEffect(() => {
    const to = waitingForReps ? -LIFT : 0;
    if (liftTarget.current === to) return;
    liftTarget.current = to;
    scheduleOnUI(() => {
      'worklet';
      lift.value = withTiming(to, LIFT_MOVE);
    });
  }, [lift, waitingForReps]);

  return { state, lift, waitingForReps, prepare, start };
}
