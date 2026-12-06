import type { ReactNode } from 'react';
import { Pressable, Text, View, type ViewStyle } from 'react-native';

import { Icon } from '@/src/components/Icon';

import type { EditorColors } from '../editorColors';
import type { StepSide } from '../routineEditorModel';

/** One half of the switch: what it says and how TalkBack knows it. */
export type SideHalf = {
  testID: string;
  /** What it shows after its icon: its value, or its name and value. */
  text: { name?: string; value: string };
  spoken: string;
  /** The side has a value (it's drawn in ink even when not chosen). */
  set: boolean;
};

/** The switch's sizes: on an open step (a button that shows its chips), or in the panel (a tab). */
const LOOKS = {
  step: { halfHeight: 40, halfRadius: 20, radius: 24, margin: {} as ViewStyle, role: 'button' as const },
  panel: { halfHeight: 48, halfRadius: 22, radius: 26, margin: { marginTop: 4, marginBottom: 6 } as ViewStyle, role: 'tab' as const },
};

/**
 * The Timer | Reps switch (Round 30A): both values side by side, the chosen
 * side outlined. On an open step neither side need be chosen, and choosing
 * one shows its chips; in the panel one side is always chosen.
 */
export function SideSwitch({
  colors,
  look,
  side,
  halves,
  onPick,
}: {
  colors: EditorColors;
  look: keyof typeof LOOKS;
  side: StepSide | null;
  halves: Record<StepSide, SideHalf>;
  onPick: (side: StepSide) => void;
}) {
  const sizes = LOOKS[look];
  const half = (which: StepSide): ReactNode => {
    const { testID: halfID, text, spoken, set } = halves[which];
    const on = side === which;
    const color = on || set ? colors.ink : colors.muted;
    return (
      <Pressable
        key={which}
        testID={halfID}
        accessibilityRole={sizes.role}
        accessibilityLabel={spoken}
        accessibilityState={sizes.role === 'tab' ? { selected: on } : { expanded: on }}
        onPress={() => onPick(which)}
        style={{
          flex: 1,
          minWidth: 0,
          minHeight: sizes.halfHeight,
          borderRadius: sizes.halfRadius,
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
        {text.name ? (
          <Text numberOfLines={1} style={{ color, fontSize: 15, fontWeight: '600' }}>
            {text.name}
          </Text>
        ) : null}
        <Text numberOfLines={1} style={{ color, fontSize: 15, fontWeight: '800', fontVariant: ['tabular-nums'] }}>
          {text.value}
        </Text>
      </Pressable>
    );
  };
  return (
    <View
      accessibilityRole={sizes.role === 'tab' ? 'tablist' : undefined}
      style={{
        flexDirection: 'row',
        gap: 4,
        padding: 3,
        ...sizes.margin,
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: sizes.radius,
        backgroundColor: colors.surface,
      }}
    >
      {half('timer')}
      {half('reps')}
    </View>
  );
}
