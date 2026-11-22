import { useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { scheduleOnUI } from 'react-native-worklets';

import type { Step } from '@/src/features/routines/types';
import { formatTimerWords } from '@/src/features/routines/timerFormat';

import type { PreviousMove } from '../runReducer';
import type { RunStatus } from '../types';
import type { StepCountdown } from '../useStepCountdown';
import { AlarmGlow, MicButton, RunBackground, setButtonMotion, SideButtons, useButtonMotion, VoiceCard, type MicState } from './RunChrome';
import { RUN_COLORS } from './runColors';
import { RUN_FONT, useRunFonts } from './runFonts';
import { StepCarry, StepReps } from './RunReps';
import { computeScene, LIFT, splitWords, textsToMeasure } from './runScene';
import { RunTime } from './RunTime';
import { StepLine, StepWords } from './RunWords';
import { lineIn, type CardLabel, type LabelPlace } from './stepMoves';
import { measureKey, TextMeasurer } from './TextMeasurer';
import { useRunClock } from './useRunClock';
import { useStepMotion } from './useStepMotion';
import { useTimeMotion } from './useTimeMotion';

/**
 * A step change the run is about to make: the step it goes to (the same one
 * for a timer restart), the arrival that starts, and whether the leaving
 * step's reps (not confirmed) go to the corner card.
 */
export type StepMove = { to: number; arrival: number; carries: boolean };

export type SidewaysRunViewProps = {
  title: string;
  steps: readonly Step[];
  index: number;
  arrival: number;
  status: RunStatus;
  voiceAvailable: boolean;
  /** Voice is off because the microphone was refused. */
  microphoneRefused: boolean;
  playbackAvailable: boolean;
  paused: boolean;
  countdown: StepCountdown | null;
  reps: Record<number, number>;
  confirmed: Record<number, boolean>;
  carryIndex: number | null;
  previous: PreviousMove;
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
  moveRef?: MutableRefObject<((move: StepMove) => void) | null>;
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

  // ---- The motions: the step's words and lines (and the lift), the time, and the side buttons.
  /** The step the screen shows: moved at the press, before React catches up. */
  const shownIndex = useRef(index);
  const stepMotion = useStepMotion({ scenes, steps, index, confirmed: props.confirmed });
  const time = useTimeMotion({ colors, clock, countdown, paused, timed, scenes, stageLeft, shownIndex, lift: stepMotion.lift });
  const buttons = useButtonMotion(timed);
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

  // ---- Starting a move: each motion plans its part on the JS thread, and one
  // UI-thread task starts them all at once (a JS-thread read of a shared
  // value waits for the busy UI thread, which delayed the motion).
  const begunArrival = useRef(arrival);
  const scenesRef = useRef(scenes);
  scenesRef.current = scenes;
  const beginMove = ({ to, arrival: arriving, carries }: StepMove) => {
    const from = shownIndex.current;
    shownIndex.current = to;
    begunArrival.current = arriving;
    const toScene = scenesRef.current[to];
    const liftTo = stepMotion.prepare(to);
    const timePlan = time.prepare(steps[from], steps[to], toScene);
    const isTimed = timePlan.isTimed;
    const buttonsChange = buttons.prepare(isTimed);
    // Carried reps take the step's name with them, into the card's label
    // (stage coordinates, less the lift the words end the move with).
    const label = carries ? cardLabelsRef.current[from] : undefined;
    const cardName = label
      ? { ...label.name, left: label.name.left - stageLeft - toScene.unit.left, cy: label.name.cy - toScene.unit.top - liftTo }
      : null;
    const startStep = stepMotion.start;
    const startTime = time.start;
    const buttonMotion = buttons.motion;
    scheduleOnUI(() => {
      'worklet';
      startStep(from, to, carries, cardName, liftTo);
      if (buttonsChange) setButtonMotion(buttonMotion, isTimed, true);
      startTime(timePlan);
    });
  };
  useLayoutEffect(() => {
    if (props.moveRef) props.moveRef.current = beginMove;
  });
  // An arrival a press didn't start (the run moved on its own way) starts its move here.
  const lastArrival = useRef(arrival);
  useLayoutEffect(() => {
    if (lastArrival.current === arrival) return;
    lastArrival.current = arrival;
    if (begunArrival.current !== arrival) {
      const from = shownIndex.current;
      beginMove({ to: index, arrival, carries: props.carryIndex != null && props.carryIndex === from && index > from });
    }
  });

  // Stable handlers, so the reps aren't re-rendered on every countdown tick.
  // RunScreen keeps these stable, so the reps aren't re-rendered on every countdown tick.
  const { onSetReps, onConfirm, onReopen } = props;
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
      <AlarmGlow width={window.width} height={height} clock={clock} alarm={time.alarm} />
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
          <StepLine key={k} step={k} text={s.text} blur={lineIn(scene, k)?.blur ?? 0} state={stepMotion.state} color={colors.text} />
        ))}
      </View>

      <RunTime drawing={time.drawing} width={window.width} height={height} glyphPixels={time.glyphPixels} />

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
              state={stepMotion.state}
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
        style={{ position: 'absolute', left: left + scene.stepBox.left, top: scene.stepBox.top - LIFT * (stepMotion.waitingForReps ? 1 : 0), width: scene.stepBox.width, height: scene.stepBox.height }}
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
              state={stepMotion.state}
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
            state={stepMotion.state}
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
        motion={buttons.motion}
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
        <MicButton
          state={micState}
          readsAloud={props.playbackAvailable}
          open={voiceOpen}
          colors={colors}
          clock={clock}
          onPress={() => setVoiceOpen((open) => !open)}
        />
      </View>
      <VoiceCard
        open={voiceOpen}
        state={micState}
        previous={props.previous}
        voiceAvailable={props.voiceAvailable}
        microphoneRefused={props.microphoneRefused}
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

