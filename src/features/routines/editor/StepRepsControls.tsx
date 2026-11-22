import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { Icon } from '@/src/components/Icon';

import type { EditorColors } from '../editorColors';
import { CHIP_FOLD_MS, CSS_EASE } from '../motion';
import type { StepSide } from '../routineEditorModel';
import { formatTimerLong, formatTimerWords } from '../timerFormat';
import { CHIP_STRIP_INSET } from './stepRowMetrics';
import { repsWords } from './TimeBadge';

/**
 * Folds its content open under an open step's words, and away again, the
 * way the time chips do. What it showed stays while it folds away.
 */
export function Fold({ shown, children }: { shown: boolean; children: ReactNode }) {
  const [contentHeight, setContentHeight] = useState(0);
  const height = useSharedValue(0);
  // What it last showed, kept on screen while it folds away.
  const kept = useRef<ReactNode>(children);
  if (shown) kept.current = children;
  useEffect(() => {
    height.value = withTiming(shown ? contentHeight : 0, { duration: CHIP_FOLD_MS, easing: CSS_EASE });
  }, [contentHeight, height, shown]);
  const foldStyle = useAnimatedStyle(() => ({ height: height.value }));
  return (
    <Animated.View
      style={[{ overflow: 'hidden' }, foldStyle]}
      accessibilityElementsHidden={!shown}
      importantForAccessibility={shown ? 'auto' : 'no-hide-descendants'}
    >
      <View
        style={{ position: 'absolute', left: 0, right: 0, top: 0 }}
        onLayout={(event) => setContentHeight(event.nativeEvent.layout.height)}
      >
        {shown ? children : kept.current}
      </View>
    </Animated.View>
  );
}

/**
 * The open step's Timer | Reps switch (Round 30A): both values side by side,
 * each half showing its own chips when tapped, and hiding them when tapped
 * again. Neither half is chosen when the step opens.
 */
export function StepSwitch({
  colors,
  index,
  shown,
  stepNumber,
  timerSeconds,
  targetReps,
  side,
  onPick,
}: {
  colors: EditorColors;
  index: number;
  shown: boolean;
  stepNumber: number;
  timerSeconds: number | null;
  targetReps: number | null;
  side: StepSide | null;
  onPick: (side: StepSide) => void;
}) {
  const half = (which: StepSide) => {
    const on = side === which;
    const set = which === 'timer' ? !!timerSeconds : targetReps != null;
    const label = which === 'timer'
      ? (timerSeconds ? formatTimerLong(timerSeconds) : 'No timer')
      : (targetReps != null ? repsWords(targetReps) : 'No reps');
    const spoken = which === 'timer'
      ? `Timer: ${timerSeconds ? formatTimerWords(timerSeconds) : 'none'}. ${on ? 'Hide' : 'Show'} times`
      : `Reps: ${targetReps != null ? repsWords(targetReps) : 'none'}. ${on ? 'Hide' : 'Show'} rep counts`;
    const color = on || set ? colors.ink : colors.muted;
    return (
      <Pressable
        key={which}
        testID={`step-switch-${index}-${which}`}
        accessibilityRole="button"
        accessibilityLabel={spoken}
        accessibilityState={{ expanded: on }}
        onPress={() => onPick(which)}
        style={{
          flex: 1,
          minWidth: 0,
          minHeight: 40,
          borderRadius: 20,
          borderWidth: 1.5,
          borderColor: on ? colors.ink : 'transparent',
          backgroundColor: on ? colors.fill : 'transparent',
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
        }}
      >
        <Icon name={which === 'timer' ? 'clock' : 'tally'} color={color} size={16} strokeWidth={2.4} />
        <Text
          numberOfLines={1}
          style={{ color, fontSize: 15, fontWeight: '800', fontVariant: ['tabular-nums'] }}
        >
          {label}
        </Text>
      </Pressable>
    );
  };
  return (
    <Fold shown={shown}>
      <View
        testID={shown ? `step-switch-${index}` : undefined}
        accessibilityLabel={`Timer and reps for step ${stepNumber}`}
        style={{ paddingTop: 8, paddingBottom: 6, paddingLeft: CHIP_STRIP_INSET, paddingRight: 10 }}
      >
        <View
          style={{
            flexDirection: 'row',
            gap: 4,
            padding: 3,
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: 24,
            backgroundColor: colors.surface,
          }}
        >
          {half('timer')}
          {half('reps')}
        </View>
      </View>
    </Fold>
  );
}

/** The step strip's chip look (TimerChips' STRIP_LOOK). */
const STRIP = { minHeight: 44, paddingHorizontal: 6, fontSize: 16, gap: 4 } as const;

/**
 * The open step's rep chips, under its switch: "No reps", its own count among
 * 5, 10, 15 and 20, stretching to fill their line, and ⋯ for any number.
 */
export function StepRepsChips({
  colors,
  index,
  shown,
  stepNumber,
  candidates,
  selected,
  onPick,
  onMore,
}: {
  colors: EditorColors;
  index: number;
  shown: boolean;
  stepNumber: number;
  /** Fixed while the step is open. */
  candidates: readonly number[];
  selected: number | null;
  onPick: (reps: number | null) => void;
  onMore: () => void;
}) {
  const chip = (reps: number | null) => {
    const checked = selected === reps;
    return (
      <Pressable
        key={reps ?? 'none'}
        testID={`step-reps-chip-${index}-${reps ?? 'none'}`}
        accessibilityRole="radio"
        accessibilityLabel={reps == null ? 'No reps' : repsWords(reps)}
        accessibilityState={{ checked }}
        onPress={() => onPick(reps)}
        style={{
          flexGrow: 1,
          minHeight: STRIP.minHeight,
          paddingHorizontal: STRIP.paddingHorizontal,
          borderWidth: 1,
          borderColor: checked ? colors.ink : colors.border,
          borderRadius: STRIP.minHeight / 2,
          backgroundColor: checked ? colors.fill : colors.surface,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text
          numberOfLines={1}
          style={{
            color: checked ? colors.ink : colors.text,
            fontSize: STRIP.fontSize,
            fontWeight: '700',
            fontVariant: ['tabular-nums'],
          }}
        >
          {reps == null ? 'No reps' : reps}
        </Text>
      </Pressable>
    );
  };
  return (
    <Fold shown={shown}>
      <View
        testID={shown ? `step-reps-chips-${index}` : undefined}
        accessibilityRole="radiogroup"
        accessibilityLabel={`Reps for step ${stepNumber}`}
        style={{
          paddingTop: 8,
          paddingBottom: 6,
          paddingLeft: CHIP_STRIP_INSET,
          flexDirection: 'row',
          flexWrap: 'wrap',
          gap: STRIP.gap,
        }}
      >
        {chip(null)}
        {candidates.map(chip)}
        <Pressable
          testID={`step-reps-more-${index}`}
          accessibilityRole="button"
          accessibilityLabel="More rep counts"
          onPress={onMore}
          style={{
            width: 44,
            minHeight: STRIP.minHeight,
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: STRIP.minHeight / 2,
            backgroundColor: colors.surface,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name="more" color={colors.text} size={20} />
        </Pressable>
      </View>
    </Fold>
  );
}
