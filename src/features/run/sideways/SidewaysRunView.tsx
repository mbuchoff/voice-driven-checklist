import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { PixelRatio, Text, View, useWindowDimensions } from 'react-native';
import { Easing, useDerivedValue, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { scheduleOnUI } from 'react-native-worklets';

import type { Step } from '@/src/features/routines/types';
import { formatTimerWords } from '@/src/features/routines/timerFormat';

import type { RunStatus } from '../types';
import type { StepCountdown } from '../useStepCountdown';
import { EASE_IN_OUT, GLIDE } from './bezier';
import { AlarmGlow, MicButton, RunBackground, setButtonMotion, SideButtons, VoiceCard, type MicState } from './RunChrome';
import { RUN_COLORS } from './runColors';
import { RUN_FONT, useRunFonts } from './runFonts';
import { arcFlickerOpacity, ALARM_RED, digitFlipPlan, formatClock, mixColor, runningOut, secondPop, TIME_BLUR, TIME_WEIGHT, TIME_WIDTH } from './runningOut';
import { StepCarry, StepReps } from './RunReps';
import { computeScene, LIFT, splitWords, textsToMeasure, type Scene } from './runScene';
import { RunTime } from './RunTime';
import { STEP_MOVE_MS, StepLine, StepWords, type MoveState } from './RunWords';
import { lineIn, planMove, restingMove, type CardLabel, type LabelPlace } from './stepMoves';
import { measureKey, TextMeasurer } from './TextMeasurer';
import type { FlipState, GhostState, RippleState, TimeFrame, TimeLook } from './timeDrawing';
import { TIME_GLYPH_SIZE } from './timeMetrics';
import { pingPong, useRunClock, WAVE_MS } from './useRunClock';

/** Between two timed steps (or on a restart) the digits flip over 900 ms and the arc refills. */
const FLIP_MS = 900;
const RECEDE_MS = 520;
const CALM_MS = 450;
const LIFT_MOVE = { duration: 500, easing: Easing.bezier(0.22, 0.75, 0.2, 1) };
const GLIDE_MOVE = { duration: STEP_MOVE_MS, easing: Easing.bezier(0.22, 0.75, 0.2, 1) };

export type SidewaysRunViewProps = {
  title: string;
  steps: readonly Step[];
  index: number;
  arrival: number;
  status: RunStatus;
  voiceAvailable: boolean;
  playbackAvailable: boolean;
  paused: boolean;
  countdown: StepCountdown | null;
  reps: Record<number, number>;
  confirmed: Record<number, boolean>;
  carryIndex: number | null;
  previous: 'restart' | 'back' | 'none';
  scheme: 'light' | 'dark';
  /** TalkBack is on: the time's label follows it to the second. */
  talkBack: boolean;
  /** Today's hold-to-stop control, at the top-left. */
  stopControl: ReactNode;
  /** While the ✕ is held, its "Keep holding" takes the title's place. */
  holdingStop: boolean;
  /**
   * Filled in by the view: starts the move to a step (or a timer restart, the
   * same step) at once, on the UI thread, before the run's state catches up.
   */
  moveRef?: MutableRefObject<((to: number) => void) | null>;
  onNext: () => void;
  onPause: () => void;
  onPrevious: () => void;
  onSetReps: (index: number, reps: number) => void;
  onConfirm: (index: number) => void;
  onReopen: (index: number) => void;
};

/**
 * The sideways run screen (Run Round 14): the step and its time in the
 * middle, the steps before and after it faint above and below, Next, Pause
 * and Previous on the right, and the top bar across.
 *
 * Every step's layout is worked out up front and its words and line stay
 * mounted, so moving between steps creates no view: a press starts the
 * motion on the UI thread at once (moveRef), and React catches up after.
 */
export function SidewaysRunView(props: SidewaysRunViewProps) {
  const { steps, index, arrival, countdown, paused, scheme } = props;
  const colors = RUN_COLORS[scheme];
  const fontsReady = useRunFonts();
  const window = useWindowDimensions();
  // Away from a camera cutout on either side (none outside a safe-area provider).
  const insets = useContext(SafeAreaInsetsContext) ?? { left: 0, right: 0, top: 0, bottom: 0 };
  const stageLeft = insets.left;
  const width = window.width - insets.left - insets.right;
  const height = window.height;
  const clock = useRunClock();
  const [widths, setWidths] = useState<Record<string, number> | null>(null);
  const [repsEm, setRepsEm] = useState<number | null>(null);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const step = steps[index];
  const timed = !!step.timerSeconds;

  // Every step's layout. Until the words are measured, they're laid out from a guess and kept hidden.
  const measured = !!widths && fontsReady;
  const guessed = useMemo(() => guessWidths(steps), [steps]);
  const scenes = useMemo(
    () => steps.map((_, stepIndex) => computeScene({ width, height, steps, stepIndex, widths: widths ?? guessed, repsEmHeight: repsEm })),
    [guessed, height, repsEm, steps, width, widths],
  );
  const scene = scenes[index];

  // ---- Moves between steps, on the UI thread.
  const scenesSV = useSharedValue<Scene[]>(scenes);
  useLayoutEffect(() => {
    scenesSV.value = scenes;
  }, [scenes, scenesSV]);
  const move = useSharedValue(restingMove(index));
  const moveT = useSharedValue(1);
  const waitingForReps = step.targetReps != null && !props.confirmed[index];
  const lift = useSharedValue(waitingForReps ? -LIFT : 0);
  const moveState = useMemo<MoveState>(() => ({ scenes: scenesSV, move, t: moveT, lift }), [lift, move, moveT, scenesSV]);

  // ---- The time.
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
  const rippleColor = useSharedValue(colors.accent);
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
    const mixNum = (a: number, b: number) => a + (b - a) * e;
    return {
      ...next,
      color: mixColor(from.color, next.color, 1 - e),
      arcColor: mixColor(from.arcColor, next.arcColor, 1 - e),
      blur: mixNum(from.blur, next.blur),
      width: mixNum(from.width, next.width),
      weight: Math.round(mixNum(from.weight, next.weight)),
      arcOpacity: mixNum(from.arcOpacity, next.arcOpacity),
      glow: mixNum(from.glow, next.glow),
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
  const drawing = useMemo(
    () => ({ shown, frame, lift, text, flip, flipT, closing, closingWidth, fraction, look, appear, ghost, ghostT, ripples, now: clock.now, rippleColor }),
    [appear, clock.now, closing, closingWidth, flip, flipT, fraction, frame, ghost, ghostT, lift, look, ripples, rippleColor, shown, text],
  );

  // Where the time sits for the step on screen, set straight away (first
  // placement, or the screen's size changed).
  const shownIndex = useRef(index);
  useLayoutEffect(() => {
    const time = scenes[shownIndex.current]?.time;
    if (!time) return;
    const x = stageLeft + time.cx + scenes[shownIndex.current].unit.left;
    scheduleOnUI(() => {
      'worklet';
      frameX.value = x;
      frameY.value = time.cy;
      frameSize.value = time.fontSize;
      frameScale.value = time.scale;
      if (!shown.value && timedSV.value) shown.value = true;
    });
  }, [frameScale, frameSize, frameX, frameY, scenes, shown, stageLeft, timedSV]);

  // Next's and Pause's looks: set off with a move (at the press), or here if the step changes another way.
  const grow = useSharedValue(timed ? 1 : 2.2);
  const calm = useSharedValue(timed ? 1 : 0);
  const pauseRoom = useSharedValue(timed ? 1 : 0);
  const pauseFade = useSharedValue(timed ? 1 : 0);
  const buttonsTimed = useRef(timed);
  const buttonMotion = useMemo(() => ({ grow, calm, pauseRoom, pauseFade }), [calm, grow, pauseFade, pauseRoom]);
  useEffect(() => {
    if (buttonsTimed.current === timed) return;
    buttonsTimed.current = timed;
    scheduleOnUI(() => {
      'worklet';
      setButtonMotion(buttonMotion, timed, true);
    });
  }, [buttonMotion, timed]);
  const buttonsRect = useMemo(() => ({ ...scene.buttons, left: stageLeft + scene.buttons.left }), [scene.buttons, stageLeft]);

  // ---- Where each corner card's label sits (measured by the card), for the
  // step name and "reps" that fly into it.
  const [cardLabels, setCardLabels] = useState<Record<number, CardLabel>>({});
  const cardLabelsRef = useRef(cardLabels);
  cardLabelsRef.current = cardLabels;
  const onCardLabel = useCallback((k: number, label: CardLabel) => {
    setCardLabels((was) => (sameLabel(was[k], label) ? was : { ...was, [k]: label }));
  }, []);
  const stageLeft0 = stageLeft + scene.unit.left;
  const stageTop0 = scene.unit.top;
  // Each card's "reps" in stage coordinates (the same object until it moves, so the reps aren't re-rendered).
  const cardRepsByStep = useMemo(() => {
    const out: Record<number, LabelPlace> = {};
    for (const [k, label] of Object.entries(cardLabels)) {
      out[Number(k)] = { ...label.reps, left: label.reps.left - stageLeft0, cy: label.reps.cy - stageTop0 };
    }
    return out;
  }, [cardLabels, stageLeft0, stageTop0]);

  // ---- Starting a move: the words, lines, lift and time all set off at once.
  const shownText = useRef(countdown ? formatClock(countdown.remainingSeconds) : '');
  /** Until when (Date.now()) the digits are flipping; ticks don't touch the arc meanwhile. */
  const flipping = useRef(0);
  const arrivalRef = useRef(arrival);
  arrivalRef.current = arrival;
  const begunArrival = useRef(arrival);
  const confirmedRef = useRef(props.confirmed);
  confirmedRef.current = props.confirmed;
  const liftTarget = useRef(waitingForReps ? -LIFT : 0);
  const scenesRef = useRef(scenes);
  scenesRef.current = scenes;
  // Everything here is plain arithmetic on the JS thread; every shared value
  // is read and written in one UI-thread task (a JS-thread read of a shared
  // value waits for the busy UI thread, which delayed the motion).
  const beginMove = useCallback(
    (to: number) => {
      const from = shownIndex.current;
      shownIndex.current = to;
      begunArrival.current = arrivalRef.current + 1;
      const target = steps[to];
      const wasTimed = !!steps[from]?.timerSeconds;
      const isTimed = !!target.timerSeconds;
      const full = isTimed ? formatClock(target.timerSeconds!) : '';
      const toScene = scenesRef.current[to];
      const time = toScene?.time ?? null;
      const liftTo = target.targetReps != null && !confirmedRef.current[to] ? -LIFT : 0;
      buttonsTimed.current = isTimed;
      // Going on from a step whose reps aren't confirmed: they fly to the corner.
      const carries = to > from && steps[from]?.targetReps != null && !confirmedRef.current[from];
      liftTarget.current = liftTo;
      const mode = isTimed && wasTimed ? 'flip' : isTimed ? 'appear' : wasTimed ? 'recede' : 'none';
      const plan = mode === 'flip' ? { slots: digitFlipPlan(shownText.current, full, FLIP_MS) } : null;
      const was = shownText.current;
      shownText.current = full;
      flipping.current = mode === 'flip' ? Date.now() + FLIP_MS : 0;
      const x = time ? stageLeft + toScene.unit.left + time.cx : 0;
      const remainingTo = (target.timerSeconds ?? 0) * 1000;
      // Carried reps take the step's name with them, into the card's label
      // (stage coordinates, less the lift the words end the move with).
      const label = carries ? cardLabelsRef.current[from] : undefined;
      const cardName = label
        ? {
            ...label.name,
            left: label.name.left - stageLeft - toScene.unit.left,
            cy: label.name.cy - toScene.unit.top - liftTo,
          }
        : null;
      scheduleOnUI(() => {
        'worklet';
        // The words and lines.
        move.value = planMove(scenesSV.value, from, to, move.value, moveT.value, carries, cardName);
        moveT.value = 0;
        moveT.value = withTiming(1, { duration: STEP_MOVE_MS, easing: Easing.linear });
        lift.value = withTiming(liftTo, LIFT_MOVE);
        if (isTimed !== wasTimed) setButtonMotion(buttonMotion, isTimed, true);
        // The time: flip between two times, arrive, or recede; and calm down from the last seconds.
        if (mode === 'recede') {
          ghost.value = { text: was, fraction: fraction.value, frame: frame.value, look: look.value };
          ghostT.value = 0;
          shown.value = false;
          flip.value = null;
        }
        calmFrom.value = look.value;
        calmT.value = 0;
        calmT.value = withTiming(1, { duration: CALM_MS, easing: Easing.linear });
        pop.value = 1;
        timedSV.value = isTimed;
        alarm.value = 0;
        clock.waveMs.value = WAVE_MS;
        remaining.value = remainingTo;
        swellOn.value = 1;
        if (time) {
          if (mode === 'flip') {
            frameX.value = withTiming(x, GLIDE_MOVE);
            frameY.value = withTiming(time.cy, GLIDE_MOVE);
            frameSize.value = withTiming(time.fontSize, GLIDE_MOVE);
            frameScale.value = withTiming(time.scale, GLIDE_MOVE);
          } else {
            frameX.value = x;
            frameY.value = time.cy;
            frameSize.value = time.fontSize;
            frameScale.value = time.scale;
          }
          shown.value = true;
        }
        if (mode === 'flip') {
          flip.value = plan;
          text.value = full;
          flipT.value = 0;
          flipT.value = withTiming(FLIP_MS, { duration: FLIP_MS, easing: Easing.linear }, (finished) => {
            if (finished) flip.value = null;
          });
          fraction.value = withTiming(1, { duration: FLIP_MS, easing: Easing.out(Easing.cubic) });
        } else if (mode === 'appear') {
          flip.value = null;
          text.value = full;
          fraction.value = 1;
          appear.value = 0;
          appear.value = withDelay(120, withTiming(1, { duration: RECEDE_MS, easing: Easing.linear }));
        } else if (mode === 'recede') {
          ghostT.value = withTiming(1, { duration: RECEDE_MS, easing: Easing.linear }, (finished) => {
            if (finished) ghost.value = null;
          });
        }
      });
    },
    [alarm, appear, buttonMotion, calmFrom, calmT, clock.waveMs, flip, flipT, fraction, frame, frameScale, frameSize, frameX, frameY, ghost, ghostT, lift, look, move, moveT, pop, remaining, scenesSV, shown, stageLeft, steps, swellOn, text, timedSV],
  );
  useLayoutEffect(() => {
    if (props.moveRef) props.moveRef.current = beginMove;
  }, [beginMove, props.moveRef]);
  // An arrival a press didn't start (the run moved on its own way) starts its move here.
  const lastArrival = useRef(arrival);
  useLayoutEffect(() => {
    if (lastArrival.current === arrival) return;
    lastArrival.current = arrival;
    if (begunArrival.current !== arrival) {
      beginMove(index);
      begunArrival.current = arrival;
    }
  }, [arrival, beginMove, index]);

  // Confirming or reopening the reps lowers or raises everything above them.
  useEffect(() => {
    const to = waitingForReps ? -LIFT : 0;
    if (liftTarget.current === to) return;
    liftTarget.current = to;
    scheduleOnUI(() => {
      'worklet';
      lift.value = withTiming(to, LIFT_MOVE);
    });
  }, [lift, waitingForReps]);

  // Each tick of the countdown: the digits, the arc, the last seconds' pops and ripples.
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
    const calm = newSecond && !(lastSeconds);
    const popNow = lastSeconds ? secondPop(remainingSeconds, out.stepped) : null;
    const fill = ms / 1000 / totalSeconds;
    // Applied on the UI thread, where reading the shared values costs nothing.
    scheduleOnUI(() => {
      'worklet';
      remaining.value = paused ? ms : withTiming(Math.max(0, ms - 250), { duration: 250, easing: Easing.linear });
      if (!isFlipping) fraction.value = withTiming(fill, { duration: 350, easing: Easing.linear });
      if (closeRoom) {
        closingWidth.value = 0.7217 - 0.015;
        closing.value = 0;
        closing.value = withTiming(1, { duration: 400, easing: Easing.linear });
      }
      if (newText != null) text.value = newText;
      if (lastSeconds) {
        alarm.value = out.stepped;
        clock.beatMs.value = out.beatMs;
        clock.waveMs.value = 2 * out.beatMs;
        if (swellOn.value === 1) swellOn.value = withTiming(0, { duration: 350, easing: Easing.bezier(0.22, 0.75, 0.2, 1) });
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
      calmFrom.value = look.value;
      calmT.value = 0;
      calmT.value = withTiming(1, { duration: CALM_MS, easing: Easing.linear });
      swellOn.value = withTiming(paused ? 0 : 1, { duration: 350 });
      if (paused) alarm.value = 0;
    });
  }, [alarm, calmFrom, calmT, look, paused, swellOn]);

  // Stable handlers, so the reps aren't re-rendered on every countdown tick.
  const { onSetReps: setReps, onConfirm: confirm, onReopen: reopen } = props;
  const onSetReps = useCallback((k: number, n: number) => setReps(k, n), [setReps]);
  const onConfirm = useCallback((k: number) => confirm(k), [confirm]);
  const onReopen = useCallback((k: number) => reopen(k), [reopen]);
  const onRepsEm = useCallback((h: number) => setRepsEm((was) => (was != null && Math.abs(was - h) < 0.01 ? was : h)), []);

  // ---- Measuring text first.
  const measure = useMemo(() => textsToMeasure(steps), [steps]);
  const measurer = fontsReady ? <TextMeasurer texts={measure} onMeasured={setWidths} /> : null;
  const wordSets = useMemo(() => steps.map((s) => splitWords(s.text)), [steps]);

  // Text is drawn only once Roboto Flex has loaded: Android keeps a text's
  // first measurement, and one taken in the fallback font cuts it off later.
  if (!fontsReady) return <View style={{ flex: 1, backgroundColor: colors.background2 }} testID="run-sideways" />;

  const unit = scene.unit;
  const left = stageLeft + unit.left;
  const micState: MicState = !props.voiceAvailable ? 'off' : props.status === 'speaking' ? 'speaking' : 'listening';

  return (
    <View style={{ flex: 1, backgroundColor: colors.background2 }} testID="run-sideways">
      <RunBackground width={window.width} height={height} colors={colors} />
      <AlarmGlow width={window.width} height={height} clock={clock} alarm={alarm} />
      {measurer}
      <View style={{ position: 'absolute', left: 0, top: 0, width: window.width, height, opacity: measured ? 1 : 0 }} pointerEvents="box-none">

      {/* Every step's line (the one above the current step, and the list below), under the time. */}
      <View
        pointerEvents="none"
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
        style={{ position: 'absolute', left, top: unit.top, width: unit.width, height: unit.height }}
      >
        {steps.map((s, k) => (
          <StepLine key={k} step={k} text={s.text} blur={lineIn(scene, k)?.blur ?? 0} state={moveState} color={colors.text} />
        ))}
      </View>

      <RunTime drawing={drawing} width={window.width} height={height} glyphPixels={glyphPixels} />

      {/* Every step's words, mounted once. */}
      <View
        pointerEvents="none"
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
        style={{ position: 'absolute', left, top: unit.top, width: unit.width, height: unit.height }}
      >
        {steps.map((s, k) =>
          wordSets[k] ? (
            <StepWords
              key={k}
              step={k}
              words={wordSets[k]}
              rects={scenes[k].words}
              wave={s.timerSeconds ? 0.2 : 1}
              state={moveState}
              clock={clock}
              color={colors.text}
            />
          ) : null,
        )}
      </View>

      {/* What TalkBack reads: the step, and the time left. */}
      <View
        testID={`run-step-${index}`}
        accessible
        accessibilityLabel={step.text}
        style={{ position: 'absolute', left: left + scene.stepBox.left, top: scene.stepBox.top - LIFT * (waitingForReps ? 1 : 0), width: scene.stepBox.width, height: scene.stepBox.height }}
      />
      {scene.time && countdown ? (
        <View
          testID="run-countdown"
          accessible
          // Rewritten every second only for TalkBack: each change is a React
          // commit, and every commit re-applies all the animated views' props.
          accessibilityLabel={props.talkBack ? `${formatTimerWords(countdown.remainingSeconds)} left` : 'Time left'}
          style={{
            position: 'absolute',
            left: left + scene.time.cx - 120,
            top: scene.time.cy - 60,
            width: 240,
            height: 120,
          }}
        />
      ) : null}

      {/* Every step's reps and corner card stay mounted, so a step change creates no view (it would hold up React's update, and with it the motion). */}
      <View pointerEvents="box-none" style={{ position: 'absolute', left, top: unit.top, width: unit.width, height: unit.height }}>
        {steps.map((s, k) =>
          s.targetReps != null ? (
            <StepReps
              key={k}
              stepIndex={k}
              stepText={s.text}
              value={props.reps[k] ?? s.targetReps}
              target={s.targetReps}
              confirmed={!!props.confirmed[k]}
              unitWidth={unit.width}
              colors={colors}
              state={moveState}
              onChange={onSetReps}
              onConfirm={onConfirm}
              onReopen={onReopen}
              onEmHeight={onRepsEm}
              active={k === index}
              cardReps={cardRepsByStep[k] ?? null}
            />
          ) : null,
        )}
      </View>
      {steps.map((s, k) =>
        s.targetReps != null ? (
          <StepCarry
            key={k}
            stepIndex={k}
            stepText={s.text}
            value={props.reps[k] ?? s.targetReps}
            target={s.targetReps}
            confirmed={!!props.confirmed[k]}
            unitLeft={left}
            colors={colors}
            state={moveState}
            onChange={onSetReps}
            onConfirm={onConfirm}
            onLabel={onCardLabel}
            active={k === props.carryIndex}
          />
        ) : null,
      )}

      <SideButtons
        rect={buttonsRect}
        colors={colors}
        motion={buttonMotion}
        timed={timed}
        paused={paused}
        previous={props.previous}
        onNext={props.onNext}
        onPause={props.onPause}
        onPrevious={props.onPrevious}
      />

      <View
        testID="run-header"
        style={{
          position: 'absolute',
          left: stageLeft + scene.top.left,
          top: scene.top.top,
          width: scene.top.width,
          height: scene.top.height,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 14,
        }}
      >
        {props.stopControl}
        {props.holdingStop ? (
          <View style={{ flex: 1 }} />
        ) : (
          <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, fontFamily: RUN_FONT.text750, fontSize: 15, color: colors.text }}>
            {props.title}
          </Text>
        )}
        {/* Two texts side by side: Android mis-measures one text that mixes these fonts and cuts it off. */}
        <View accessible accessibilityLabel={`Step ${index + 1} of ${steps.length}`} style={{ flexDirection: 'row', alignItems: 'baseline' }}>
          <Text style={{ fontFamily: RUN_FONT.text900, fontSize: 18, color: colors.text, fontVariant: ['tabular-nums'] }}>{index + 1}</Text>
          <Text style={{ fontFamily: RUN_FONT.text700, fontSize: 15, color: colors.muted, fontVariant: ['tabular-nums'] }}> of {steps.length}</Text>
        </View>
        <MicButton state={micState} open={voiceOpen} colors={colors} clock={clock} onPress={() => setVoiceOpen((open) => !open)} />
      </View>
      <VoiceCard
        open={voiceOpen}
        state={micState}
        previous={props.previous}
        voiceAvailable={props.voiceAvailable}
        playbackAvailable={props.playbackAvailable}
        colors={colors}
      />
      </View>
    </View>
  );
}

function sameLabel(a: CardLabel | undefined, b: CardLabel) {
  const same = (p: LabelPlace, q: LabelPlace) =>
    Math.abs(p.left - q.left) < 0.5 && Math.abs(p.cy - q.cy) < 0.5 && Math.abs(p.width - q.width) < 0.5 && p.height === q.height;
  return !!a && same(a.name, b.name) && same(a.reps, b.reps);
}

/** A first guess at each word's width (before it's measured): about half its font size per letter. */
function guessWidths(steps: readonly { text: string }[]) {
  const guess: Record<string, number> = {};
  textsToMeasure(steps).forEach(({ text, style }) => {
    guess[measureKey(text, style)] = text.length * style.fontSize * 0.5;
  });
  return guess;
}

