import { useEffect, useRef, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

import { Icon } from '@/src/components/Icon';

import type { EditorColors } from '../editorColors';
import { repsWord, repsWords } from '../reps';
import type { StepSide } from '../routineEditorModel';
import { formatTimerLong } from '../timerFormat';
import { stepCaption, stepWords, type StepperState } from '../timers';
import { Chip, PANEL_LOOK } from './chips';
import { EditorSheet, SheetActions, SheetButton, SheetTitle } from './EditorSheet';
import { SideSwitch } from './SideSwitch';
import { PanelQuickPicks } from './TimerChips';

/** A held − or + presses again after this long, then repeatedly. */
export const HOLD_REPEAT_DELAY_MS = 400;
export const HOLD_REPEAT_MS = 150;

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

/** The chosen side's value, between its − and +: bold when set, "Off" when not. */
function Readout({ colors, testID, value, unit }: { colors: EditorColors; testID: string; value: string | null; unit?: string }) {
  return (
    <Text
      testID={testID}
      accessibilityLiveRegion="polite"
      style={{
        fontSize: 30,
        lineHeight: 36,
        fontWeight: value != null ? '800' : '700',
        color: value != null ? colors.ink : colors.muted,
        fontVariant: ['tabular-nums'],
      }}
    >
      {value ?? 'Off'}
      {value != null && unit ? <Text style={{ fontSize: 15, fontWeight: '700', color: colors.muted }}>{` ${unit}`}</Text> : null}
    </Text>
  );
}

/** The panel's timer side: − length +, and the quick picks ending in "No timer". */
function TimerSide({
  colors,
  value,
  stepper,
  quickPicks,
  onStep,
  onPick,
}: {
  colors: EditorColors;
  value: number | null;
  stepper: StepperState;
  quickPicks: number[];
  onStep: (dir: -1 | 1) => void;
  onPick: (seconds: number | null) => void;
}) {
  return (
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
        <Readout colors={colors} testID="timer-readout" value={value ? formatTimerLong(value) : null} />
      </StepperRow>
      <PanelQuickPicks colors={colors} candidates={quickPicks} selected={value} onPick={onPick} />
    </>
  );
}

/** The panel's reps side: − count + (faster when held), and the quick picks ending in "No reps". */
function RepsSide({
  colors,
  targetReps,
  repsPicks,
  onStepReps,
  onPickReps,
}: {
  colors: EditorColors;
  targetReps: number | null;
  repsPicks: number[];
  onStepReps: (dir: -1 | 1, repeats: number) => void;
  onPickReps: (reps: number | null) => void;
}) {
  const pick = (reps: number | null) => (
    <Chip
      key={reps ?? 'none'}
      testID={`panel-reps-chip-${reps ?? 'none'}`}
      colors={colors}
      look={PANEL_LOOK}
      label={reps == null ? 'No reps' : String(reps)}
      spoken={reps == null ? 'No reps' : repsWords(reps)}
      checked={targetReps === reps}
      tabular
      onPress={() => onPickReps(reps)}
    />
  );
  return (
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
            onPress={(repeats) => onStepReps(-1, repeats)}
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
            onPress={(repeats) => onStepReps(1, repeats)}
          />
        )}
      >
        <Readout
          colors={colors}
          testID="reps-readout"
          value={targetReps != null ? String(targetReps) : null}
          unit={targetReps != null ? repsWord(targetReps) : undefined}
        />
      </StepperRow>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel="Quick rep counts"
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          justifyContent: 'center',
          gap: PANEL_LOOK.gap,
          paddingTop: 6,
          paddingBottom: 12,
          minHeight: PANEL_LOOK.minHeight + 18,
        }}
      >
        {repsPicks.map(pick)}
        {pick(null)}
      </View>
    </>
  );
}

/**
 * The step's panel, opened by ⋯ (Round 30A2): the step's words, a Timer |
 * Reps switch showing both values, and the chosen side's − value +, quick
 * picks ending in "No timer" or "No reps", and one Done.
 */
export function StepPanel({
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
  /** One press of the reps − or +, `repeats` presses into a hold (0 for a tap). */
  onStepReps: (dir: -1 | 1, repeats: number) => void;
  /** A count, or null for "No reps". */
  onPickReps: (reps: number | null) => void;
  onDone: () => void;
}) {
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
        <SideSwitch
          colors={colors}
          look="panel"
          side={side}
          onPick={onSide}
          halves={{
            timer: {
              testID: 'panel-switch-timer',
              text: { name: 'Timer', value: value ? formatTimerLong(value) : 'Off' },
              spoken: `Timer: ${value ? formatTimerLong(value) : 'Off'}`,
              set: !!value,
            },
            reps: {
              testID: 'panel-switch-reps',
              text: { name: 'Reps', value: targetReps != null ? String(targetReps) : 'Off' },
              spoken: `Reps: ${targetReps != null ? String(targetReps) : 'Off'}`,
              set: targetReps != null,
            },
          }}
        />
        {side === 'timer' ? (
          <TimerSide colors={colors} value={value} stepper={stepper} quickPicks={quickPicks} onStep={onStep} onPick={onPick} />
        ) : (
          <RepsSide colors={colors} targetReps={targetReps} repsPicks={repsPicks} onStepReps={onStepReps} onPickReps={onPickReps} />
        )}
        <SheetActions>
          <SheetButton colors={colors} variant="done" label="Done" testID="timer-done" onPress={onDone} />
        </SheetActions>
      </View>
    </EditorSheet>
  );
}
