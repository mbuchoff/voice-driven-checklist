import { View } from 'react-native';

import type { EditorColors } from '../editorColors';
import { repsWords } from '../reps';
import type { StepSide } from '../routineEditorModel';
import { formatTimerLong, formatTimerWords } from '../timerFormat';
import { Chip, Fold, MoreChip, STRIP_LOOK } from './chips';
import { SideSwitch } from './SideSwitch';
import { CHIP_STRIP_INSET } from './stepRowMetrics';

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
  const showOrHide = (which: StepSide) => (side === which ? 'Hide' : 'Show');
  return (
    <Fold shown={shown}>
      <View
        testID={shown ? `step-switch-${index}` : undefined}
        accessibilityLabel={`Timer and reps for step ${stepNumber}`}
        style={{ paddingTop: 8, paddingBottom: 6, paddingLeft: CHIP_STRIP_INSET, paddingRight: 10 }}
      >
        <SideSwitch
          colors={colors}
          look="step"
          side={side}
          onPick={onPick}
          halves={{
            timer: {
              testID: `step-switch-${index}-timer`,
              text: { value: timerSeconds ? formatTimerLong(timerSeconds) : 'No timer' },
              spoken: `Timer: ${timerSeconds ? formatTimerWords(timerSeconds) : 'none'}. ${showOrHide('timer')} times`,
              set: !!timerSeconds,
            },
            reps: {
              testID: `step-switch-${index}-reps`,
              text: { value: targetReps != null ? repsWords(targetReps) : 'No reps' },
              spoken: `Reps: ${targetReps != null ? repsWords(targetReps) : 'none'}. ${showOrHide('reps')} rep counts`,
              set: targetReps != null,
            },
          }}
        />
      </View>
    </Fold>
  );
}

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
  const chip = (reps: number | null) => (
    <Chip
      key={reps ?? 'none'}
      testID={`step-reps-chip-${index}-${reps ?? 'none'}`}
      colors={colors}
      look={STRIP_LOOK}
      label={reps == null ? 'No reps' : String(reps)}
      spoken={reps == null ? 'No reps' : repsWords(reps)}
      checked={selected === reps}
      grow
      tabular
      onPress={() => onPick(reps)}
    />
  );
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
          gap: STRIP_LOOK.gap,
        }}
      >
        {chip(null)}
        {candidates.map(chip)}
        <MoreChip colors={colors} testID={`step-reps-more-${index}`} label="More rep counts" onPress={onMore} />
      </View>
    </Fold>
  );
}
