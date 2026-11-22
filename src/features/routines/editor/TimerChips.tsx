import { createContext, useContext, useMemo, useState, type ComponentProps, type ReactNode } from 'react';
import { View, type LayoutChangeEvent } from 'react-native';

import type { EditorColors } from '../editorColors';
import { formatTimerLong, formatTimerWords } from '../timerFormat';
import { fitChips, TIMER_FILLERS } from '../timers';
import { Chip, Fold, MoreChip, MORE_WIDTH, PANEL_LOOK, STRIP_LOOK, type ChipLook } from './chips';
import { CHIP_STRIP_INSET, chipStripRoom } from './stepRowMetrics';

/** A time's chip (or "No timer", for null). */
function TimeChip({ seconds, ...chip }: Omit<ComponentProps<typeof Chip>, 'label' | 'spoken'> & { seconds: number | null }) {
  return <Chip {...chip} label={seconds ? formatTimerLong(seconds) : 'No timer'} spoken={seconds ? formatTimerWords(seconds) : 'No timer'} />;
}

/** How wide each time's chip is in the step strip and in the timer panel. */
type ChipWidths = {
  strip: Record<number, number>;
  /** The strip's "No timer". */
  noTimer: number;
  panel: Record<number, number>;
  /** The panel's "No timer", which ends its quick picks. */
  panelNoTimer: number;
};

type ChipSizes = { widths: ChipWidths; stripRoom: number };

const ChipSizesContext = createContext<ChipSizes>({
  widths: { strip: {}, noTimer: 0, panel: {}, panelNoTimer: 0 },
  stripRoom: 0,
});

/**
 * Measures chips once for the whole editor: every time a chip could show
 * (the fillers, the recent times, the steps' own, and the sets
 * on show), in the strip's look and the panel's, and "No timer". A time's
 * chip is as wide whichever step or set it's in. The strips and quick picks
 * inside read the widths, and the strip's room in a row `rowWidth` wide.
 */
export function ChipSizesProvider({
  colors,
  rowWidth,
  recent,
  stepTimers,
  shownSets,
  children,
}: {
  colors: EditorColors;
  rowWidth: number;
  recent: readonly number[];
  stepTimers: readonly (number | null)[];
  /** The open step's times and the timer panel's quick picks. */
  shownSets: readonly (readonly number[])[];
  children: ReactNode;
}) {
  const [widths, setWidths] = useState<ChipWidths>({ strip: {}, noTimer: 0, panel: {}, panelNoTimer: 0 });
  const times = [...TIMER_FILLERS, ...recent, ...stepTimers.flatMap((time) => (time ? [time] : [])), ...shownSets.flat()];
  const distinct = [...new Set(times)].sort((a, b) => a - b);
  const measure = (look: 'strip' | 'panel', time: number) => (event: LayoutChangeEvent) => {
    const width = event.nativeEvent.layout.width;
    setWidths((current) =>
      current[look][time] === width ? current : { ...current, [look]: { ...current[look], [time]: width } });
  };
  const measurer = (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ position: 'absolute', opacity: 0, top: 0, left: 0 }}
    >
      <View style={{ flexDirection: 'row' }}>
        {distinct.map((time) => (
          <View key={time} testID={`chip-measure-${time}`} onLayout={measure('strip', time)}>
            <TimeChip colors={colors} look={STRIP_LOOK} seconds={time} checked={false} />
          </View>
        ))}
        <View
          testID="chip-measure-none"
          onLayout={(event) => {
            const width = event.nativeEvent.layout.width;
            setWidths((current) => (current.noTimer === width ? current : { ...current, noTimer: width }));
          }}
        >
          <TimeChip colors={colors} look={STRIP_LOOK} seconds={null} checked={false} />
        </View>
      </View>
      <View style={{ flexDirection: 'row' }}>
        {distinct.map((time) => (
          <View key={time} testID={`panel-chip-measure-${time}`} onLayout={measure('panel', time)}>
            <TimeChip colors={colors} look={PANEL_LOOK} seconds={time} checked={false} />
          </View>
        ))}
        <View
          testID="panel-chip-measure-none"
          onLayout={(event) => {
            const width = event.nativeEvent.layout.width;
            setWidths((current) => (current.panelNoTimer === width ? current : { ...current, panelNoTimer: width }));
          }}
        >
          <TimeChip colors={colors} look={PANEL_LOOK} seconds={null} checked={false} />
        </View>
      </View>
    </View>
  );
  const stripRoom = chipStripRoom(rowWidth);
  const sizes = useMemo(() => ({ widths, stripRoom }), [widths, stripRoom]);
  return (
    <ChipSizesContext.Provider value={sizes}>
      {children}
      {measurer}
    </ChipSizesContext.Provider>
  );
}

/**
 * The candidates whose chips fit on one line in `room` (see fitChips), or
 * null until every one has been measured.
 */
function fittedChips(
  candidates: readonly number[],
  widths: Record<number, number>,
  room: number,
  look: ChipLook,
  moreWidth: number,
): number[] | null {
  if (room <= 0 || candidates.some((time) => widths[time] == null)) return null;
  return fitChips(candidates, (time) => widths[time], room, look.gap, moreWidth);
}

/** An open step's timer chips, folded open under its words. */
export function StepTimerChips({
  colors,
  open,
  candidates,
  selected,
  stepNumber,
  onPick,
  onMore,
  index,
}: {
  colors: EditorColors;
  open: boolean;
  /** The open step's times (fixed while it's open). */
  candidates: readonly number[];
  selected: number | null;
  stepNumber: number;
  onPick: (seconds: number | null) => void;
  onMore: () => void;
  index: number;
}) {
  const { widths, stripRoom: room } = useContext(ChipSizesContext);
  const times = useMemo(
    () => (widths.noTimer > 0
      ? fittedChips(candidates, widths.strip, room - widths.noTimer - STRIP_LOOK.gap, STRIP_LOOK, MORE_WIDTH)
      : null),
    [candidates, room, widths],
  );
  const shown = open && times !== null;
  return (
    <Fold shown={shown}>
      <View
        testID={shown ? `step-chips-${index}` : undefined}
        accessibilityRole="radiogroup"
        accessibilityLabel={`Timer for step ${stepNumber}`}
        style={{
          paddingTop: 8,
          paddingBottom: 6,
          paddingLeft: CHIP_STRIP_INSET,
          flexDirection: 'row',
          flexWrap: 'wrap',
          gap: STRIP_LOOK.gap,
        }}
      >
        <TimeChip
          testID={`step-chip-${index}-none`}
          colors={colors}
          look={STRIP_LOOK}
          seconds={null}
          checked={!selected}
          grow
          onPress={() => onPick(null)}
        />
        {(times ?? []).map((time) => (
          <TimeChip
            key={time}
            testID={`step-chip-${index}-${time}`}
            colors={colors}
            look={STRIP_LOOK}
            seconds={time}
            checked={selected === time}
            grow
            onPress={() => onPick(time)}
          />
        ))}
        <MoreChip colors={colors} testID={`step-more-${index}`} label="More timer lengths" onPress={onMore} />
      </View>
    </Fold>
  );
}

/**
 * The panel's quick picks: the same candidates, bigger, no ⋯, ending in
 * "No timer" (Round 30A2), which the times make room for.
 */
export function PanelQuickPicks({
  colors,
  candidates,
  selected,
  onPick,
}: {
  colors: EditorColors;
  candidates: readonly number[];
  selected: number | null;
  /** A time, or null for "No timer". */
  onPick: (seconds: number | null) => void;
}) {
  const { panel: widths, panelNoTimer } = useContext(ChipSizesContext).widths;
  const [room, setRoom] = useState(0);
  const times = useMemo(
    () => (panelNoTimer > 0
      ? fittedChips(candidates, widths, room - panelNoTimer - PANEL_LOOK.gap, PANEL_LOOK, 0)
      : null),
    [candidates, panelNoTimer, room, widths],
  );
  return (
    <View testID="panel-chips-room" onLayout={(event) => setRoom(event.nativeEvent.layout.width)}>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel="Quick timer lengths"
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
        {(times ?? []).map((time) => (
          <TimeChip
            key={time}
            testID={`panel-chip-${time}`}
            colors={colors}
            look={PANEL_LOOK}
            seconds={time}
            checked={selected === time}
            onPress={() => onPick(time)}
          />
        ))}
        {times ? (
          <TimeChip
            testID="panel-chip-none"
            colors={colors}
            look={PANEL_LOOK}
            seconds={null}
            checked={!selected}
            onPress={() => onPick(null)}
          />
        ) : null}
      </View>
    </View>
  );
}
