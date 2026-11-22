import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Text, View, useWindowDimensions } from 'react-native';
import {
  Easing,
  useDerivedValue,
  useSharedValue,
  withDelay,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { scheduleOnUI } from 'react-native-worklets';

import { afterFirstDraw } from './startAfterMount';

import type { Step } from '@/src/features/routines/types';
import { formatTimerWords } from '@/src/features/routines/timerFormat';

import type { RunStatus } from '../types';
import type { StepCountdown } from '../useStepCountdown';
import { EASE_IN_OUT, GLIDE } from './bezier';
import { DIAL_HEIGHT } from './RepsDial';
import { Backdrop, MicButton, SideButtons, VoiceCard, type MicState } from './RunChrome';
import { RUN_COLORS } from './runColors';
import { RUN_FONT, useRunFonts } from './runFonts';
import { arcFlickerOpacity, ALARM_RED, digitFlipPlan, formatClock, mixColor, runningOut, secondPop, TIME_BLUR, TIME_WEIGHT, TIME_WIDTH } from './runningOut';
import { CarryCard, CurrentReps } from './RunReps';
import { computeScene, LIFT, planStepChange, splitWords, textsToMeasure, type Scene, type StepChange, type WordRect } from './runScene';
import { RunTime } from './RunTime';
import { GhostText, STEP_MOVE_MS, StepWords } from './RunWords';
import { measureKey, TextMeasurer } from './TextMeasurer';
import type { FlipState, GhostState, RippleState, TimeFrame, TimeLook } from './timeDrawing';
import { pingPong, useRunClock, WAVE_MS } from './useRunClock';

/** Between two timed steps (or on a restart) the digits flip over 900 ms and the arc refills. */
const FLIP_MS = 900;
const RECEDE_MS = 520;
const CALM_MS = 450;
const LIFT_MOVE = { duration: 500, easing: Easing.bezier(0.22, 0.75, 0.2, 1) };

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
  /** Today's hold-to-stop control, at the top-left. */
  stopControl: ReactNode;
  /** While the ✕ is held, its "Keep holding" takes the title's place. */
  holdingStop: boolean;
  onNext: () => void;
  onPause: () => void;
  onPrevious: () => void;
  onSetReps: (index: number, reps: number) => void;
  onConfirm: (index: number) => void;
  onReopen: (index: number) => void;
};

type LeavingWords = {
  key: string;
  words: string[];
  rects: WordRect[];
  to: WordRect[] | null;
  toOpacity: number;
  wave: number;
  fading: boolean;
};

type Flow = {
  arrival: number;
  index: number;
  change: StepChange | null;
  direction: 0 | 1 | -1;
  leaving: LeavingWords[];
  /** The old step two back, leaving upward. */
  previousLeaving: Scene['previous'];
  /** Where the last step's reps were (for gliding and the carried card). */
  repsBefore: Scene['reps'];
  /** Lines waiting for words to land in them. */
  waiting: boolean;
};


/**
 * The sideways run screen (Run Round 14): the step and its time in the
 * middle, the steps before and after it faint above and below, Next, Pause
 * and Previous on the right, and the top bar across.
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
  const timeText = countdown ? formatClock(countdown.remainingSeconds) : null;

  // Until the words are measured, they're laid out from a guess and kept hidden.
  const measured = !!widths && fontsReady;
  const guessed = useMemo(() => guessWidths(steps), [steps]);
  const scene = useMemo(
    () => computeScene({ width, height, steps, stepIndex: index, timeText: timed ? formatClock(step.timerSeconds!) : null, widths: widths ?? guessed, repsEmHeight: repsEm }),
    [guessed, height, index, repsEm, step.timerSeconds, steps, timed, width, widths],
  );

  // ---- Step changes: worked out while rendering the new step, so nothing shows a frame early.
  const lastScene = useRef<Scene | null>(null);
  const currentProgress = useRef<SharedValue<number> | null>(null);
  const [flow, setFlow] = useState<Flow>({ arrival, index, change: null, direction: 0, leaving: [], previousLeaving: null, repsBefore: null, waiting: false });
  if (flow.arrival !== arrival) {
    const before = lastScene.current;
    const direction: 0 | 1 | -1 = index > flow.index ? 1 : index < flow.index ? -1 : 0;
    const change = before && direction !== 0 && before.stepIndex !== scene.stepIndex ? planStepChange(before, scene, direction) : null;
    const leaving: LeavingWords[] = flow.leaving.map((set) => ({ ...set, fading: true }));
    if (before && direction !== 0) {
      // The old step's words leave from exactly where they are now, even mid-flight.
      const p = currentProgress.current?.value ?? 1;
      const flewFrom = flow.change?.arriveFrom;
      const e = GLIDE(p);
      const rects = before.words.map((rest, i) => {
        const from = flewFrom?.[i];
        if (!from || p >= 1) return rest;
        return {
          cx: from.cx + (rest.cx - from.cx) * e,
          cy: from.cy + (rest.cy - from.cy) * e,
          width: rest.width,
          fontSize: rest.fontSize,
          scale: ((from.width * from.scale) / rest.width) + (rest.scale - (from.width * from.scale) / rest.width) * e,
        };
      });
      leaving.push({
        key: `w${flow.arrival}`,
        words: splitWords(steps[before.stepIndex].text),
        rects,
        to: change?.leaveTo ?? null,
        toOpacity: change?.leaveOpacity ?? 0,
        wave: steps[before.stepIndex].timerSeconds ? 0.2 : 1,
        fading: !change?.leaveTo,
      });
    }
    setFlow({
      arrival,
      index,
      change,
      direction,
      leaving,
      previousLeaving: change?.previousLeaves ?? null,
      repsBefore: before?.reps ?? null,
      waiting: !!change?.leaveTo,
    });
  }
  useEffect(() => {
    lastScene.current = scene;
  });
  // Once the old step's words land, the line they landed in shows.
  const dropLeaving = useCallback((key: string) => {
    setFlow((f) => {
      const done = f.leaving.find((set) => set.key === key);
      return { ...f, leaving: f.leaving.filter((set) => set.key !== key), waiting: done && !done.fading ? false : f.waiting };
    });
  }, []);

  // ---- Lift: everything above the reps rises while they wait for a ✓.
  const waitingForReps = step.targetReps != null && !props.confirmed[index];
  const lift = useSharedValue(waitingForReps ? -LIFT : 0);
  useEffect(() => {
    const to = waitingForReps ? -LIFT : 0;
    scheduleOnUI(() => {
      'worklet';
      lift.value = withTiming(to, LIFT_MOVE);
    });
  }, [lift, waitingForReps]);

  // ---- The time.
  // Drawn once it has a place (the first layout), then whenever the step has a timer.
  const shown = useSharedValue(false);
  const text = useSharedValue(timeText ?? '');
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

  // The screen's frame clock: the word wave beats twice as fast as the beat in the last seconds.
  useEffect(() => {
    clock.paused.value = paused;
    pausedSV.value = paused;
  }, [clock.paused, paused, pausedSV]);

  const drawing = useMemo(
    () => ({ shown, frame, lift, text, flip, flipT, closing, closingWidth, fraction, look, appear, ghost, ghostT, ripples, now: clock.now, rippleColor }),
    [appear, clock.now, closing, closingWidth, flip, flipT, fraction, frame, ghost, ghostT, lift, look, ripples, rippleColor, shown, text],
  );

  // Where the time sits: it glides when it moves between two timed steps.
  const lastTime = useRef<Scene['time']>(null);
  useLayoutEffect(() => {
    if (!scene?.time) return;
    const x = stageLeft + scene.unit.left + scene.time.cx;
    const y = scene.time.cy;
    const was = lastTime.current;
    lastTime.current = scene.time;
    if (was && shown.value) {
      const glide = { duration: STEP_MOVE_MS, easing: Easing.bezier(0.22, 0.75, 0.2, 1) };
      frameX.value = withTiming(x, glide);
      frameY.value = withTiming(y, glide);
      frameSize.value = withTiming(scene.time.fontSize, glide);
      frameScale.value = withTiming(scene.time.scale, glide);
    } else {
      frameX.value = x;
      frameY.value = y;
      frameSize.value = scene.time.fontSize;
      frameScale.value = scene.time.scale;
      if (!was) shown.value = true;
    }
  }, [frameScale, frameSize, frameX, frameY, scene, shown, stageLeft]);

  // Arriving at a step (or restarting its timer): flip, appear or recede, and calm down.
  const shownText = useRef(timeText ?? '');
  const lastArrival = useRef(arrival);
  const lastTimed = useRef(timed);
  const lastIndex = useRef(index);
  useLayoutEffect(() => {
    if (lastArrival.current === arrival) return;
    lastArrival.current = arrival;
    const wasTimed = lastTimed.current;
    lastTimed.current = timed;
    lastIndex.current = index;
    // Everything is set to where it starts now; the motion itself starts on
    // the UI thread once the new step's views exist (see startAfterMount).
    calmFrom.value = look.value;
    calmT.value = 0;
    pop.value = 1;
    timedSV.value = timed;
    alarm.value = 0;
    const full = timed ? formatClock(step.timerSeconds!) : '';
    remaining.value = (step.timerSeconds ?? 0) * 1000;
    const mode = timed && wasTimed ? 'flip' : timed ? 'appear' : wasTimed ? 'recede' : 'none';
    if (mode === 'flip') {
      flip.value = { slots: digitFlipPlan(shownText.current, full, FLIP_MS) };
      flipT.value = 0;
      text.value = full;
      shown.value = true;
    } else if (mode === 'appear') {
      flip.value = null;
      text.value = full;
      fraction.value = 1;
      appear.value = 0;
      shown.value = true;
    } else if (mode === 'recede') {
      ghost.value = { text: shownText.current, fraction: fraction.value, frame: frame.value, look: look.value };
      ghostT.value = 0;
      shown.value = false;
      flip.value = null;
    }
    afterFirstDraw(() => {
      'worklet';
      // Ease back out of the running-out look.
      calmT.value = withTiming(1, { duration: CALM_MS, easing: Easing.linear });
      if (mode === 'flip') {
        flipT.value = withTiming(FLIP_MS, { duration: FLIP_MS, easing: Easing.linear }, (finished) => {
          if (finished) flip.value = null;
        });
        fraction.value = withTiming(1, { duration: FLIP_MS, easing: Easing.out(Easing.cubic) });
      } else if (mode === 'appear') {
        appear.value = withDelay(120, withTiming(1, { duration: RECEDE_MS, easing: Easing.linear }));
      } else if (mode === 'recede') {
        ghostT.value = withTiming(1, { duration: RECEDE_MS, easing: Easing.linear }, (finished) => {
          if (finished) ghost.value = null;
        });
      }
    });
    shownText.current = full;
    swellOn.value = 1;
  }, [alarm, appear, arrival, calmFrom, calmT, flip, flipT, fraction, frame, ghost, ghostT, index, look, pop, remaining, shown, step.timerSeconds, swellOn, text, timed, timedSV]);

  // Each tick of the countdown: the digits, the arc, the last seconds' pops and ripples.
  const lastSecond = useRef<number | null>(null);
  const remainingMs = countdown?.remainingMs ?? null;
  const remainingSeconds = countdown?.remainingSeconds ?? null;
  const totalSeconds = countdown?.totalSeconds ?? null;
  useEffect(() => {
    if (remainingMs == null || remainingSeconds == null || !totalSeconds) return;
    const ms = remainingMs;
    remaining.value = paused ? ms : withTiming(Math.max(0, ms - 250), { duration: 250, easing: Easing.linear });
    if (!flip.value) fraction.value = withTiming(ms / 1000 / totalSeconds, { duration: 350, easing: Easing.linear });
    const next = formatClock(remainingSeconds);
    if (next !== shownText.current) {
      const was = shownText.current;
      shownText.current = next;
      if (!flip.value) {
        // A lost digit's room closes instead of the whole time jumping (10:00 → 9:59).
        if (was.length > next.length && /^\d/.test(was)) {
          closingWidth.value = 0.7217 - 0.015;
          closing.value = 0;
          closing.value = withTiming(1, { duration: 400, easing: Easing.linear });
        }
        text.value = next;
      } else {
        text.value = next;
      }
    }
    const second = remainingSeconds;
    if (second !== lastSecond.current) {
      lastSecond.current = second;
      const out = runningOut(ms);
      if (!paused && out.inWindow) {
        alarm.value = out.stepped;
        clock.beatMs.value = out.beatMs;
        clock.waveMs.value = 2 * out.beatMs;
        if (swellOn.value === 1) swellOn.value = withTiming(0, { duration: 350, easing: Easing.bezier(0.22, 0.75, 0.2, 1) });
        const popNow = secondPop(second, out.stepped);
        if (popNow) {
          pop.value = popNow.scale;
          pop.value = withTiming(1, { duration: popNow.durationMs, easing: Easing.bezier(0.2, 0.8, 0.3, 1) });
          if (popNow.ripple) ripples.value = [...ripples.value.filter((r) => clock.now.value - r.start < 800), { to: popNow.ripple, start: clock.now.value }];
        }
      } else {
        alarm.value = 0;
        clock.waveMs.value = WAVE_MS;
      }
    }
  }, [alarm, clock.beatMs, clock.now, clock.waveMs, closing, closingWidth, flip, fraction, paused, pop, remaining, remainingMs, remainingSeconds, ripples, swellOn, text, totalSeconds]);

  // A timer that reaches zero sends out one bigger ripple as the run moves on.
  const prevRemaining = useRef(remainingMs);
  useEffect(() => {
    const was = prevRemaining.current;
    prevRemaining.current = remainingMs;
    if (was != null && was > 0 && remainingMs != null && remainingMs <= 0) {
      ripples.value = [...ripples.value, { to: 2.4, start: clock.now.value }];
    }
  }, [clock.now, remainingMs, ripples]);

  // Pausing or resuming in the last seconds eases the look over, rather than switching.
  const wasPaused = useRef(paused);
  useEffect(() => {
    if (wasPaused.current === paused) return;
    wasPaused.current = paused;
    calmFrom.value = look.value;
    calmT.value = 0;
    calmT.value = withTiming(1, { duration: CALM_MS, easing: Easing.linear });
    swellOn.value = withTiming(paused ? 0 : 1, { duration: 350 });
    if (paused) alarm.value = 0;
  }, [alarm, calmFrom, calmT, look, paused, swellOn]);

  // ---- Measuring text first.
  const measure = useMemo(() => textsToMeasure(steps), [steps]);
  const measurer = fontsReady ? <TextMeasurer texts={measure} onMeasured={setWidths} /> : null;

  // Text is drawn only once Roboto Flex has loaded: Android keeps a text's
  // first measurement, and one taken in the fallback font cuts it off later.
  if (!fontsReady) return <View style={{ flex: 1, backgroundColor: colors.background2 }} testID="run-sideways" />;

  const unit = scene.unit;
  const left = stageLeft + unit.left;
  const micState: MicState = !props.voiceAvailable ? 'off' : props.status === 'speaking' ? 'speaking' : 'listening';
  const change = flow.change;
  const forward = flow.direction > 0;
  const wave = timed ? 0.2 : 1;
  const repsTarget = step.targetReps;
  const carry = props.carryIndex != null ? steps[props.carryIndex] : null;

  return (
    <View style={{ flex: 1, backgroundColor: colors.background2 }} testID="run-sideways">
      <Backdrop width={window.width} height={height} colors={colors} clock={clock} alarm={alarm} />
      {measurer}
      <View style={{ position: 'absolute', left: 0, top: 0, width: window.width, height, opacity: measured ? 1 : 0 }} pointerEvents="box-none">

      {/* The later steps, under everything. */}
      <View pointerEvents="none" style={{ position: 'absolute', left, top: unit.top, width: unit.width, height: unit.height }}>
        {scene.future.map((line, i) => (
          <GhostText
            key={`f${arrival}-${line.stepIndex}`}
            line={line}
            move={change ? (change.futureFrom[i] ? { kind: 'from', line: change.futureFrom[i]! } : i === 0 && change.futureWaits ? null : { kind: 'fadeIn', dy: 20 }) : null}
            hidden={i === 0 && !!change?.futureWaits && flow.waiting}
            lift={lift}
            color={colors.text}
          />
        ))}
      </View>

      <RunTime drawing={drawing} width={window.width} height={height} />

      {/* The step, and the one before it. */}
      <View pointerEvents="none" style={{ position: 'absolute', left, top: unit.top, width: unit.width, height: unit.height }}>
        {flow.previousLeaving ? (
          <GhostText
            key={`pl${arrival}`}
            line={flow.previousLeaving}
            move={{ kind: 'leave' }}
            lift={lift}
            color={colors.text}
            onDone={() => setFlow((f) => ({ ...f, previousLeaving: null }))}
          />
        ) : null}
        {scene.previous ? (
          <GhostText
            key={`p${arrival}`}
            line={scene.previous}
            move={change && !forward && change.previousArrives ? { kind: 'fadeIn', dy: -24 } : null}
            hidden={forward && flow.waiting}
            lift={lift}
            color={colors.text}
          />
        ) : null}
        {flow.leaving.map((set) => (
          <StepWords
            key={set.key}
            words={set.words}
            rects={set.rects}
            flight={{ to: set.to, toOpacity: set.toOpacity }}
            fading={set.fading}
            wave={set.wave}
            clock={clock}
            lift={lift}
            color={colors.text}
            onDone={() => dropLeaving(set.key)}
          />
        ))}
        <StepWords
          key={`w${arrival}`}
          words={splitWords(step.text)}
          rects={scene.words}
          flight={change ? { from: change.arriveFrom, fromOpacity: change.arriveOpacity } : {}}
          wave={wave}
          clock={clock}
          lift={lift}
          color={colors.text}
          progressOut={(p) => {
            currentProgress.current = p;
          }}
        />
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
          accessibilityLabel={`${formatTimerWords(countdown.remainingSeconds)} left`}
          style={{
            position: 'absolute',
            left: left + scene.time.cx - 120,
            top: scene.time.cy - 60,
            width: 240,
            height: 120,
          }}
        />
      ) : null}

      {repsTarget != null && scene.reps ? (
        <View pointerEvents="box-none" style={{ position: 'absolute', left, top: unit.top, width: unit.width, height: unit.height }}>
          <CurrentReps
            stepIndex={index}
            stepText={step.text}
            value={props.reps[index] ?? repsTarget}
            target={repsTarget}
            confirmed={!!props.confirmed[index]}
            place={scene.reps}
            unitWidth={unit.width}
            colors={colors}
            glide={
              change && flow.repsBefore
                ? { dx: flow.repsBefore.cx - scene.reps.cx, dy: flow.repsBefore.top - scene.reps.top, scale: flow.repsBefore.fontSize / scene.reps.fontSize }
                : null
            }
            glideKey={arrival}
            onChange={(n) => props.onSetReps(index, n)}
            onConfirm={() => props.onConfirm(index)}
            onReopen={() => props.onReopen(index)}
            onEmHeight={(h) => setRepsEm((was) => (was != null && Math.abs(was - h) < 0.01 ? was : h))}
          />
        </View>
      ) : null}

      {carry && props.carryIndex != null ? (
        <CarryCard
          key={`c${props.carryIndex}`}
          stepIndex={props.carryIndex}
          stepText={carry.text}
          value={props.reps[props.carryIndex] ?? carry.targetReps ?? 0}
          target={carry.targetReps ?? 0}
          leaving={false}
          flyFrom={
            forward && flow.repsBefore
              ? { cx: left + flow.repsBefore.cx, cy: flow.repsBefore.top + (DIAL_HEIGHT * flow.repsBefore.fontSize) / 2, width: 11.75 * flow.repsBefore.fontSize }
              : null
          }
          colors={colors}
          onChange={(n) => props.onSetReps(props.carryIndex!, n)}
          onConfirm={() => props.onConfirm(props.carryIndex!)}
          onGone={() => undefined}
        />
      ) : null}

      <SideButtons
        rect={{ ...scene.buttons, left: stageLeft + scene.buttons.left }}
        colors={colors}
        timing={timed}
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

/** A first guess at each word's width (before it's measured): about half its font size per letter. */
function guessWidths(steps: readonly { text: string }[]) {
  const guess: Record<string, number> = {};
  textsToMeasure(steps).forEach(({ text, style }) => {
    guess[measureKey(text, style)] = text.length * style.fontSize * 0.5;
  });
  return guess;
}

