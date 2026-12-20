import { useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { PixelRatio, Platform, StyleSheet, Text, View, useWindowDimensions, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useDerivedValue } from 'react-native-reanimated';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { scheduleOnUI } from 'react-native-worklets';

import type { Step } from '@/src/features/routines/types';
import type { ListeningIssue } from '@/src/services/speech/listening';
import { formatTimerWords } from '@/src/features/routines/timerFormat';

import { waitsInCorner, type PreviousMove } from '../runReducer';
import { STOP_CONTROL_REST_SIZE, StopRunControl, type StopHold } from '../StopRunControl';
import type { RunStatus, StepMove, StepRunReps } from '../types';
import type { StepCountdown } from '../useStepCountdown';
import { MicButton, RunBackground, VoiceCard, type MicState } from './RunChrome';
import { RUN_BLUR_SUPPORTED } from './runBlur';
import { RUN_COLORS } from './runColors';
import { RUN_FONT, useRunFonts } from './runFonts';
import { CornerCard, StepReps } from './RunReps';
import { computeScene, LIFT, splitWords, textsToMeasure } from './runScene';
import { screenFrame } from './runLayout';
import { SideButtons, useButtonMotion } from './SideButtons';
import { RunTime } from './RunTime';
import { StepLine, StepWords } from './RunWords';
import { lineIn, type CardLabel, type LabelPlace } from './stepMoves';
import { measureKey, TextMeasurer } from './TextMeasurer';
import { useRunClock } from './useRunClock';
import { useStepMotion } from './useStepMotion';
import { useTimeMotion } from './useTimeMotion';

export type SidewaysRunViewProps = {
  title: string;
  steps: readonly Step[];
  index: number;
  status: RunStatus;
  voiceAvailable: boolean;
  listening: boolean;
  voiceIssue: ListeningIssue | null;
  playbackAvailable: boolean;
  paused: boolean;
  countdown: StepCountdown | null;
  /** Each step's reps in this run (null for a step without reps). */
  reps: readonly (StepRunReps | null)[];
  /** The step just left whose reps wait in the corner card. */
  waitingIndex: number | null;
  previous: PreviousMove;
  scheme: 'light' | 'dark';
  /** TalkBack is on: the time's label follows it to the second. */
  talkBack: boolean;
  /** Today's hold-to-stop control, at the top-left. */
  stopControl: StopHold;
  /** While the ✕ is held, its "Keep holding" takes the title's place. */
  holdingStop: boolean;
  /**
   * Filled in by the view: starts the move to a step (or a timer restart, the
   * same step) at once, on the UI thread, before the run's state catches up.
   */
  moveRef: MutableRefObject<((move: StepMove) => void) | null>;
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
  const { steps, index, countdown, paused, scheme } = props;
  const colors = RUN_COLORS[scheme];
  const fontsReady = useRunFonts();
  const window = useWindowDimensions();
  // Away from a camera cutout on either side (none outside a safe-area provider).
  const { left = 0, right = 0 } = useContext(SafeAreaInsetsContext) ?? {};
  const { height, width } = window;
  const frame = useMemo(
    () => screenFrame(width, height, props.listening, { left, right }),
    [height, left, props.listening, right, width],
  );
  const stopBounds = useMemo(() => ({
    left: left - frame.top.left,
    top: -frame.top.top,
    width: width - left - right,
    height,
  }), [frame.top, height, left, right, width]);
  const stage = frame.unit;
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
    () => steps.map((_, stepIndex) => computeScene({ unit: stage, steps, stepIndex, widths: widths ?? guessed, repsEmHeight: repsEm })),
    [guessed, repsEm, stage, steps, widths],
  );
  const scene = scenes[index];

  // ---- The motions: the step's words and lines (and the lift), the time, and the side buttons.
  /** The step the screen shows: moved at the press, before React catches up. */
  const shownIndex = useRef(index);
  const stepMotion = useStepMotion({ scenes, reps: props.reps, index });
  const time = useTimeMotion({ colors, clock, countdown, paused, scenes, stage, shownIndex, lift: stepMotion.lift });
  const { focus, controlsDarkening } = time;
  const web = Platform.OS === 'web';
  const android = Platform.OS === 'android';
  // Allocate the Android filter layers while the timer is still at rest.
  const keepFilterLayers = android && RUN_BLUR_SUPPORTED && time.glyphPixels > 0;
  const blurSubpixels = Math.round(PixelRatio.get() * 4);
  // Fabric applies a new render effect when a filter changes. Publish changes
  // at subpixel and colour-channel precision so the same effect can be reused.
  const backgroundRadius = useDerivedValue(() => {
    const { blur } = focus.value;
    if (!android) return blur;
    const steppedBlur = Math.round(blur * blurSubpixels) / blurSubpixels;
    // Android's React Native filter ignores blur at or below 0.5 dp. Omit it
    // there so the word layer keeps its brightness-only paint.
    return steppedBlur > 0.5 ? steppedBlur : 0;
  });
  const wordBrightness = useDerivedValue(() => {
    const brightness = 1 - focus.value.darkness;
    return android ? Math.round(brightness * 255) / 255 : brightness;
  });
  const chromeBrightness = useDerivedValue(() => {
    const brightness = 1 - focus.value.darkness * controlsDarkening.value;
    return android ? Math.round(brightness * 255) / 255 : brightness;
  });
  // Reanimated processes every filter update, including the reset to rest.
  const noFilter: ViewStyle['filter'] = web ? 'none' : [];
  const backgroundBlur = useAnimatedStyle<ViewStyle>(() => {
    const blur = backgroundRadius.value;
    return { filter: RUN_BLUR_SUPPORTED && blur > 0 ? (web ? `blur(${blur}px)` : [{ blur }]) : noFilter };
  });
  const backgroundShade = useAnimatedStyle(() => ({ opacity: focus.value.darkness }));
  const wordsFilter = useAnimatedStyle<ViewStyle>(() => {
    const blur = backgroundRadius.value;
    const brightness = wordBrightness.value;
    if (brightness === 1 && blur <= 0) return { filter: noFilter };
    const filter = RUN_BLUR_SUPPORTED && blur > 0
      ? (web ? `blur(${blur}px) brightness(${brightness})` : [{ blur }, { brightness }])
      : (web ? `brightness(${brightness})` : [{ brightness }]);
    return { filter };
  });
  const chromeFilter = useAnimatedStyle<ViewStyle>(() => {
    const brightness = chromeBrightness.value;
    if (brightness === 1) return { filter: noFilter };
    return { filter: web ? `brightness(${brightness})` : [{ brightness }] };
  });
  const buttons = useButtonMotion(timed);

  // ---- Where each corner card's label sits (measured by the card), for the
  // step name and "reps" that fly into it.
  const [cardLabels, setCardLabels] = useState<Record<number, CardLabel>>({});
  const cardLabelsRef = useRef(cardLabels);
  cardLabelsRef.current = cardLabels;
  const onCardLabel = useCallback((k: number, label: CardLabel) => {
    setCardLabels((was) => (sameLabel(was[k], label) ? was : { ...was, [k]: label }));
  }, []);

  // ---- Starting a move: each motion plans its part on the JS thread, and one
  // UI-thread task starts them all at once (a JS-thread read of a shared
  // value waits for the busy UI thread, which delayed the motion).
  const scenesRef = useRef(scenes);
  scenesRef.current = scenes;
  const beginMove = ({ to, waits, expiry }: StepMove) => {
    const from = shownIndex.current;
    shownIndex.current = to;
    const toScene = scenesRef.current[to];
    // Reps going to the corner card take the step's name with them, into the card's label.
    const stepPlan = stepMotion.prepare(from, to, waits, waits ? (cardLabelsRef.current[from]?.name ?? null) : null);
    const timePlan = time.prepare(steps[to], toScene, expiry, from === to);
    const buttonPlan = buttons.prepare(!!steps[from]?.timerSeconds, timePlan.total > 0);
    const { start: startStep } = stepMotion;
    const { start: startButtons } = buttons;
    const { start: startTime } = time;
    scheduleOnUI(() => {
      'worklet';
      startStep(stepPlan);
      startButtons(buttonPlan);
      startTime(timePlan);
    });
  };
  useLayoutEffect(() => {
    props.moveRef.current = beginMove;
  });
  // Every arrival at another step starts its move at the press (moveRef).
  // Should one ever arrive another way, the screen still moves there.
  useLayoutEffect(() => {
    if (index === shownIndex.current) return;
    if (__DEV__) console.warn(`The run arrived at step ${index} without moving the screen there at the press`);
    beginMove({ to: index, waits: waitsInCorner(props.waitingIndex, shownIndex.current) });
  });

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

  const stageBox = { position: 'absolute', ...stage } as const;
  const headerWidth = frame.top.width - (props.listening ? 0 : frame.buttons.width + 14);
  // The mic halo extends a little past the header's layout box.
  const headerPad = props.listening ? 16 : 0;
  const micState: MicState = !props.voiceAvailable ? 'off' : props.status === 'speaking' ? 'speaking' : 'listening';

  return (
    <View style={{ flex: 1, backgroundColor: colors.background2 }} testID="run-sideways">
      {measurer}
      <View style={[StyleSheet.absoluteFill, { opacity: measured ? 1 : 0 }]} pointerEvents="box-none">
        <Animated.View
          pointerEvents="none"
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          renderToHardwareTextureAndroid={keepFilterLayers}
          style={[StyleSheet.absoluteFill, backgroundBlur]}
        >
          <RunBackground width={window.width} height={height} colors={colors} />
          <View style={stageBox}>
            {steps.map((s, k) => (
              <StepLine key={k} step={k} text={wordSets[k].join(' ')} blur={lineIn(scene, k)?.blur ?? 0} state={stepMotion.state} color={colors.text} />
            ))}
          </View>
        </Animated.View>
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { backgroundColor: '#000', zIndex: 1 }, backgroundShade]}
        />

        <RunTime
          drawing={time.drawing}
          front={time.front}
          width={width}
          height={height}
          centerX={stage.left + stage.width / 2}
          glyphPixels={time.glyphPixels}
        />

        <Animated.View
          pointerEvents="none"
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          renderToHardwareTextureAndroid={keepFilterLayers}
          style={[StyleSheet.absoluteFill, { zIndex: 4 }, wordsFilter]}
        >
          <View style={stageBox}>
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
        </Animated.View>

        {/* What TalkBack reads: the step, and the time left. */}
        <View
          testID={`run-step-${index}`}
          accessible
          accessibilityLabel={step.text}
          style={{
            position: 'absolute',
            left: stage.left + scene.stepBox.left,
            top: stage.top + scene.stepBox.top - LIFT * (stepMotion.waitingForReps ? 1 : 0),
            width: scene.stepBox.width,
            height: scene.stepBox.height,
          }}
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
              left: stage.left + scene.time.cx - 120,
              top: stage.top + scene.time.cy - 60,
              width: 240,
              height: 120,
            }}
          />
        ) : null}

        {/* Every step's reps and corner card stay mounted, so a step change creates no view (it would hold up React's update, and with it the motion). */}
        <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { zIndex: 7 }]}>
          <View pointerEvents="box-none" style={stageBox}>
            {props.reps.map((reps, k) =>
              reps ? (
                <StepReps
                  key={k}
                  stepIndex={k}
                  stepText={steps[k].text}
                  value={reps.value}
                  target={reps.target}
                  confirmed={reps.confirmed}
                  unitWidth={stage.width}
                  colors={colors}
                  state={stepMotion.state}
                  onChange={onSetReps}
                  onConfirm={onConfirm}
                  onReopen={onReopen}
                  onEmHeight={onRepsEm}
                  active={k === index}
                  cardReps={cardLabels[k]?.reps ?? null}
                />
              ) : null,
            )}
          </View>
          {props.reps.map((reps, k) =>
            reps ? (
              <CornerCard
                key={k}
                stepIndex={k}
                stepText={steps[k].text}
                value={reps.value}
                target={reps.target}
                confirmed={reps.confirmed}
                stage={stage}
                cardAt={frame.corner}
                colors={colors}
                state={stepMotion.state}
                onChange={onSetReps}
                onConfirm={onConfirm}
                onLabel={onCardLabel}
                active={k === props.waitingIndex}
              />
            ) : null,
          )}
        </View>

        {/* Stop travels above the countdown digits. Its filter is local to the moving circle. */}
        <StopRunControl
          {...props.stopControl}
          anchor={frame.top}
          bounds={stopBounds}
          chromeFilter={chromeFilter}
          colors={colors}
          holdingStop={props.holdingStop}
          talkBackEnabled={props.talkBack}
          renderToHardwareTextureAndroid={keepFilterLayers}
        />
        <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { zIndex: 5 }]}>
          <SideButtons
            rect={frame.buttons}
            style={chromeFilter}
            renderToHardwareTextureAndroid={keepFilterLayers}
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
            pointerEvents="box-none"
            style={{
              position: 'absolute',
              left: frame.top.left - headerPad,
              top: frame.top.top - headerPad,
              width: headerWidth + 2 * headerPad,
              height: frame.top.height + 2 * headerPad,
              padding: headerPad,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 14,
            }}
          >
            <View pointerEvents="none" style={{ width: STOP_CONTROL_REST_SIZE }} />
            <Animated.View
              pointerEvents="box-none"
              renderToHardwareTextureAndroid={keepFilterLayers}
              style={[
                {
                  flex: 1,
                  minWidth: 0,
                  alignSelf: 'stretch',
                  margin: -headerPad,
                  padding: headerPad,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 14,
                },
                chromeFilter,
              ]}
            >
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
              {props.listening ? <MicButton
                state={micState}
                readsAloud={props.playbackAvailable}
                open={voiceOpen}
                colors={colors}
                clock={clock}
                onPress={() => setVoiceOpen((open) => !open)}
              /> : null}
            </Animated.View>
          </View>
          {props.listening ? (
            <VoiceCard
              open={voiceOpen}
              state={micState}
              timed={props.countdown !== null}
              voiceAvailable={props.voiceAvailable}
              issue={props.voiceIssue}
              playbackAvailable={props.playbackAvailable}
              colors={colors}
              insetRight={right}
              brightness={chromeBrightness}
            />
          ) : null}
        </View>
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

