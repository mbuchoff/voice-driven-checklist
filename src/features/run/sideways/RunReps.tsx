import { memo, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type LayoutChangeEvent, type LayoutRectangle, type TextStyle } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useDerivedValue, useSharedValue, withTiming, type AnimatedStyle } from 'react-native-reanimated';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';

import { repsWord } from '@/src/features/routines/reps';

import { confirmedRepsLabel, DialLine, LABEL_SIZE_STRONG, RepsLabel } from './RepsDial';
import { useCornerFlight, useConfirmFlight, type CountParts } from './repsFlights';
import { CARD_DIAL_GAP, CHECK_CIRCLE, CHECK_TICK, COUNT_SIZE, REPS_BASE } from './repsLine';
import { RUN_FONT } from './runFonts';
import type { RunColors } from './runColors';
import { RunIcon } from './RunIcons';
import { cornerPose, repsPose, type CardLabel, type LabelPlace, type MoveState } from './stepMoves';

/** Where hidden reps and corner cards wait: far off screen, out of reach of touches. */
const OFF_SCREEN = [{ translateX: 0 }, { translateY: -10000 }, { scale: 1 }];
/** The dial's label: its first word flies into the corner card's "reps" when the reps go there. */
const REPS_FIRST = 'reps';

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

/** "15 of 15 reps ✓": confirmed reps. Tap them to change them. */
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
  onLayoutParts?: (parts: CountParts) => void;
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
      accessibilityLabel={confirmedRepsLabel(stepText, value, target)}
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
        style={{ fontFamily: RUN_FONT.text800, fontSize: COUNT_SIZE * em, lineHeight: COUNT_SIZE * em * 1.1, color: colors.text, includeFontPadding: false, fontVariant: ['tabular-nums'], opacity: hideParts ? 0 : 1 }}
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
 * Every step with reps keeps its own, mounted for the whole run; where it's drawn (and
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
  /** Told the height (in em) its dial and label take: every step's reps are placed by it. */
  onEmHeight: (height: number) => void;
  /** Where its corner card's "reps" sits (stage coordinates), once measured. */
  cardReps: LabelPlace | null;
}) {
  const em = REPS_BASE;
  const half = unitWidth / 2;
  const confirmFlight = useConfirmFlight({ stepIndex, confirmed, em, half });
  const { flight } = confirmFlight;
  const fly = confirmFlight.styles;
  // Where the reps are: worked out once a frame for all their styles.
  const place = useDerivedValue(() => repsPose(state.scenes.value, state.move.value, state.t.value, stepIndex));
  const cornerFlight = useCornerFlight({ state, stepIndex, place, cardReps, half, em });
  const placeStyle = useAnimatedStyle(() => {
    const pose = place.value;
    // Hidden reps go far off screen, so they never take a touch. (The same
    // array each time, so a hidden view isn't updated every frame.)
    if (!pose) return { opacity: 0, transform: OFF_SCREEN };
    return { opacity: pose.opacity, transform: [{ translateX: pose.cx - half }, { translateY: pose.top }, { scale: pose.scale }] };
  });

  const dialLine = (hidden: boolean, interactive: boolean) => (
    <DialLine
      value={value}
      target={target}
      em={em}
      colors={colors}
      stepText={stepText}
      onChange={(n) => onChange(stepIndex, n)}
      onConfirm={() => onConfirm(stepIndex)}
      hidden={hidden}
      testIDs={interactive ? { dial: `run-reps-dial-${stepIndex}`, confirm: `run-reps-confirm-${stepIndex}` } : undefined}
      pointerEvents={interactive ? 'auto' : 'none'}
    />
  );

  return (
    <Animated.View
      ref={cornerFlight.blockRef}
      style={[{ position: 'absolute', left: 0, top: 0, width: unitWidth, alignItems: 'center', transformOrigin: 'top' }, placeStyle]}
      pointerEvents={active ? 'box-none' : 'none'}
      importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
      accessibilityElementsHidden={!active}
    >
      <View
        testID={`run-reps-body-${stepIndex}`}
        style={{ alignItems: 'center' }}
        // Every step's reps are placed by the height of a dial and its label
        // (one value for all steps); confirmed reps are shorter but sit
        // where its dial was, so it doesn't report.
        onLayout={confirmed ? undefined : (event) => onEmHeight(event.nativeEvent.layout.height / em)}
      >
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, cornerFlight.styles.restToCorner]}>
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
            restOpacity={fly.countRest}
          />
        ) : (
          <Animated.View style={[{ alignItems: 'center', gap: 6 }, fly.dialIn]}>
            <Animated.View style={cornerFlight.styles.dialToCorner}>{dialLine(flight === 'reopen', true)}</Animated.View>
            <Animated.View style={fly.labelIn}>
              <View style={{ flexDirection: 'row' }} accessible accessibilityLabel={labelFor(value, target)}>
                <Animated.View ref={cornerFlight.repsRef} onLayout={cornerFlight.measureReps} style={cornerFlight.styles.repsFlight}>
                  <RepsLabel text={REPS_FIRST} em={em} colors={colors} />
                </Animated.View>
                <Animated.View style={cornerFlight.styles.restToCorner}>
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
          onLayoutParts={confirmFlight.onCountParts}
        />
      </View>

      {flight === 'accept' ? (
        <Animated.View style={[{ position: 'absolute', top: 0, left: 0, right: 0, alignItems: 'center' }, fly.dialGhost]} pointerEvents="none">
          {dialLine(true, false)}
        </Animated.View>
      ) : null}
      {flight === 'reopen' ? (
        <Animated.View style={[{ position: 'absolute', top: 0, left: 0, right: 0, alignItems: 'center' }, fly.countGhost]} pointerEvents="none">
          <ConfirmedPill value={value} target={target} em={em} colors={colors} stepText={stepText} hideParts />
        </Animated.View>
      ) : null}
      {flight ? (
        <>
          <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: half, top: 0, width: 0, height: 0, alignItems: 'center', justifyContent: 'center' }, fly.numberFlight]}>
            <Text style={{ position: 'absolute', fontFamily: RUN_FONT.text800, fontSize: COUNT_SIZE * em, color: colors.text, includeFontPadding: false, fontVariant: ['tabular-nums'], width: 4 * em, textAlign: 'center' }}>
              {value}
            </Text>
          </Animated.View>
          <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: half, top: 0, width: 0, height: 0, alignItems: 'center', justifyContent: 'center' }, fly.checkFlight]}>
            <Animated.View
              style={[{ position: 'absolute', width: CHECK_CIRCLE * em, height: CHECK_CIRCLE * em, borderRadius: em, backgroundColor: colors.ring }, fly.checkCircle]}
            />
            <View style={{ position: 'absolute' }}>
              <RunIcon name="check" size={CHECK_TICK * em} color={colors.ring} />
            </View>
            <Animated.View style={[{ position: 'absolute' }, fly.checkCircle]}>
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
 * step's dial at the moment of the move (cornerPose, on the UI thread),
 * fades when the run moves on again, and shrinks away once confirmed.
 */
export const CornerCard = memo(function CornerCard({
  stepIndex,
  stepText,
  value,
  target,
  confirmed,
  stage,
  cardAt,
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
  /** Told where its label's step name and "reps" sit (stage coordinates), so they can fly there. */
  onLabel: (step: number, label: CardLabel) => void;
  /** The stage's top left on screen: the card sits in the screen's corner, outside the stage, but measures itself in the stage's coordinates. */
  stage: { left: number; top: number };
  /** Where the card sits on screen: its left edge, and its bottom edge up from the screen's bottom. */
  cardAt: { left: number; bottom: number };
  colors: RunColors;
  state: MoveState;
  onChange: (step: number, n: number) => void;
  onConfirm: (step: number) => void;
}) {
  const em = 16;
  // Where the card's dial line sits at rest (stage coordinates), and its width. The card is measured on screen.
  const corner = useSharedValue({ cx: 0, cy: 0, width: 1 });
  const [card, setCard] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const [line, setLine] = useState<{ cx: number; cy: number; width: number } | null>(null);
  useEffect(() => {
    if (!card || !line) return;
    corner.value = { cx: card.x - stage.left + line.cx, cy: card.y - stage.top + line.cy, width: line.width };
  }, [card, corner, line, stage]);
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
      left: card.x - stage.left + label.row.x + piece.x,
      cy: card.y - stage.top + label.row.y + piece.y + piece.height / 2,
      width: piece.width,
      height: LABEL_SIZE_STRONG * em,
    });
    onLabel(stepIndex, { name: at(label.name), reps: at(label.reps) });
  }, [card, label, onLabel, stage, stepIndex]);
  // Confirmed in the card: it shrinks away.
  const out = useSharedValue(0);
  useEffect(() => {
    out.value = withTiming(confirmed ? 1 : 0, { duration: confirmed ? 450 : 0, easing: Easing.bezier(0.42, 0, 1, 1) });
  }, [confirmed, out]);
  // Where the card is: worked out once a frame for all its styles.
  const measured = !!card && !!line;
  const place = useDerivedValue(() =>
    measured ? cornerPose(state.scenes.value, state.move.value, state.t.value, stepIndex, corner.value) : null,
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
      testID={`run-corner-${stepIndex}`}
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
          left: cardAt.left,
          bottom: cardAt.bottom,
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
      <DialLine
        value={value}
        target={target}
        em={em}
        colors={colors}
        stepText={stepText}
        onChange={(n) => onChange(stepIndex, n)}
        onConfirm={() => onConfirm(stepIndex)}
        gap={CARD_DIAL_GAP}
        testIDs={{ dial: `run-corner-dial-${stepIndex}`, confirm: `run-corner-confirm-${stepIndex}` }}
        onLayout={(event) => {
          const { x, y, width, height } = event.nativeEvent.layout;
          setLine({ cx: x + width / 2, cy: y + height / 2, width });
        }}
      />
    </Animated.View>
  );
});
