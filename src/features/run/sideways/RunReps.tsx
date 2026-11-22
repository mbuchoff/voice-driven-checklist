import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type LayoutChangeEvent, type LayoutRectangle, type TextStyle } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
  type AnimatedStyle,
  type SharedValue,
  type WithTimingConfig,
} from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';

import { repsWord } from '@/src/features/routines/reps';

import { GLIDE } from './bezier';
import { ConfirmButton, LABEL_SIZE, LABEL_SIZE_STRONG, RepsDial, RepsLabel } from './RepsDial';
import { CARD_DIAL_GAP, CHECK_CIRCLE, CHECK_TICK, DIAL_GAP, DIAL_LINE_HEIGHT, DIAL_LINE_WIDTH, DIAL_WIDTH } from './repsLine';
import { RUN_FONT } from './runFonts';
import type { RunColors } from './runColors';
import { RunIcon } from './RunIcons';

import { carryPose, landing, REPS_BASE, repsCarried, repsPose, type CardLabel, type LabelPlace, type MoveState } from './stepMoves';

/** Confirming or reopening a count: its flights (560 ms). */
const FLY_MS = 560;
/** Where the dial's picked number and its ✓ sit from the line's top centre, in em. */
const NUMBER_X = -DIAL_LINE_WIDTH / 2 + DIAL_WIDTH / 2;
const CHECK_X = DIAL_LINE_WIDTH / 2 - CHECK_CIRCLE / 2;
const LINE_Y = DIAL_LINE_HEIGHT / 2;
/** Where hidden reps and corner cards wait: far off screen, out of reach of touches. */
const OFF_SCREEN = [{ translateX: 0 }, { translateY: -10000 }, { scale: 1 }];
/** A word that isn't flying (the same array each time, so nothing is sent). */
const STILL = [{ translateX: 0 }, { translateY: 0 }, { scale: 1 }];
/** The dial's label: its first word flies into the corner card's "reps" when the reps go there. */
const REPS_FIRST = 'reps';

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

type PillLayout = { left: number; numberX: number; numberY: number; checkX: number; checkY: number };

function Haze({ colors }: { colors: RunColors }) {
  // A soft backdrop behind the bare dial, so the faint later steps don't show through it.
  return (
    <Svg style={{ position: 'absolute', left: -56, right: -56, top: -22, bottom: -22, opacity: 0.6 }} pointerEvents="none">
      <Defs>
        <RadialGradient id="haze" cx="50%" cy="50%" rx="50%" ry="50%">
          <Stop offset="0.55" stopColor={colors.background2} stopOpacity={1} />
          <Stop offset="0.75" stopColor={colors.background2} stopOpacity={0.7} />
          <Stop offset="1" stopColor={colors.background2} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill="url(#haze)" />
    </Svg>
  );
}

/** "15 of 15 reps ✓": a confirmed count. Tap it to change it. */
function ConfirmedPill({
  value,
  target,
  em,
  colors,
  stepText,
  onPress,
  hideParts,
  restOpacity,
  onLayoutParts,
  testID,
}: {
  value: number;
  target: number;
  em: number;
  colors: RunColors;
  stepText: string;
  onPress?: () => void;
  hideParts: boolean;
  restOpacity?: AnimatedStyle<TextStyle>;
  onLayoutParts?: (parts: { pill: LayoutRectangle; number?: LayoutRectangle; check?: LayoutRectangle }) => void;
  testID?: string;
}) {
  const parts = useRef<{ pill?: LayoutRectangle; number?: LayoutRectangle; check?: LayoutRectangle }>({});
  const report = () => {
    const { pill, number, check } = parts.current;
    if (pill) onLayoutParts?.({ pill, number, check });
  };
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={`${stepText}, ${value} of ${target} ${repsWord(target)}, confirmed`}
      accessibilityHint="Double-tap to change"
      onPress={onPress}
      onLayout={(event) => {
        parts.current.pill = event.nativeEvent.layout;
        report();
      }}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 0.45 * em,
        paddingVertical: 0.25 * em,
        paddingHorizontal: 0.8 * em,
        minHeight: 2.2 * em,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: 'transparent',
      }}
    >
      <Text
        onLayout={(event) => {
          parts.current.number = event.nativeEvent.layout;
          report();
        }}
        style={{ fontFamily: RUN_FONT.text800, fontSize: 1.5 * em, lineHeight: 1.5 * em * 1.1, color: colors.text, includeFontPadding: false, fontVariant: ['tabular-nums'], opacity: hideParts ? 0 : 1 }}
      >
        {value}
      </Text>
      <Animated.Text style={[{ fontFamily: RUN_FONT.text700, fontSize: 0.72 * em, color: colors.muted, includeFontPadding: false }, restOpacity]}>
        of {target} {repsWord(target)}
      </Animated.Text>
      <View
        onLayout={(event) => {
          parts.current.check = event.nativeEvent.layout;
          report();
        }}
        style={{ opacity: hideParts ? 0 : 1 }}
      >
        <RunIcon name="check" size={em} color={colors.ring} />
      </View>
    </Pressable>
  );
}

function labelFor(value: number, target: number) {
  return `${REPS_FIRST}${labelRest(value, target)}`.replace(/\u00a0/g, ' ');
}

/** The label after its first word (a no-break space first: a text's leading space can be dropped). */
function labelRest(value: number, target: number) {
  return value === target ? `\u00a0· target ${target} · drag to change, ✓ to accept` : `\u00a0· target ${target} · ✓ to accept`;
}

/**
 * A step's reps, under its time: the dial with its ✓ and label, or, once
 * confirmed, the count. Confirming flies the picked number into the count
 * and the ✓ into its small tick; reopening flies them back.
 *
 * Each nearby step with reps keeps its own, mounted; where it's drawn (and
 * whether) is worked out on the UI thread (repsPose), so changing steps
 * glides the new reps from the old ones at once, without creating a view.
 * Laid out at REPS_BASE and scaled to the step's size.
 */
export const StepReps = memo(function StepReps({
  stepIndex,
  stepText,
  value,
  target,
  confirmed,
  unitWidth,
  colors,
  state,
  onChange,
  onConfirm,
  onReopen,
  onEmHeight,
  active,
  cardReps,
}: {
  stepIndex: number;
  stepText: string;
  value: number;
  target: number;
  confirmed: boolean;
  /** It's the current step's: TalkBack and touches reach it (the others are drawn only in passing). */
  active: boolean;
  unitWidth: number;
  colors: RunColors;
  state: MoveState;
  onChange: (step: number, n: number) => void;
  onConfirm: (step: number) => void;
  onReopen: (step: number) => void;
  onEmHeight: (height: number) => void;
  /** Where its corner card's "reps" sits (stage coordinates), once measured. */
  cardReps: LabelPlace | null;
}) {
  const em = REPS_BASE;
  const [flight, setFlight] = useState<'accept' | 'reopen' | null>(null);
  const progress = useSharedValue(1);
  const shownRef = useRef({ stepIndex, confirmed });
  const [pill, setPill] = useState<PillLayout | null>(null);

  // Confirming or reopening on the same step flies; arriving at a step doesn't.
  useLayoutEffect(() => {
    const was = shownRef.current;
    shownRef.current = { stepIndex, confirmed };
    if (was.stepIndex !== stepIndex || was.confirmed === confirmed) return;
    setFlight(confirmed ? 'accept' : 'reopen');
    timingAfterMount(progress, 0, 1, { duration: FLY_MS, easing: Easing.linear }, () => setFlight(null));
  }, [confirmed, progress, stepIndex]);

  const half = unitWidth / 2;
  // Where the reps are, and how far through flying to the corner card: worked out once a frame for all their styles.
  const place = useDerivedValue(() => repsPose(state.scenes.value, state.move.value, state.t.value, stepIndex));
  const carried = useDerivedValue(() => repsCarried(state.move.value, state.t.value, stepIndex));
  const placeStyle = useAnimatedStyle(() => {
    const pose = place.value;
    // Hidden reps go far off screen, so they never take a touch. (The same
    // array each time, so a hidden view isn't updated every frame.)
    if (!pose) return { opacity: 0, transform: OFF_SCREEN };
    return { opacity: pose.opacity, transform: [{ translateX: pose.cx - half }, { translateY: pose.top }, { scale: pose.scale }] };
  });
  // The dial fading where it was, and the pill gathering around the flown number.
  const dialGhost = useAnimatedStyle(() => {
    const t = Math.min(1, progress.value / 0.6);
    const e = 1 - Math.pow(1 - t, 2);
    return { opacity: 1 - e, transform: [{ scale: 1 - 0.1 * e }] };
  });
  const pillRest = useAnimatedStyle(() => {
    if (flight !== 'accept') return { opacity: 1, transform: [{ translateX: 0 }] };
    const t = Math.max(0, Math.min(1, (progress.value - 0.45) / 0.6));
    const e = GLIDE(t);
    return { opacity: e, transform: [{ translateX: -6 * (1 - e) }] };
  });
  const pillGhost = useAnimatedStyle(() => {
    const t = Math.min(1, progress.value / 0.45);
    const e = t * t;
    return { opacity: 1 - e, transform: [{ translateX: 8 * e }] };
  });
  const dialIn = useAnimatedStyle(() => {
    if (flight !== 'reopen') return { opacity: 1, transform: [{ scale: 1 }] };
    const t = Math.max(0, Math.min(1, (progress.value - 0.3) / 0.7));
    const e = GLIDE(t);
    return { opacity: e, transform: [{ scale: 0.92 + 0.08 * e }] };
  });
  const labelIn = useAnimatedStyle(() => {
    if (flight !== 'reopen') return { opacity: 1 };
    return { opacity: Math.max(0, Math.min(1, (progress.value - 0.4) / 0.6)) };
  });

  // Going on with these reps not confirmed: the dial goes as the corner card
  // (StepCarry), the label's "reps" flies into the card's label, and the rest
  // of the label (and the haze) fades where it is.
  const blockRef = useRef<View>(null);
  const repsRef = useRef<View>(null);
  const [repsRest, setRepsRest] = useState<{ cx: number; cy: number } | null>(null);
  const measureReps = () => {
    const block = blockRef.current;
    if (!block) return;
    repsRef.current?.measureLayout(block, (x, y, width, height) => setRepsRest({ cx: x + width / 2, cy: y + height / 2 }));
  };
  const dialCarried = useAnimatedStyle(() => ({ opacity: carried.value == null ? 1 : 0 }));
  const restCarried = useAnimatedStyle(() => {
    if (carried.value == null) return { opacity: 1 };
    return { opacity: Math.max(0, 1 - state.t.value / 0.35) };
  });
  const repsFlight = useAnimatedStyle(() => {
    const e = carried.value;
    if (e == null) return { opacity: 1, transform: STILL };
    const t = state.t.value;
    const pose = place.value;
    if (!pose || !cardReps || !repsRest) return { opacity: Math.max(0, 1 - t / 0.35), transform: STILL };
    // The card's "reps", in this block's own (unscaled) coordinates.
    const s = pose.scale;
    const dx = half + (cardReps.left + cardReps.width / 2 - pose.cx) / s - repsRest.cx;
    const dy = (cardReps.cy - pose.top) / s - repsRest.cy;
    const size = cardReps.height / (LABEL_SIZE * em * s);
    return { opacity: landing(t), transform: [{ translateX: dx * e }, { translateY: dy * e }, { scale: 1 + (size - 1) * e }] };
  });

  // Where the number and the ✓ fly between (centres, from the reps' top centre).
  const dialNumber = { x: NUMBER_X * em, y: LINE_Y * em, size: 1.35 * em };
  const dialCheck = { x: CHECK_X * em, y: LINE_Y * em, icon: CHECK_TICK * em };
  const pillNumber = pill ? { x: pill.numberX, y: pill.numberY, size: 1.5 * em } : null;
  const pillCheck = pill ? { x: pill.checkX, y: pill.checkY, icon: em } : null;

  const numberFlight = useAnimatedStyle(() => {
    if (!flight || !pillNumber) return { opacity: 0 };
    const e = GLIDE(progress.value);
    const a = flight === 'accept' ? dialNumber : pillNumber;
    const b = flight === 'accept' ? pillNumber : dialNumber;
    const x = a.x + (b.x - a.x) * e;
    const y = a.y + (b.y - a.y) * e;
    const scale = (a.size + (b.size - a.size) * e) / b.size;
    return { opacity: 1, transform: [{ translateX: x }, { translateY: y }, { scale }] };
  });
  const checkFlight = useAnimatedStyle(() => {
    if (!flight || !pillCheck) return { opacity: 0 };
    const e = GLIDE(progress.value);
    const toSmall = flight === 'accept' ? e : 1 - e;
    const x = dialCheck.x + (pillCheck.x - dialCheck.x) * toSmall;
    const y = dialCheck.y + (pillCheck.y - dialCheck.y) * toSmall;
    const scale = 1 + (pillCheck.icon / dialCheck.icon - 1) * toSmall;
    return { opacity: 1, transform: [{ translateX: x }, { translateY: y }, { scale }] };
  });
  const checkCircle = useAnimatedStyle(() => {
    const e = GLIDE(progress.value);
    const toSmall = flight === 'accept' ? e : 1 - e;
    return { opacity: 1 - toSmall };
  });
  const checkWhite = useAnimatedStyle(() => {
    const e = GLIDE(progress.value);
    return { opacity: 1 - (flight === 'accept' ? e : 1 - e) };
  });

  const dialLine = (hidden: boolean, interactive: boolean) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: DIAL_GAP * em }} pointerEvents={interactive ? 'auto' : 'none'}>
      <RepsDial
        value={value}
        target={target}
        em={em}
        colors={colors}
        stepText={stepText}
        onChange={(n) => onChange(stepIndex, n)}
        hideValue={hidden}
        testID={interactive ? `run-reps-dial-${stepIndex}` : undefined}
      />
      <ConfirmButton
        em={em}
        colors={colors}
        onPress={() => onConfirm(stepIndex)}
        hidden={hidden}
        label={`Confirm ${value} ${repsWord(value)}`}
        testID={interactive ? `run-reps-confirm-${stepIndex}` : undefined}
      />
    </View>
  );

  return (
    <Animated.View
      ref={blockRef}
      style={[{ position: 'absolute', left: 0, top: 0, width: unitWidth, alignItems: 'center', transformOrigin: 'top' }, placeStyle]}
      pointerEvents={active ? 'box-none' : 'none'}
      importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
      accessibilityElementsHidden={!active}
    >
      <View
        style={{ alignItems: 'center' }}
        onLayout={(event) => onEmHeight(event.nativeEvent.layout.height / em)}
      >
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, restCarried]}>
          <Haze colors={colors} />
        </Animated.View>
        {confirmed ? (
          <ConfirmedPill
            testID={`run-reps-confirmed-${stepIndex}`}
            value={value}
            target={target}
            em={em}
            colors={colors}
            stepText={stepText}
            onPress={() => onReopen(stepIndex)}
            hideParts={flight === 'accept'}
            restOpacity={pillRest}
          />
        ) : (
          <Animated.View style={[{ alignItems: 'center', gap: 6 }, dialIn]}>
            <Animated.View style={dialCarried}>{dialLine(flight === 'reopen', true)}</Animated.View>
            <Animated.View style={labelIn}>
              <View style={{ flexDirection: 'row' }} accessible accessibilityLabel={labelFor(value, target)}>
                <Animated.View ref={repsRef} onLayout={measureReps} style={repsFlight}>
                  <RepsLabel text={REPS_FIRST} em={em} colors={colors} />
                </Animated.View>
                <Animated.View style={restCarried}>
                  <RepsLabel text={labelRest(value, target)} em={em} colors={colors} />
                </Animated.View>
              </View>
            </Animated.View>
          </Animated.View>
        )}
      </View>

      {/* The count's layout, measured where it would sit, so a flight knows where to land. */}
      <View style={{ position: 'absolute', left: 0, right: 0, top: 0, alignItems: 'center', opacity: 0 }} pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <ConfirmedPill
          value={value}
          target={target}
          em={em}
          colors={colors}
          stepText={stepText}
          hideParts={false}
          onLayoutParts={({ pill: p, number, check }) => {
            if (!number || !check) return;
            const left = p.x - half;
            setPill({
              left,
              numberX: left + number.x + number.width / 2,
              numberY: p.y + number.y + number.height / 2,
              checkX: left + check.x + check.width / 2,
              checkY: p.y + check.y + check.height / 2,
            });
          }}
        />
      </View>

      {flight === 'accept' ? (
        <Animated.View style={[{ position: 'absolute', top: 0, left: 0, right: 0, alignItems: 'center' }, dialGhost]} pointerEvents="none">
          {dialLine(true, false)}
        </Animated.View>
      ) : null}
      {flight === 'reopen' ? (
        <Animated.View style={[{ position: 'absolute', top: 0, left: 0, right: 0, alignItems: 'center' }, pillGhost]} pointerEvents="none">
          <ConfirmedPill value={value} target={target} em={em} colors={colors} stepText={stepText} hideParts />
        </Animated.View>
      ) : null}
      {flight ? (
        <>
          <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: half, top: 0, width: 0, height: 0, alignItems: 'center', justifyContent: 'center' }, numberFlight]}>
            <Text style={{ position: 'absolute', fontFamily: RUN_FONT.text800, fontSize: 1.5 * em, color: colors.text, includeFontPadding: false, fontVariant: ['tabular-nums'], width: 4 * em, textAlign: 'center' }}>
              {value}
            </Text>
          </Animated.View>
          <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: half, top: 0, width: 0, height: 0, alignItems: 'center', justifyContent: 'center' }, checkFlight]}>
            <Animated.View
              style={[{ position: 'absolute', width: CHECK_CIRCLE * em, height: CHECK_CIRCLE * em, borderRadius: em, backgroundColor: colors.ring }, checkCircle]}
            />
            <View style={{ position: 'absolute' }}>
              <RunIcon name="check" size={CHECK_TICK * em} color={colors.ring} />
            </View>
            <Animated.View style={[{ position: 'absolute' }, checkWhite]}>
              <RunIcon name="check" size={CHECK_TICK * em} color="#ffffff" />
            </Animated.View>
          </Animated.View>
        </>
      ) : null}
    </Animated.View>
  );
});

/**
 * Reps not confirmed when the run moved on wait in the lower-left corner: a
 * small card with the step, its dial and its ✓. It flies there from the
 * step's dial at the moment of the move (carryPose, on the UI thread),
 * fades when the run moves on again, and shrinks away once confirmed.
 */
export const StepCarry = memo(function StepCarry({
  stepIndex,
  stepText,
  value,
  target,
  confirmed,
  unitLeft,
  colors,
  state,
  onChange,
  onConfirm,
  onLabel,
  active,
}: {
  stepIndex: number;
  stepText: string;
  value: number;
  target: number;
  confirmed: boolean;
  /** It's waiting in the corner: TalkBack and touches reach it. */
  active: boolean;
  /** Told where its label's step name and "reps" sit on screen, so they can fly there. */
  onLabel: (step: number, label: CardLabel) => void;
  unitLeft: number;
  colors: RunColors;
  state: MoveState;
  onChange: (step: number, n: number) => void;
  onConfirm: (step: number) => void;
}) {
  const em = 16;
  // Where the card's dial line sits on screen at rest (measured), and its width.
  const corner = useSharedValue({ cx: 0, cy: 0, width: 1 });
  const [card, setCard] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const [line, setLine] = useState<{ cx: number; cy: number; width: number } | null>(null);
  useEffect(() => {
    if (!card || !line) return;
    corner.value = { cx: card.x + line.cx, cy: card.y + line.cy, width: line.width };
  }, [card, corner, line]);
  // Where the label's step name and "reps" sit (measured), for the words flying in.
  const labelParts = useRef<{ row?: LayoutRectangle; name?: LayoutRectangle; reps?: LayoutRectangle }>({});
  const [label, setLabel] = useState<{ row: LayoutRectangle; name: LayoutRectangle; reps: LayoutRectangle } | null>(null);
  const noteLabel = (part: 'row' | 'name' | 'reps') => (event: LayoutChangeEvent) => {
    labelParts.current[part] = event.nativeEvent.layout;
    const { row, name, reps } = labelParts.current;
    if (row && name && reps) setLabel({ row, name, reps });
  };
  useEffect(() => {
    if (!card || !label) return;
    const at = (piece: LayoutRectangle): LabelPlace => ({
      left: card.x + label.row.x + piece.x,
      cy: card.y + label.row.y + piece.y + piece.height / 2,
      width: piece.width,
      height: LABEL_SIZE_STRONG * em,
    });
    onLabel(stepIndex, { name: at(label.name), reps: at(label.reps) });
  }, [card, label, onLabel, stepIndex]);
  // Confirmed in the card: it shrinks away.
  const out = useSharedValue(0);
  useEffect(() => {
    out.value = withTiming(confirmed ? 1 : 0, { duration: confirmed ? 450 : 0, easing: Easing.bezier(0.42, 0, 1, 1) });
  }, [confirmed, out]);
  // Where the card is: worked out once a frame for all its styles.
  const measured = !!card && !!line;
  const place = useDerivedValue(() =>
    measured ? carryPose(state.scenes.value, state.move.value, state.t.value, stepIndex, corner.value, unitLeft) : null,
  );
  const cardStyle = useAnimatedStyle(() => {
    const pose = place.value;
    if (!pose) return { opacity: 0, transform: OFF_SCREEN };
    const leave = out.value;
    return {
      opacity: pose.opacity * (1 - leave),
      transform: [
        { translateX: pose.cx - corner.value.cx },
        { translateY: pose.cy - corner.value.cy + 8 * leave },
        { scale: pose.scale * (1 - 0.2 * leave) },
      ],
    };
  });
  // The card's background, border and shadow fade in as it flies to the corner.
  const chromeStyle = useAnimatedStyle(() => ({ opacity: place.value ? place.value.chrome : 0 }));
  const labelStyle = useAnimatedStyle(() => ({ opacity: place.value ? place.value.label : 0 }));
  return (
    <Animated.View
      testID={`run-carry-${stepIndex}`}
      pointerEvents={active && !confirmed ? 'box-none' : 'none'}
      importantForAccessibility={active && !confirmed ? 'auto' : 'no-hide-descendants'}
      accessibilityElementsHidden={!active || confirmed}
      onLayout={(event) => {
        const { x, y, width, height } = event.nativeEvent.layout;
        setCard({ x, y, width, height });
      }}
      style={[
        {
          position: 'absolute',
          left: 18,
          bottom: 12,
          zIndex: 4,
          alignItems: 'center',
          gap: 2,
          paddingTop: 6,
          paddingHorizontal: 8,
          paddingBottom: 8,
          borderRadius: 18,
          borderWidth: 1,
          borderColor: 'transparent',
          // Scaled about its dial line's centre, so it flies from the step's dial.
          transformOrigin: line && card ? [line.cx, line.cy, 0] : 'center',
        },
        cardStyle,
      ]}
    >
      <Animated.View
        pointerEvents="none"
        style={[
          {
            position: 'absolute',
            left: -1,
            top: -1,
            right: -1,
            bottom: -1,
            borderRadius: 18,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.card,
            boxShadow: '0 8px 22px rgba(10,30,24,0.12)',
          },
          chromeStyle,
        ]}
      />
      <Animated.View
        style={[{ flexDirection: 'row' }, labelStyle]}
        accessible
        accessibilityLabel={`${stepText} · reps`}
        onLayout={noteLabel('row')}
      >
        <View onLayout={noteLabel('name')}>
          <RepsLabel text={stepText} em={em} colors={colors} strong />
        </View>
        <RepsLabel text={'\u00a0·\u00a0'} em={em} colors={colors} strong />
        <View onLayout={noteLabel('reps')}>
          <RepsLabel text="reps" em={em} colors={colors} strong />
        </View>
      </Animated.View>
      <View
        style={{ flexDirection: 'row', alignItems: 'center', gap: CARD_DIAL_GAP * em }}
        onLayout={(event) => {
          const { x, y, width, height } = event.nativeEvent.layout;
          setLine({ cx: x + width / 2, cy: y + height / 2, width });
        }}
      >
        <RepsDial value={value} target={target} em={em} colors={colors} stepText={stepText} onChange={(n) => onChange(stepIndex, n)} testID={`run-carry-dial-${stepIndex}`} />
        <ConfirmButton em={em} colors={colors} onPress={() => onConfirm(stepIndex)} label={`Confirm ${value} ${repsWord(value)}`} testID={`run-carry-confirm-${stepIndex}`} />
      </View>
    </Animated.View>
  );
});
