import { useEffect, useMemo, useState } from 'react';
import { Pressable, Text, View, type LayoutChangeEvent, type ViewStyle } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { repsWord } from '@/src/features/routines/reps';
import { TARGET_REPS_MAX } from '@/src/features/routines/validation';

import { GLIDE_EASING } from './bezier';
import { RUN_FONT } from './runFonts';
import type { RunColors } from './runColors';
import { RunIcon } from './RunIcons';
import { CHECK_CIRCLE, CHECK_TICK, DIAL_GAP, DIAL_HEIGHT, DIAL_ITEM, DIAL_WIDTH, PICKED_SIZE } from './repsLine';

/** A drag this far (px) is a drag, not a tap. */
const DRAG_SLOP = 4;
const SETTLE = { duration: 250, easing: GLIDE_EASING };

/** The numbers the dial runs to: twice the target, or ten past the count. */
export function dialMax(target: number, value: number) {
  return Math.min(TARGET_REPS_MAX, Math.max(target * 2, value + 10));
}

/** The dial fades its numbers toward both ends (a 28% fade each side). */
function edgeOpacity(fraction: number) {
  'worklet';
  if (fraction < 0 || fraction > 1) return 0;
  if (fraction < 0.28) return fraction / 0.28;
  if (fraction > 0.72) return (1 - fraction) / 0.28;
  return 1;
}

function DialNumber({
  n,
  em,
  offset,
  picked,
  target,
  colors,
  hidden,
  onPick,
}: {
  n: number;
  em: number;
  offset: SharedValue<number>;
  /** The number in the window now (it follows a drag). */
  picked: boolean;
  target: number;
  colors: RunColors;
  hidden: boolean;
  onPick: (n: number) => void;
}) {
  const width = DIAL_WIDTH * em;
  const item = DIAL_ITEM * em;
  // One animated style per number: creating many when a step's dial appears
  // slowed the step change's first frame on the phone.
  const place = useAnimatedStyle(() => {
    const center = width / 2 + n * item - offset.value;
    return { opacity: edgeOpacity(center / width), transform: [{ translateX: center - item / 2 }] };
  });
  return (
    <Animated.View style={[{ position: 'absolute', left: 0, top: 0, width: item, height: DIAL_HEIGHT * em }, place]}>
      <Pressable onPress={() => onPick(n)} style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }} accessible={false}>
        <Text
          style={
            picked
              ? { fontFamily: RUN_FONT.text820, fontSize: em * PICKED_SIZE, color: colors.text, includeFontPadding: false, fontVariant: ['tabular-nums'], opacity: hidden ? 0 : 1 }
              : { fontFamily: RUN_FONT.text700, fontSize: em, color: colors.muted, includeFontPadding: false, fontVariant: ['tabular-nums'] }
          }
        >
          {n}
        </Text>
        {n === target ? (
          <View style={{ position: 'absolute', bottom: 0.15 * em, width: 0.3 * em, height: 0.3 * em, borderRadius: em, backgroundColor: colors.ring }} />
        ) : null}
      </Pressable>
    </Animated.View>
  );
}

/**
 * The reps dial: drag the numbers sideways (or tap one) to change the count.
 * The picked number sits in the window in the middle, bigger; a dot marks
 * the target. With TalkBack, swipe up or down to change it.
 */
export function RepsDial({
  value,
  target,
  em,
  colors,
  stepText,
  onChange,
  hideValue = false,
  testID,
  accessibilityLabel,
  accessibilityValueText,
}: {
  value: number;
  target: number;
  em: number;
  colors: RunColors;
  stepText: string;
  onChange: (n: number) => void;
  /** The picked number is flying in or out (it's drawn by the flight). */
  hideValue?: boolean;
  testID?: string;
  /** What TalkBack reads (default "<step> reps", then the count). */
  accessibilityLabel?: string;
  accessibilityValueText?: string;
}) {
  const item = DIAL_ITEM * em;
  const offset = useSharedValue(value * item);
  const live = useSharedValue(value);
  const start = useSharedValue(value);
  const moved = useSharedValue(false);
  const [shown, setShown] = useState(value);
  const max = dialMax(target, value);

  useEffect(() => {
    live.value = value;
    offset.value = withTiming(value * item, SETTLE);
    setShown(value);
  }, [item, live, offset, value]);

  // A drag starts once the finger has moved sideways; a tap still picks a number.
  const pan = Gesture.Pan()
    .activeOffsetX([-DRAG_SLOP, DRAG_SLOP])
    .onBegin(() => {
      'worklet';
      start.value = live.value;
      moved.value = false;
    })
    .onUpdate((event) => {
      'worklet';
      if (Math.abs(event.translationX) > DRAG_SLOP) moved.value = true;
      offset.value = start.value * item - event.translationX;
      const next = Math.min(max, Math.max(0, start.value - Math.round(event.translationX / item)));
      if (next !== live.value) {
        live.value = next;
        scheduleOnRN(setShown, next);
      }
    })
    .onEnd((event) => {
      'worklet';
      if (!moved.value) return;
      const next = Math.min(max, Math.max(0, start.value - Math.round(event.translationX / item)));
      live.value = next;
      offset.value = withTiming(next * item, SETTLE);
      scheduleOnRN(onChange, next);
    });

  // Only the numbers near the window are drawn.
  const around = useMemo(() => {
    const out: number[] = [];
    for (let n = Math.max(0, shown - 4); n <= Math.min(max, shown + 4); n++) out.push(n);
    return out;
  }, [max, shown]);

  return (
    <GestureDetector gesture={pan}>
      <View
        testID={testID}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={accessibilityLabel ?? `${stepText} reps`}
        accessibilityHint="Swipe up or down to change"
        accessibilityValue={{ min: 0, max, now: value, text: accessibilityValueText ?? String(value) }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === 'increment') onChange(Math.min(max, value + 1));
          if (event.nativeEvent.actionName === 'decrement') onChange(Math.max(0, value - 1));
        }}
        style={{ width: DIAL_WIDTH * em, height: DIAL_HEIGHT * em }}
      >
        <View
          style={{
            position: 'absolute',
            left: (DIAL_WIDTH * em - 2.4 * em) / 2,
            top: 0,
            bottom: 0,
            width: 2.4 * em,
            borderRadius: 0.7 * em,
            backgroundColor: colors.ringCenter,
            borderWidth: 1,
            borderColor: colors.border,
            boxShadow: '0 8px 22px rgba(10,30,24,0.12)',
          }}
        />
        {around.map((n) => (
          <DialNumber
            key={n}
            n={n}
            em={em}
            offset={offset}
            picked={n === shown}
            target={target}
            colors={colors}
            hidden={hideValue}
            onPick={(picked) => {
              if (!moved.value) onChange(picked);
            }}
          />
        ))}
      </View>
    </GestureDetector>
  );
}

/** The round ✓ that confirms a count. */
export function ConfirmButton({
  em,
  colors,
  onPress,
  hidden = false,
  label,
  testID,
}: {
  em: number;
  colors: RunColors;
  onPress: () => void;
  hidden?: boolean;
  label: string;
  testID?: string;
}) {
  const size = CHECK_CIRCLE * em;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={6}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: colors.ring,
        alignItems: 'center',
        justifyContent: 'center',
        boxShadow: '0 6px 16px rgba(10,30,24,0.18)',
        opacity: hidden ? 0 : 1,
      }}
    >
      <RunIcon name="check" size={CHECK_TICK * em} color="#ffffff" />
    </Pressable>
  );
}

/** What TalkBack reads for a step's confirmed reps (on the run and on "All done"). */
export function confirmedRepsLabel(stepText: string, value: number, target: number) {
  return `${stepText}, ${value} of ${target} ${repsWord(target)}, confirmed`;
}

/**
 * A count waiting for its ✓: the dial and, beside it, the ✓ that confirms the
 * picked number. A step's reps, its corner card and "All done" each show one.
 */
export function DialLine({
  value,
  target,
  em,
  colors,
  stepText,
  onChange,
  onConfirm,
  gap = DIAL_GAP,
  hidden = false,
  testIDs,
  dialAccessibility,
  style,
  onLayout,
  pointerEvents,
}: {
  value: number;
  target: number;
  em: number;
  colors: RunColors;
  stepText: string;
  onChange: (n: number) => void;
  onConfirm: () => void;
  /** The gap between the dial and its ✓, in em. */
  gap?: number;
  /** The picked number and the ✓ are flying in or out (drawn by the flight). */
  hidden?: boolean;
  testIDs?: { dial: string; confirm: string };
  /** What TalkBack reads for the dial, when not "<step> reps" and the count. */
  dialAccessibility?: { label: string; value: string };
  style?: ViewStyle;
  onLayout?: (event: LayoutChangeEvent) => void;
  pointerEvents?: 'auto' | 'none';
}) {
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'center', gap: gap * em }, style]} onLayout={onLayout} pointerEvents={pointerEvents}>
      <RepsDial
        value={value}
        target={target}
        em={em}
        colors={colors}
        stepText={stepText}
        onChange={onChange}
        hideValue={hidden}
        testID={testIDs?.dial}
        accessibilityLabel={dialAccessibility?.label}
        accessibilityValueText={dialAccessibility?.value}
      />
      <ConfirmButton em={em} colors={colors} onPress={onConfirm} hidden={hidden} label={`Confirm ${value} ${repsWord(value)}`} testID={testIDs?.confirm} />
    </View>
  );
}

/** The reps label's text size, in em: under a dial, and (strong) on a corner card. */
export const LABEL_SIZE = 0.62;
export const LABEL_SIZE_STRONG = 0.72;

export function RepsLabel({ text, em, colors, strong = false }: { text: string; em: number; colors: RunColors; strong?: boolean }) {
  return (
    <Text
      numberOfLines={1}
      style={{
        fontFamily: strong ? RUN_FONT.text800 : RUN_FONT.text700,
        fontSize: (strong ? LABEL_SIZE_STRONG : LABEL_SIZE) * em,
        letterSpacing: strong ? 0 : 0.02 * LABEL_SIZE * em,
        color: colors.muted,
        includeFontPadding: false,
      }}
    >
      {text}
    </Text>
  );
}
