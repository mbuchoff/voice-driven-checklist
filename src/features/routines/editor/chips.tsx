import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { Icon } from '@/src/components/Icon';

import type { EditorColors } from '../editorColors';
import { CHIP_FOLD_MS, CSS_EASE } from '../motion';
import { repsWords } from '../reps';
import { CHIP_STRIP_INSET } from './stepRowMetrics';

/** How a set of chips looks: their height, side padding, text size and the gap between them. */
export type ChipLook = {
  minHeight: number;
  paddingHorizontal: number;
  fontSize: number;
  gap: number;
};

/** The chips under an open step's words, stretching to fill their line, with a ⋯ at the end. */
export const STRIP_LOOK: ChipLook = { minHeight: 44, paddingHorizontal: 6, fontSize: 16, gap: 4 };
/** The panel's quick picks: centered, no ⋯. */
export const PANEL_LOOK: ChipLook = { minHeight: 44, paddingHorizontal: 10, fontSize: 17, gap: 6 };
/** The ⋯ chip's width. */
export const MORE_WIDTH = 44;

/** One quick pick: a time, a count, or "No timer" / "No reps". */
export function Chip({
  colors,
  look,
  label,
  spoken,
  checked,
  grow,
  tabular,
  onPress,
  testID,
}: {
  colors: EditorColors;
  look: ChipLook;
  /** What it shows, and what TalkBack reads. */
  label: string;
  spoken: string;
  checked: boolean;
  /** Takes a share of the line's spare width. */
  grow?: boolean;
  /** Its digits are all as wide (counts). */
  tabular?: boolean;
  onPress?: () => void;
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="radio"
      accessibilityLabel={spoken}
      accessibilityState={{ checked }}
      onPress={onPress}
      style={{
        flexGrow: grow ? 1 : 0,
        minHeight: look.minHeight,
        paddingHorizontal: look.paddingHorizontal,
        borderWidth: 1,
        borderColor: checked ? colors.ink : colors.border,
        borderRadius: look.minHeight / 2,
        backgroundColor: checked ? colors.fill : colors.surface,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text
        numberOfLines={1}
        style={{
          color: checked ? colors.ink : colors.text,
          fontSize: look.fontSize,
          fontWeight: '700',
          fontVariant: tabular ? ['tabular-nums'] : undefined,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/** A count's quick pick, or "No reps" for none; its digits are all as wide. */
export function RepsChip({ reps, ...chip }: Omit<ComponentProps<typeof Chip>, 'label' | 'spoken' | 'tabular'> & { reps: number | null }) {
  return <Chip {...chip} tabular label={reps == null ? 'No reps' : String(reps)} spoken={reps == null ? 'No reps' : repsWords(reps)} />;
}

/** A step's chips under it (times or rep counts): a radio group that folds open, ending in ⋯. */
export function ChipStrip({
  shown,
  testID,
  label,
  colors,
  more,
  children,
}: {
  shown: boolean;
  testID: string;
  /** What TalkBack calls the group. */
  label: string;
  colors: EditorColors;
  /** The ⋯ that opens the panel. */
  more: { testID: string; label: string; onPress: () => void };
  children: ReactNode;
}) {
  return (
    <Fold shown={shown}>
      <View
        testID={shown ? testID : undefined}
        accessibilityRole="radiogroup"
        accessibilityLabel={label}
        style={{ paddingTop: 8, paddingBottom: 6, paddingLeft: CHIP_STRIP_INSET, flexDirection: 'row', flexWrap: 'wrap', gap: STRIP_LOOK.gap }}
      >
        {children}
        <MoreChip colors={colors} testID={more.testID} label={more.label} onPress={more.onPress} />
      </View>
    </Fold>
  );
}

/** The ⋯ at the end of a step's chips: the panel, for any value. */
export function MoreChip({ colors, label, onPress, testID }: { colors: EditorColors; label: string; onPress: () => void; testID: string }) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={{
        width: MORE_WIDTH,
        minHeight: STRIP_LOOK.minHeight,
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: STRIP_LOOK.minHeight / 2,
        backgroundColor: colors.surface,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name="more" color={colors.text} size={20} />
    </Pressable>
  );
}

/**
 * Folds its content open under an open step's words, and away again. What it
 * last showed stays while it folds away (so chips fold away with ⋯ instead of
 * vanishing as it starts to close), hidden from TalkBack.
 */
export function Fold({ shown, children }: { shown: boolean; children: ReactNode }) {
  const [contentHeight, setContentHeight] = useState(0);
  const height = useSharedValue(0);
  // The children last shown stay while it folds away.
  const kept = useRef<ReactNode>(children);
  useLayoutEffect(() => {
    if (shown) kept.current = children;
  });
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
