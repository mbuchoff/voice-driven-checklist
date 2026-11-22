import { useEffect, useRef, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

import { Icon } from '@/src/components/Icon';

import type { EditorColors } from '../editorColors';
import type { StepSide } from '../routineEditorModel';
import { formatTimerLong } from '../timerFormat';
import { stepCaption, stepWords, type StepperState } from '../timers';
import { EditorSheet, SheetActions, SheetButton, SheetTitle } from './EditorSheet';
import { repsWords } from './TimeBadge';
import { PanelQuickPicks } from './TimerChips';

/** A held − or + presses again after this long, then repeatedly. */
export const HOLD_REPEAT_DELAY_MS = 400;
export const HOLD_REPEAT_MS = 150;
/** A reps − or + held this many repeats moves by five from then on. */
export const REPS_FAST_AFTER_REPEATS = 10;

function StepperButton({
  colors,
  testID,
  label,
  caption,
  icon,
  disabled,
  onPress,
}: {
  colors: EditorColors;
  testID: string;
  label: string;
  caption: string;
  icon: 'minus' | 'plus';
  disabled: boolean;
  /** `repeats` counts the presses a hold has made so far (0 for the touch itself). */
  onPress: (repeats: number) => void;
}) {
  const delay = useRef<ReturnType<typeof setTimeout> | null>(null);
  const repeat = useRef<ReturnType<typeof setInterval> | null>(null);
  const pressRef = useRef(onPress);
  pressRef.current = onPress;
  const stop = () => {
    if (delay.current) clearTimeout(delay.current);
    if (repeat.current) clearInterval(repeat.current);
    delay.current = null;
    repeat.current = null;
  };
  useEffect(() => stop, []);
  return (
    <View style={{ alignItems: 'center', gap: 4 }}>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled }}
        // TalkBack's double-tap steps once; a finger steps on touch and repeats while held.
        accessibilityActions={[{ name: 'activate' }]}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === 'activate' && !disabled) pressRef.current(0);
        }}
        onPressIn={() => {
          if (disabled) return;
          pressRef.current(0);
          stop();
          let repeats = 0;
          delay.current = setTimeout(() => {
            repeat.current = setInterval(() => pressRef.current(++repeats), HOLD_REPEAT_MS);
          }, HOLD_REPEAT_DELAY_MS);
        }}
        onPressOut={stop}
        style={{
          width: 56,
          height: 56,
          borderRadius: 28,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface,
          alignItems: 'center',
          justifyContent: 'center',
          opacity: disabled ? 0.4 : 1,
        }}
      >
        <Icon name={icon} color={colors.ink} size={22} strokeWidth={2.5} />
      </Pressable>
      <Text
        accessible={false}
        style={{ color: colors.muted, fontSize: 15, lineHeight: 18, fontWeight: '700', fontVariant: ['tabular-nums'] }}
      >
        {caption}
      </Text>
    </View>
  );
}

/** − value +, the value between the two buttons. */
function StepperRow({
  minus,
  plus,
  label,
  children,
}: {
  minus: ReactNode;
  plus: ReactNode;
  label: string;
  children: ReactNode;
}) {
  return (
    <View
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'center', gap: 18, paddingTop: 6, paddingBottom: 4 }}
    >
      {minus}
      <View style={{ minWidth: 130, height: 56, alignItems: 'center', justifyContent: 'center' }}>{children}</View>
      {plus}
    </View>
  );
}

/** The panel's Timer | Reps switch, each half showing its value. */
function PanelSwitch({
  colors,
  side,
  timerSeconds,
  targetReps,
  onSide,
}: {
  colors: EditorColors;
  side: StepSide;
  timerSeconds: number | null;
  targetReps: number | null;
  onSide: (side: StepSide) => void;
}) {
  const half = (which: StepSide) => {
    const on = side === which;
    const set = which === 'timer' ? !!timerSeconds : targetReps != null;
    const value = which === 'timer'
      ? (timerSeconds ? formatTimerLong(timerSeconds) : 'Off')
      : (targetReps != null ? String(targetReps) : 'Off');
    const color = on || set ? colors.ink : colors.muted;
    return (
      <Pressable
        key={which}
        testID={`panel-switch-${which}`}
        accessibilityRole="tab"
        accessibilityLabel={which === 'timer' ? `Timer: ${value}` : `Reps: ${value}`}
        accessibilityState={{ selected: on }}
        onPress={() => onSide(which)}
        style={{
          flex: 1,
          minWidth: 0,
          minHeight: 48,
          borderRadius: 22,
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
        <Text numberOfLines={1} style={{ color, fontSize: 15, fontWeight: '600' }}>
          {which === 'timer' ? 'Timer' : 'Reps'}
        </Text>
        <Text numberOfLines={1} style={{ color, fontSize: 15, fontWeight: '800', fontVariant: ['tabular-nums'] }}>
          {value}
        </Text>
      </Pressable>
    );
  };
  return (
    <View
      accessibilityRole="tablist"
      style={{
        flexDirection: 'row',
        gap: 4,
        padding: 3,
        marginTop: 4,
        marginBottom: 6,
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: 26,
        backgroundColor: colors.surface,
      }}
    >
      {half('timer')}
      {half('reps')}
    </View>
  );
}

/** A reps quick pick, or "No reps" (null). */
function RepsPick({
  colors,
  reps,
  checked,
  onPress,
}: {
  colors: EditorColors;
  reps: number | null;
  checked: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      testID={`panel-reps-chip-${reps ?? 'none'}`}
      accessibilityRole="radio"
      accessibilityLabel={reps == null ? 'No reps' : repsWords(reps)}
      accessibilityState={{ checked }}
      onPress={onPress}
      style={{
        minHeight: 44,
        paddingHorizontal: 10,
        borderWidth: 1,
        borderColor: checked ? colors.ink : colors.border,
        borderRadius: 22,
        backgroundColor: checked ? colors.fill : colors.surface,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text style={{ color: checked ? colors.ink : colors.text, fontSize: 17, fontWeight: '700', fontVariant: ['tabular-nums'] }}>
        {reps == null ? 'No reps' : reps}
      </Text>
    </Pressable>
  );
}

/**
 * The step's panel, opened by ⋯ (Round 30A2): the step's words, a Timer |
 * Reps switch showing both values, and the chosen side's − value +, quick
 * picks ending in "No timer" or "No reps", and one Done.
 */
export function TimerPanel({
  colors,
  stepNumber,
  stepText,
  side,
  value,
  stepper,
  quickPicks,
  targetReps,
  repsPicks,
  onSide,
  onStep,
  onPick,
  onStepReps,
  onPickReps,
  onDone,
}: {
  colors: EditorColors;
  stepNumber: number;
  stepText: string;
  side: StepSide;
  value: number | null;
  stepper: StepperState;
  quickPicks: number[];
  targetReps: number | null;
  repsPicks: number[];
  onSide: (side: StepSide) => void;
  onStep: (dir: -1 | 1) => void;
  /** A time, or null for "No timer". */
  onPick: (seconds: number | null) => void;
  onStepReps: (dir: -1 | 1, size: 1 | 5) => void;
  /** A count, or null for "No reps". */
  onPickReps: (reps: number | null) => void;
  onDone: () => void;
}) {
  const fast = (repeats: number): 1 | 5 => (repeats > REPS_FAST_AFTER_REPEATS ? 5 : 1);
  return (
    <EditorSheet colors={colors} onDismiss={onDone} testID="timer-panel" accessibilityLabel="Timer and reps">
      {/* One block, so the sheet's gap doesn't space out the panel's parts. */}
      <View>
        <SheetTitle colors={colors}>{stepText.trim() || `Step ${stepNumber}`}</SheetTitle>
        <Text
          numberOfLines={1}
          style={{ color: colors.muted, fontSize: 16, lineHeight: 19, marginTop: -4, marginBottom: 6 }}
        >
          {`Step ${stepNumber}`}
        </Text>
        <PanelSwitch colors={colors} side={side} timerSeconds={value} targetReps={targetReps} onSide={onSide} />
        {side === 'timer' ? (
          <>
            <StepperRow
              label="Timer length"
              minus={(
                <StepperButton
                  colors={colors}
                  testID="timer-minus"
                  icon="minus"
                  label={`Subtract ${stepWords(stepper, -1)}`}
                  caption={stepCaption(stepper, -1)}
                  disabled={!value}
                  onPress={() => onStep(-1)}
                />
              )}
              plus={(
                <StepperButton
                  colors={colors}
                  testID="timer-plus"
                  icon="plus"
                  label={`Add ${stepWords(stepper, 1)}`}
                  caption={stepCaption(stepper, 1)}
                  disabled={false}
                  onPress={() => onStep(1)}
                />
              )}
            >
              <Text
                testID="timer-readout"
                accessibilityLiveRegion="polite"
                style={{
                  fontSize: 30,
                  lineHeight: 36,
                  fontWeight: value ? '800' : '700',
                  color: value ? colors.ink : colors.muted,
                  fontVariant: ['tabular-nums'],
                }}
              >
                {value ? formatTimerLong(value) : 'Off'}
              </Text>
            </StepperRow>
            <PanelQuickPicks colors={colors} candidates={quickPicks} selected={value} onPick={onPick} />
          </>
        ) : (
          <>
            <StepperRow
              label="Reps"
              minus={(
                <StepperButton
                  colors={colors}
                  testID="reps-minus"
                  icon="minus"
                  label="One fewer rep"
                  caption="−1"
                  disabled={targetReps == null}
                  onPress={(repeats) => onStepReps(-1, fast(repeats))}
                />
              )}
              plus={(
                <StepperButton
                  colors={colors}
                  testID="reps-plus"
                  icon="plus"
                  label="One more rep"
                  caption="+1"
                  disabled={false}
                  onPress={(repeats) => onStepReps(1, fast(repeats))}
                />
              )}
            >
              <Text
                testID="reps-readout"
                accessibilityLiveRegion="polite"
                style={{
                  fontSize: 30,
                  lineHeight: 36,
                  fontWeight: targetReps != null ? '800' : '700',
                  color: targetReps != null ? colors.ink : colors.muted,
                  fontVariant: ['tabular-nums'],
                }}
              >
                {targetReps != null ? String(targetReps) : 'Off'}
                {targetReps != null ? (
                  <Text style={{ fontSize: 15, fontWeight: '700', color: colors.muted }}>
                    {targetReps === 1 ? ' rep' : ' reps'}
                  </Text>
                ) : null}
              </Text>
            </StepperRow>
            <View
              accessibilityRole="radiogroup"
              accessibilityLabel="Quick rep counts"
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                justifyContent: 'center',
                gap: 6,
                paddingTop: 6,
                paddingBottom: 12,
                minHeight: 62,
              }}
            >
              {repsPicks.map((reps) => (
                <RepsPick key={reps} colors={colors} reps={reps} checked={targetReps === reps} onPress={() => onPickReps(reps)} />
              ))}
              <RepsPick colors={colors} reps={null} checked={targetReps == null} onPress={() => onPickReps(null)} />
            </View>
          </>
        )}
        <SheetActions>
          <SheetButton colors={colors} variant="done" label="Done" testID="timer-done" onPress={onDone} />
        </SheetActions>
      </View>
    </EditorSheet>
  );
}
