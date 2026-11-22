import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { Easing, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnUI } from 'react-native-worklets';

import type { Step } from '@/src/features/routines/types';

import { GLIDE_EASING } from './bezier';
import { LIFT, type Scene } from './runScene';
import { planMove, restingMove, STEP_MOVE_MS, type LabelPlace, type MoveState } from './stepMoves';

const LIFT_MOVE = { duration: 500, easing: GLIDE_EASING };

/** How a step change moves the words, lines and lift (see useStepMotion's prepare). */
export type StepPlan = { from: number; to: number; carries: boolean; liftTo: number; cardName: LabelPlace | null };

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
  /**
   * A move from step `from` to step `to` (JS thread): the lift it arrives at,
   * and where a carried step's name lands in its corner card's label (`card`,
   * stage coordinates), less that lift, which the words keep.
   */
  const prepare = (from: number, to: number, carries: boolean, card: LabelPlace | null): StepPlan => {
    const liftTo = liftOf(steps, confirmedRef.current, to);
    liftTarget.current = liftTo;
    return { from, to, carries, liftTo, cardName: card ? { ...card, cy: card.cy - liftTo } : null };
  };

  /** Starts the words, lines and lift moving. */
  const start = useMemo(
    () => (plan: StepPlan) => {
      'worklet';
      move.value = planMove(scenesSV.value, plan.from, plan.to, move.value, moveT.value, plan.carries, plan.cardName);
      moveT.value = 0;
      moveT.value = withTiming(1, { duration: STEP_MOVE_MS, easing: Easing.linear });
      lift.value = withTiming(plan.liftTo, LIFT_MOVE);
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
