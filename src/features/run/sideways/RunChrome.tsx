import { memo, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
  type DerivedValue,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnUI } from 'react-native-worklets';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';

import type { PreviousMove } from '../runReducer';
import { EASE_IN_OUT, GLIDE_EASING } from './bezier';
import { RUN_FONT } from './runFonts';
import type { RunColors } from './runColors';
import { RunIcon } from './RunIcons';
import type { Rect as Box } from './runLayout';
import { alarmOpacity, ALARM_RED } from './runningOut';
import { pingPong, type RunClock } from './useRunClock';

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

type PieceStyles = { top: ViewStyle; bottom: ViewStyle; middle: ViewStyle };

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
  const pieces = { top, bottom, middle } as PieceStyles;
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

/**
 * Next, Pause and Previous, in a column on the right. While a timer runs,
 * Next is an ordinary button the size of the others; otherwise it's orange
 * and bigger. Pause shrinks away on a step without a timer, and Previous
 * dims when it can do nothing.
 */
export type ButtonMotion = {
  /** Next's share of the column (1 while a timer runs, 2.2 otherwise) and its calm look. */
  grow: SharedValue<number>;
  calm: SharedValue<number>;
  /** Pause's room and opacity (gone on a step without a timer). */
  pauseRoom: SharedValue<number>;
  pauseFade: SharedValue<number>;
};

/** The buttons' looks for a step with or without a timer, set at once or animated (on the UI thread). */
export function setButtonMotion(motion: ButtonMotion, timed: boolean, animate: boolean) {
  'worklet';
  if (!animate) {
    motion.grow.value = timed ? 1 : 2.2;
    motion.calm.value = timed ? 1 : 0;
    motion.pauseRoom.value = timed ? 1 : 0;
    motion.pauseFade.value = timed ? 1 : 0;
    return;
  }
  motion.grow.value = withTiming(timed ? 1 : 2.2, SLIDE);
  motion.calm.value = withTiming(timed ? 1 : 0, { duration: COLOR_MS });
  motion.pauseRoom.value = withTiming(timed ? 1 : 0, SLIDE);
  motion.pauseFade.value = withTiming(timed ? 1 : 0, { duration: 300 });
}

/**
 * Next's and Pause's looks for the step on screen. A step change moves them
 * at the press (`prepare` says whether they change; the move's worklet calls
 * setButtonMotion); a step whose timer changes another way moves them here.
 */
export function useButtonMotion(timed: boolean) {
  const grow = useSharedValue(timed ? 1 : 2.2);
  const calm = useSharedValue(timed ? 1 : 0);
  const pauseRoom = useSharedValue(timed ? 1 : 0);
  const pauseFade = useSharedValue(timed ? 1 : 0);
  const motion = useMemo<ButtonMotion>(() => ({ grow, calm, pauseRoom, pauseFade }), [calm, grow, pauseFade, pauseRoom]);
  const shownTimed = useRef(timed);
  useEffect(() => {
    if (shownTimed.current === timed) return;
    shownTimed.current = timed;
    scheduleOnUI(() => {
      'worklet';
      setButtonMotion(motion, timed, true);
    });
  }, [motion, timed]);
  /** Whether a move to a step with (or without) a timer changes the buttons (JS thread; the move takes it). */
  const prepare = (isTimed: boolean) => {
    const changes = shownTimed.current !== isTimed;
    shownTimed.current = isTimed;
    return changes;
  };
  return { motion, prepare };
}

export const SideButtons = memo(function SideButtons({
  rect,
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
  const rest = buttonSpans(height, timed ? 1 : 2.2, timed ? 1 : 0);

  return (
    <View style={{ position: 'absolute', left: rect.left, top: rect.top, width: rect.width, height: rect.height }}>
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
      <SideButtonTarget
        testID="run-pause"
        label={paused ? 'Resume' : 'Pause'}
        disabled={!timed}
        span={rest.pause}
        pressed={pausePressed}
        onPress={onPause}
      />
      <SideButtonTarget
        testID="manual-previous"
        label={previous === 'restart' ? 'Restart the timer' : 'Previous'}
        disabled={previous === 'none'}
        span={rest.previous}
        pressed={previousPressed}
        onPress={onPrevious}
      />
    </View>
  );
});

export type MicState = 'speaking' | 'listening' | 'off';

/** One of the mic's sound bars, rising and falling at its own pace. */
function MicBar({ ms, clock, color }: { ms: number; clock: RunClock; color: string }) {
  const style = useAnimatedStyle(() => ({ transform: [{ scaleY: pingPong(clock.now.value / (2 * ms), 0.25, 1, EASE_IN_OUT) }] }));
  return <Animated.View style={[{ width: 3, height: 18, borderRadius: 2, backgroundColor: color }, style]} />;
}

/**
 * The mic: sound bars while a step is read, a ripple while listening, and
 * crossed out when voice or reading aloud isn't available (its card says
 * which, and what to do).
 */
export function MicButton({
  state,
  readsAloud,
  open,
  colors,
  clock,
  onPress,
}: {
  state: MicState;
  /** Steps are read aloud (when not, the mic shows its off state though commands still work). */
  readsAloud: boolean;
  open: boolean;
  colors: RunColors;
  clock: RunClock;
  onPress: () => void;
}) {
  const ring = useAnimatedStyle(() => {
    if (state !== 'listening') return { opacity: 0 };
    const p = ((clock.listen.value % 1) + 1) % 1;
    const e = 1 - Math.pow(1 - p, 2);
    return { opacity: 0.7 * (1 - e), transform: [{ scale: 1 + 0.7 * e }] };
  });
  const speaking = state === 'speaking';
  const voiceOff = state === 'off';
  const off = voiceOff || !readsAloud;
  const value = voiceOff ? 'Off' : speaking ? 'Speaking' : readsAloud ? 'Listening' : 'Listening; steps aren’t read aloud';
  return (
    <Pressable
      testID="run-mic"
      accessibilityRole="button"
      accessibilityLabel={voiceOff ? 'Voice is off' : 'Voice commands'}
      accessibilityValue={{ text: value }}
      accessibilityState={{ expanded: open }}
      onPress={onPress}
      style={{
        width: 40,
        height: 40,
        borderRadius: 20,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: speaking ? colors.accent : off ? colors.surface : colors.micTint,
        borderWidth: off ? 1 : 0,
        borderColor: colors.border,
        boxShadow: open ? `0 0 0 2px ${colors.accent}` : undefined,
      }}
    >
      <Animated.View
        pointerEvents="none"
        style={[{ position: 'absolute', left: -1, top: -1, right: -1, bottom: -1, borderRadius: 21, borderWidth: 2, borderColor: colors.accent }, ring]}
      />
      {speaking ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2.5 }}>
          {[340, 260, 410, 300].map((ms) => (
            <MicBar key={ms} ms={ms} clock={clock} color={colors.onAccent} />
          ))}
        </View>
      ) : (
        <RunIcon name={off ? 'micOff' : 'mic'} size={19} color={off ? colors.muted : colors.accent} />
      )}
    </Pressable>
  );
}

/**
 * Under the mic: what you can say (next, previous, repeat), or, with voice
 * off, why.
 */
export function VoiceCard({
  open,
  state,
  previous,
  voiceAvailable,
  microphoneRefused,
  playbackAvailable,
  colors,
}: {
  open: boolean;
  state: MicState;
  previous: PreviousMove;
  voiceAvailable: boolean;
  microphoneRefused: boolean;
  playbackAvailable: boolean;
  colors: RunColors;
}) {
  const shown = useSharedValue(open ? 1 : 0);
  useEffect(() => {
    shown.value = withTiming(open ? 1 : 0, { duration: 200 });
  }, [open, shown]);
  const style = useAnimatedStyle(() => ({ opacity: shown.value, transform: [{ translateY: -6 * (1 - shown.value) }] }));
  const rows: [string, string][] = [
    ['Next', 'go to the next step'],
    ['Previous', previous === 'restart' ? 'start this timer over' : 'go back a step'],
    ['Repeat', 'hear this step again'],
  ];
  const heading = !voiceAvailable ? 'Voice is off' : state === 'speaking' ? 'Speaking · then say' : 'Listening · say';
  return (
    <Animated.View
      testID="voice-card"
      pointerEvents={open ? 'auto' : 'none'}
      accessibilityElementsHidden={!open}
      importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
      style={[
        {
          position: 'absolute',
          top: 62,
          right: 14,
          width: 270,
          zIndex: 7,
          paddingVertical: 14,
          paddingHorizontal: 16,
          borderRadius: 18,
          backgroundColor: colors.ringCenter,
          borderWidth: 1,
          borderColor: colors.border,
          boxShadow: '0 14px 34px rgba(10,30,24,0.22)',
        },
        style,
      ]}
    >
      <View
        style={{
          position: 'absolute',
          top: -7,
          right: 14,
          width: 12,
          height: 12,
          backgroundColor: colors.ringCenter,
          borderLeftWidth: 1,
          borderTopWidth: 1,
          borderColor: colors.border,
          transform: [{ rotate: '45deg' }],
        }}
      />
      <Text style={{ marginBottom: 8, fontFamily: RUN_FONT.text700, fontSize: 12, letterSpacing: 0.96, textTransform: 'uppercase', color: colors.muted }}>
        {heading}
      </Text>
      {voiceAvailable ? (
        rows.map(([word, what]) => (
          <View key={word} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10, paddingVertical: 6 }}>
            <Text style={{ minWidth: 86, fontFamily: RUN_FONT.text700, fontSize: 19, color: colors.text }}>“{word}”</Text>
            <Text style={{ flex: 1, fontFamily: RUN_FONT.text400, fontSize: 14, color: colors.muted }}>{what}</Text>
          </View>
        ))
      ) : (
        <Text testID="voice-unavailable" style={{ paddingVertical: 6, fontFamily: RUN_FONT.text400, fontSize: 14, lineHeight: 19, color: colors.muted }}>
          {microphoneRefused
            ? 'Voice control is off: allow the microphone for Voice Checklist in Settings. The buttons still work.'
            : 'Voice control is off: speech recognition isn’t available on this phone right now. The buttons still work.'}
        </Text>
      )}
      {!playbackAvailable ? (
        <Text testID="playback-unavailable" style={{ paddingVertical: 6, fontFamily: RUN_FONT.text400, fontSize: 14, lineHeight: 19, color: colors.muted }}>
          Steps aren’t read aloud. Each step stays on screen.
        </Text>
      ) : null}
    </Animated.View>
  );
}

/**
 * The screen's background: a soft gradient, with faint ruled lines on the
 * run screen ("All done" has none). It never changes while shown.
 */
export const RunBackground = memo(function RunBackground({
  width,
  height,
  colors,
  lines: ruled = true,
}: {
  width: number;
  height: number;
  colors: RunColors;
  /** The faint ruled lines. */
  lines?: boolean;
}) {
  const lines: number[] = [];
  if (ruled) for (let y = 0; y < height; y += 18) lines.push(y);
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, width, height }}>
      <Svg width={width} height={height}>
        <Defs>
          <RadialGradient id="runBg" cx={width * 0.3} cy={height * 0.1} rx={width * 1.2} ry={height * 0.9} fx={width * 0.3} fy={height * 0.1} gradientUnits="userSpaceOnUse">
            <Stop offset="0" stopColor={colors.background1} />
            <Stop offset="0.55" stopColor={colors.background2} />
            <Stop offset="1" stopColor={colors.background3} />
          </RadialGradient>
        </Defs>
        <Rect x={0} y={0} width={width} height={height} fill="url(#runBg)" />
        {lines.map((y) => (
          <Rect key={y} x={0} y={y} width={width} height={1} fill={colors.text} opacity={0.03} />
        ))}
      </Svg>
    </View>
  );
});

/** The red that creeps in from the edges in the last ten seconds, on the running-out beat. */
export function AlarmGlow({
  width,
  height,
  clock,
  alarm,
}: {
  width: number;
  height: number;
  clock: RunClock;
  /** The running-out colour step (0..1); 0 when calm. */
  alarm: SharedValue<number>;
}) {
  const alarmStyle = useAnimatedStyle(() => ({ opacity: alarm.value > 0 ? alarmOpacity(clock.beat.value, alarm.value) : 0 }));
  return (
    <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 0, width, height }, alarmStyle]}>
      <Svg width={width} height={height}>
        <Defs>
          <RadialGradient id="runAlarm" cx={width / 2} cy={height * 0.55} rx={width / 2} ry={height * 0.45} fx={width / 2} fy={height * 0.55} gradientUnits="userSpaceOnUse">
            <Stop offset="0.4" stopColor={ALARM_RED} stopOpacity={0} />
            <Stop offset="1" stopColor={ALARM_RED} stopOpacity={0.38} />
          </RadialGradient>
        </Defs>
        <Rect x={0} y={0} width={width} height={height} fill="url(#runAlarm)" />
      </Svg>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  piece: { position: 'absolute', left: 0, right: 0, top: 0 },
});
