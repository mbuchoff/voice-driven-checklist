import { memo, useEffect, useMemo, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
  type AnimatedStyle,
  type DerivedValue,
  type SharedValue,
} from 'react-native-reanimated';

import type { PreviousMove } from '../runReducer';
import { GLIDE_EASING } from './bezier';
import type { RunColors } from './runColors';
import { RunIcon } from './RunIcons';
import type { Rect as Box } from './runLayout';

const FLEX_MS = 550;
const COLOR_MS = 400;
const SLIDE = { duration: FLEX_MS, easing: GLIDE_EASING };
const BUTTON_GAP = 10;

/** The side buttons' corner radius, and the height their stretched middles are laid out at. */
const BUTTON_RADIUS = 18;
const STRETCH = 100;
/** The box each button's icon is centred in. */
const ICON_BOX = 30;

/** Where a button sits in the column: its top and height. */
export type Span = { top: number; height: number };
export type ButtonSpans = { next: Span; pause: Span; previous: Span };

/**
 * Where Next, Pause and Previous sit in a column `height` tall: Next takes
 * `grow` shares, Pause `pauseRoom` (0..1, with its gap) and Previous one.
 */
export function buttonSpans(height: number, grow: number, pauseRoom: number): ButtonSpans {
  'worklet';
  const room = height - BUTTON_GAP - BUTTON_GAP * pauseRoom;
  const total = grow + 1 + pauseRoom;
  const next = (room * grow) / total;
  const pause = (room * pauseRoom) / total;
  const pauseTop = next + BUTTON_GAP * pauseRoom;
  return {
    next: { top: 0, height: next },
    pause: { top: pauseTop, height: pause },
    previous: { top: pauseTop + pause + BUTTON_GAP, height: room / total },
  };
}

/**
 * One look of a side button: its fill and edge colours, and how much it
 * shows (fully when null). A button changes colour by crossfading two looks,
 * never by animating a colour: Reanimated sends animated colours through a
 * full layout pass on Android, every frame.
 */
type ButtonLook = { fill: string; edge: string; shown: SharedValue<number> | DerivedValue<number> | null };

/** A button's top cap, stretched middle and bottom cap, each moved by its own animated style. */
type PieceStyles = Record<'top' | 'middle' | 'bottom', ReturnType<typeof useAnimatedStyle<ViewStyle>>>;

function LookLayer({ look, pieces }: { look: ButtonLook; pieces: PieceStyles }) {
  const { shown } = look;
  const style = useAnimatedStyle(() => ({ opacity: shown ? shown.value : 1 }));
  const colors = { backgroundColor: look.fill, borderColor: look.edge };
  const R = BUTTON_RADIUS;
  return (
    // Faded as one, so the overlapping pieces don't show through each other.
    <Animated.View pointerEvents="none" needsOffscreenAlphaCompositing style={[StyleSheet.absoluteFill, style]}>
      <Animated.View style={[styles.piece, { height: STRETCH, borderLeftWidth: 1, borderRightWidth: 1 }, colors, pieces.middle]} />
      <Animated.View
        style={[styles.piece, { height: R, borderTopLeftRadius: R, borderTopRightRadius: R, borderTopWidth: 1, borderLeftWidth: 1, borderRightWidth: 1 }, colors, pieces.top]}
      />
      <Animated.View
        style={[styles.piece, { height: R, borderBottomLeftRadius: R, borderBottomRightRadius: R, borderBottomWidth: 1, borderLeftWidth: 1, borderRightWidth: 1 }, colors, pieces.bottom]}
      />
    </Animated.View>
  );
}

/**
 * A side button as drawn: a rounded box made of a top cap, a stretched
 * middle and a bottom cap, and its icon in the middle. Everything moves by
 * transforms, so a button changing size never lays the screen out again
 * (which would cost every frame, and wait whenever React is busy).
 */
function SideButtonLook({
  spans,
  which,
  looks,
  fade,
  pressed,
  children,
}: {
  spans: SharedValue<ButtonSpans>;
  which: keyof ButtonSpans;
  /** Its looks, bottom first. */
  looks: ButtonLook[];
  fade: SharedValue<number> | null;
  pressed: SharedValue<number>;
  children: ReactNode;
}) {
  const R = BUTTON_RADIUS;
  const group = useAnimatedStyle(() => ({ opacity: fade ? fade.value : 1 }));
  // Each cap is as tall as the radius, or squeezed when the button is shorter than both.
  const top = useAnimatedStyle(() => {
    const s = spans.value[which];
    const c = Math.min(R, s.height / 2);
    return { transform: [{ translateY: s.top - (R - c) / 2 }, { scaleY: c / R }] };
  });
  const bottom = useAnimatedStyle(() => {
    const s = spans.value[which];
    const c = Math.min(R, s.height / 2);
    return { transform: [{ translateY: s.top + s.height - R / 2 - c / 2 }, { scaleY: c / R }] };
  });
  // The middle reaches a pixel under each cap, so no seam shows between them.
  const middle = useAnimatedStyle(() => {
    const s = spans.value[which];
    const c = Math.min(R, s.height / 2);
    const h = Math.max(0, s.height - 2 * c + 2);
    return { transform: [{ translateY: s.top + c - 1 + (h - STRETCH) / 2 }, { scaleY: h / STRETCH }] };
  });
  const icon = useAnimatedStyle(() => {
    const s = spans.value[which];
    const fit = Math.min(1, s.height / ICON_BOX);
    return { transform: [{ translateY: s.top + s.height / 2 - ICON_BOX / 2 }, { scale: fit * (pressed.value ? 0.97 : 1) }] };
  });
  const pieces: PieceStyles = { top, bottom, middle };
  return (
    <Animated.View pointerEvents="none" needsOffscreenAlphaCompositing style={[StyleSheet.absoluteFill, group]}>
      {looks.map((look, i) => (
        <LookLayer key={i} look={look} pieces={pieces} />
      ))}
      <Animated.View style={[styles.piece, { height: ICON_BOX, alignItems: 'center', justifyContent: 'center' }, icon]}>{children}</Animated.View>
    </Animated.View>
  );
}

/**
 * Where a button takes touches: laid out for the step on screen, so it moves
 * when React catches up with a step change (the drawn button moves at once).
 */
function SideButtonTarget({
  testID,
  label,
  disabled,
  span,
  pressed,
  onPress,
}: {
  testID: string;
  label: string;
  disabled?: boolean;
  span: Span;
  pressed: SharedValue<number>;
  onPress: () => void;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      onPressIn={() => pressed.set(1)}
      onPressOut={() => pressed.set(0)}
      style={{ position: 'absolute', left: 0, right: 0, top: span.top, height: span.height, borderRadius: BUTTON_RADIUS }}
    />
  );
}

/** The shared values that move Next and Pause between a step with a timer and one without. */
export type ButtonMotion = {
  /** Next's share of the column (1 while a timer runs, 2.2 otherwise) and its calm look. */
  grow: SharedValue<number>;
  calm: SharedValue<number>;
  /** Pause's room and opacity (gone on a step without a timer). */
  pauseRoom: SharedValue<number>;
  pauseFade: SharedValue<number>;
};

/** Next's and Pause's looks at rest, for a step with or without a timer. */
export function buttonTargets(timed: boolean) {
  'worklet';
  return timed ? { grow: 1, calm: 1, pauseRoom: 1, pauseFade: 1 } : { grow: 2.2, calm: 0, pauseRoom: 0, pauseFade: 0 };
}

/** Moves the buttons to their looks for a step with or without a timer (on the UI thread). */
function moveButtons(motion: ButtonMotion, timed: boolean) {
  'worklet';
  const to = buttonTargets(timed);
  motion.grow.value = withTiming(to.grow, SLIDE);
  motion.calm.value = withTiming(to.calm, { duration: COLOR_MS });
  motion.pauseRoom.value = withTiming(to.pauseRoom, SLIDE);
  motion.pauseFade.value = withTiming(to.pauseFade, { duration: 300 });
}

/** How a step change moves the buttons: to a step with or without a timer, and whether that changes them. */
export type ButtonPlan = { timed: boolean; changes: boolean };

/**
 * Next's and Pause's looks for the step on screen. A step change starts with
 * `prepare` (JS thread) and `start` (a worklet), like the other motions.
 */
export function useButtonMotion(timed: boolean) {
  const rest = buttonTargets(timed);
  const grow = useSharedValue(rest.grow);
  const calm = useSharedValue(rest.calm);
  const pauseRoom = useSharedValue(rest.pauseRoom);
  const pauseFade = useSharedValue(rest.pauseFade);
  const motion = useMemo<ButtonMotion>(() => ({ grow, calm, pauseRoom, pauseFade }), [calm, grow, pauseFade, pauseRoom]);
  /** A move from a step with (or without) a timer to one with (or without) one. */
  const prepare = (fromTimed: boolean, toTimed: boolean): ButtonPlan => ({ timed: toTimed, changes: fromTimed !== toTimed });
  const start = useMemo(
    () => (plan: ButtonPlan) => {
      'worklet';
      if (plan.changes) moveButtons(motion, plan.timed);
    },
    [motion],
  );
  return { motion, prepare, start };
}

/**
 * Next, Pause and Previous, in a column on the right. While a timer runs,
 * Next is an ordinary button the size of the others; otherwise it's orange
 * and bigger. Pause shrinks away on a step without a timer, and Previous
 * dims when it can do nothing.
 */
export const SideButtons = memo(function SideButtons({
  rect,
  style,
  renderToHardwareTextureAndroid,
  colors,
  motion,
  timed,
  paused,
  previous,
  onNext,
  onPause,
  onPrevious,
}: {
  rect: Box;
  style?: AnimatedStyle<ViewStyle>;
  renderToHardwareTextureAndroid?: boolean;
  colors: RunColors;
  /** Next's and Pause's looks, moved by the run screen as a step change starts. */
  motion: ButtonMotion;
  /** The step has a timer (Pause is there). */
  timed: boolean;
  paused: boolean;
  previous: PreviousMove;
  onNext: () => void;
  onPause: () => void;
  onPrevious: () => void;
}) {
  const { grow, calm, pauseRoom, pauseFade } = motion;
  const pausedOn = useSharedValue(paused ? 1 : 0);
  const previousFade = useSharedValue(previous === 'none' ? 0.3 : 1);
  const nextPressed = useSharedValue(0);
  const pausePressed = useSharedValue(0);
  const previousPressed = useSharedValue(0);
  useEffect(() => {
    pausedOn.value = withTiming(paused ? 1 : 0, { duration: COLOR_MS });
  }, [paused, pausedOn]);
  useEffect(() => {
    previousFade.value = withTiming(previous === 'none' ? 0.3 : 1, { duration: 300 });
  }, [previous, previousFade]);

  const height = rect.height;
  const spans = useDerivedValue(() => buttonSpans(height, grow.value, pauseRoom.value));
  // Next is orange (accent) until calm; Pause turns orange while paused. The
  // look underneath hides once the one on top fully covers it, so its edge
  // can't show around the top one's.
  const nextOrange = useDerivedValue(() => 1 - calm.value);
  const nextCalm = useDerivedValue<number>(() => (calm.value > 0.001 ? 1 : 0));
  const pauseCalm = useDerivedValue<number>(() => (pausedOn.value < 0.999 ? 1 : 0));
  const nextLooks = useMemo<ButtonLook[]>(
    () => [
      { fill: colors.surface, edge: colors.border, shown: nextCalm },
      { fill: colors.accent, edge: 'transparent', shown: nextOrange },
    ],
    [colors, nextCalm, nextOrange],
  );
  const pauseLooks = useMemo<ButtonLook[]>(
    () => [
      { fill: colors.surface, edge: colors.border, shown: pauseCalm },
      { fill: colors.accent, edge: 'transparent', shown: pausedOn },
    ],
    [colors, pauseCalm, pausedOn],
  );
  const previousLooks = useMemo<ButtonLook[]>(() => [{ fill: colors.surface, edge: colors.border, shown: null }], [colors]);
  const nextInk = useAnimatedStyle(() => ({ opacity: 1 - calm.value }));
  const nextCalmInk = useAnimatedStyle(() => ({ opacity: calm.value }));
  const target = buttonTargets(timed);
  const rest = buttonSpans(height, target.grow, target.pauseRoom);

  return (
    <Animated.View
      renderToHardwareTextureAndroid={renderToHardwareTextureAndroid}
      style={[{ position: 'absolute', ...rect }, style]}
    >
      <SideButtonLook spans={spans} which="next" looks={nextLooks} fade={null} pressed={nextPressed}>
        <View>
          <Animated.View style={nextInk}>
            <RunIcon name="right" size={30} color={colors.onAccent} />
          </Animated.View>
          <Animated.View style={[{ position: 'absolute' }, nextCalmInk]}>
            <RunIcon name="right" size={30} color={colors.text} />
          </Animated.View>
        </View>
      </SideButtonLook>
      <SideButtonLook spans={spans} which="pause" looks={pauseLooks} fade={pauseFade} pressed={pausePressed}>
        <RunIcon name={paused ? 'play' : 'pause'} size={24} color={paused ? colors.onAccent : colors.text} />
      </SideButtonLook>
      <SideButtonLook spans={spans} which="previous" looks={previousLooks} fade={previousFade} pressed={previousPressed}>
        <RunIcon name="left" size={24} color={colors.text} />
      </SideButtonLook>
      <SideButtonTarget testID="manual-next" label="Next" span={rest.next} pressed={nextPressed} onPress={onNext} />
      {timed ? <SideButtonTarget
        testID="run-pause"
        label={paused ? 'Resume' : 'Pause'}
        span={rest.pause}
        pressed={pausePressed}
        onPress={onPause}
      /> : null}
      <SideButtonTarget
        testID="manual-previous"
        label={previous === 'restart' ? 'Restart the timer' : 'Previous'}
        disabled={previous === 'none'}
        span={rest.previous}
        pressed={previousPressed}
        onPress={onPrevious}
      />
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  piece: { position: 'absolute', left: 0, right: 0, top: 0 },
});
