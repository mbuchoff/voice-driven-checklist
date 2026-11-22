import { useEffect, useState } from 'react';
import { Pressable, Text, View, useWindowDimensions } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import type { Step } from '@/src/features/routines/types';

import { ConfirmButton, DIAL_WIDTH, RepsDial, repsWord } from './RepsDial';
import { Backdrop } from './RunChrome';
import { RUN_COLORS } from './runColors';
import { RUN_FONT, useRunFonts } from './runFonts';
import { RunIcon } from './RunIcons';
import { useRunClock } from './useRunClock';

/** The rows' font size: their dials are sized in it. */
const ROW_EM = 18;
const LINE_WIDTH = (DIAL_WIDTH + 0.35 + 1.9) * ROW_EM;

/**
 * "All done": a finished run's reps, one row per step with reps. A confirmed
 * row shows its number and ✓ (tap to change it); the others show their dial
 * and ✓. Back to Routines saves the confirmed reps as each step's target and
 * leaves; it waits until every row is confirmed.
 */
export function AllDone({
  title,
  steps,
  reps,
  confirmed,
  scheme,
  onSetReps,
  onConfirm,
  onReopen,
  onFinish,
}: {
  title: string;
  steps: readonly Step[];
  reps: Record<number, number>;
  confirmed: Record<number, boolean>;
  scheme: 'light' | 'dark';
  onSetReps: (index: number, reps: number) => void;
  onConfirm: (index: number) => void;
  onReopen: (index: number) => void;
  onFinish: () => void | Promise<void>;
}) {
  const colors = RUN_COLORS[scheme];
  const fontsReady = useRunFonts();
  const window = useWindowDimensions();
  const clock = useRunClock();
  const alarm = useSharedValue(0);
  const [finishing, setFinishing] = useState(false);
  const rows = steps.map((step, index) => ({ step, index })).filter(({ step }) => step.targetReps != null);
  const ready = rows.every(({ index }) => confirmed[index]);

  // The screen fades in and its content rises into place.
  const shown = useSharedValue(0);
  const rise = useSharedValue(0);
  useEffect(() => {
    shown.value = withTiming(1, { duration: 450, easing: Easing.bezier(0.25, 0.1, 0.25, 1) });
    rise.value = withTiming(1, { duration: 500, easing: Easing.bezier(0.22, 0.75, 0.2, 1) });
  }, [rise, shown]);
  const fade = useAnimatedStyle(() => ({ opacity: shown.value }));
  const lift = useAnimatedStyle(() => ({ transform: [{ translateY: 10 * (1 - rise.value) }] }));

  // Text waits for the fonts (Android keeps a text's first measurement).
  if (!fontsReady) return <View style={{ flex: 1, backgroundColor: colors.background2 }} />;

  return (
    <Animated.View testID="completion-screen" style={[{ flex: 1, backgroundColor: colors.background2 }, fade]}>
      <Backdrop width={window.width} height={window.height} colors={colors} clock={clock} alarm={alarm} lines={false} />
      <View testID="completion-content" style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16 }}>
        <Animated.Text
          accessibilityRole="header"
          style={[{ fontFamily: RUN_FONT.display700, fontSize: 52, letterSpacing: -1.5, color: colors.text, includeFontPadding: false }, lift]}
        >
          All done
        </Animated.Text>
        <Animated.Text style={[{ fontFamily: RUN_FONT.text400, fontSize: 17, color: colors.muted }, lift]}>
          {title} · {steps.length} {steps.length === 1 ? 'step' : 'steps'}
        </Animated.Text>
        {rows.length ? (
          <Animated.View style={[{ alignItems: 'center', gap: 6 }, lift]}>
            {rows.map(({ step, index }) => {
              const target = step.targetReps!;
              const value = reps[index] ?? target;
              const done = !!confirmed[index];
              return (
                <View key={step.id} testID={`completion-row-${index}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <Text numberOfLines={1} style={{ minWidth: 90, maxWidth: 260, textAlign: 'right', fontFamily: RUN_FONT.text750, fontSize: 18, color: colors.text }}>
                    {step.text}
                  </Text>
                  {done ? (
                    <Pressable
                      testID={`completion-confirmed-${index}`}
                      accessibilityRole="button"
                      accessibilityLabel={`${step.text}, ${value} of ${target}, confirmed`}
                      accessibilityHint="Double-tap to change"
                      onPress={() => onReopen(index)}
                      style={{ width: LINE_WIDTH, height: 2.3 * ROW_EM, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 0.35 * ROW_EM }}
                    >
                      <Text style={{ fontFamily: RUN_FONT.text800, fontSize: 1.35 * ROW_EM, color: colors.text, fontVariant: ['tabular-nums'] }}>{value}</Text>
                      <RunIcon name="check" size={ROW_EM} color={colors.ring} />
                    </Pressable>
                  ) : (
                    <View style={{ width: LINE_WIDTH, flexDirection: 'row', alignItems: 'center', gap: 0.35 * ROW_EM }}>
                      <RepsDial
                        value={value}
                        target={target}
                        em={ROW_EM}
                        colors={colors}
                        stepText={step.text}
                        onChange={(n) => onSetReps(index, n)}
                        testID={`completion-dial-${index}`}
                        accessibilityLabel={step.text}
                        accessibilityValueText={`${value} of ${target}, not confirmed`}
                      />
                      <ConfirmButton
                        em={ROW_EM}
                        colors={colors}
                        onPress={() => onConfirm(index)}
                        label={`Confirm ${value} ${repsWord(value)}`}
                        testID={`completion-confirm-${index}`}
                      />
                    </View>
                  )}
                  <Text style={{ fontFamily: RUN_FONT.text700, fontSize: 13, color: colors.muted }}>of {target}</Text>
                </View>
              );
            })}
          </Animated.View>
        ) : null}
        <Animated.View style={[{ alignItems: 'center', gap: 8 }, lift]}>
          <Pressable
            testID="completion-return"
            accessibilityRole="button"
            accessibilityState={{ disabled: !ready || finishing }}
            disabled={!ready || finishing}
            onPress={async () => {
              setFinishing(true);
              try {
                await onFinish();
              } finally {
                setFinishing(false);
              }
            }}
            style={({ pressed }) => ({
              height: 56,
              paddingHorizontal: 28,
              borderRadius: 18,
              backgroundColor: colors.accent,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: ready ? 1 : 0.4,
              transform: [{ scale: pressed ? 0.97 : 1 }],
            })}
          >
            <Text style={{ fontFamily: RUN_FONT.text800, fontSize: 16, color: colors.onAccent }}>Back to Routines</Text>
          </Pressable>
          {!ready ? (
            <Text testID="completion-hint" style={{ fontFamily: RUN_FONT.text700, fontSize: 13, color: colors.muted }}>
              Confirm the reps above to finish
            </Text>
          ) : null}
        </Animated.View>
      </View>
    </Animated.View>
  );
}
