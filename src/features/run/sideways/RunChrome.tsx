import { memo, useEffect, type ReactNode } from 'react';
import { Pressable, Text, View, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type AnimatedStyle,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';

import { EASE_IN_OUT } from './bezier';
import { RUN_FONT } from './runFonts';
import type { RunColors } from './runColors';
import { RunIcon } from './RunIcons';
import type { Rect as Box } from './runLayout';
import { alarmOpacity, ALARM_RED } from './runningOut';
import { pingPong, type RunClock } from './useRunClock';

const FLEX_MS = 550;
const COLOR_MS = 400;
const SLIDE = { duration: FLEX_MS, easing: Easing.bezier(0.22, 0.75, 0.2, 1) };
const BUTTON_GAP = 10;

function SideButton({
  testID,
  label,
  disabled,
  style,
  children,
  onPress,
}: {
  testID: string;
  label: string;
  disabled?: boolean;
  style: AnimatedStyle<ViewStyle>;
  children: ReactNode;
  onPress: () => void;
}) {
  return (
    <Animated.View style={[{ position: 'absolute', left: 0, right: 0, borderRadius: 18, borderWidth: 1, overflow: 'hidden' }, style]}>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled: !!disabled }}
        disabled={disabled}
        onPress={onPress}
        style={({ pressed }) => ({ flex: 1, alignItems: 'center', justifyContent: 'center', transform: [{ scale: pressed ? 0.97 : 1 }] })}
      >
        {children}
      </Pressable>
    </Animated.View>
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
  previous: 'restart' | 'back' | 'none';
  onNext: () => void;
  onPause: () => void;
  onPrevious: () => void;
}) {
  const { grow, calm, pauseRoom, pauseFade } = motion;
  const pausedOn = useSharedValue(paused ? 1 : 0);
  const previousFade = useSharedValue(previous === 'none' ? 0.3 : 1);
  useEffect(() => {
    pausedOn.value = withTiming(paused ? 1 : 0, { duration: COLOR_MS });
  }, [paused, pausedOn]);
  useEffect(() => {
    previousFade.value = withTiming(previous === 'none' ? 0.3 : 1, { duration: 300 });
  }, [previous, previousFade]);

  const height = rect.height;
  const heights = () => {
    'worklet';
    const p = pauseRoom.value;
    const g = grow.value;
    const room = height - BUTTON_GAP - BUTTON_GAP * p;
    const total = g + 1 + p;
    const next = (room * g) / total;
    const pause = (room * p) / total;
    return { next, pause, previous: room / total, pauseTop: next + BUTTON_GAP * p };
  };
  const nextStyle = useAnimatedStyle(() => ({
    top: 0,
    height: heights().next,
    backgroundColor: interpolateColor(calm.value, [0, 1], [colors.accent, colors.surface]),
    borderColor: interpolateColor(calm.value, [0, 1], ['rgba(0,0,0,0)', colors.border]),
  }));
  const pauseStyle = useAnimatedStyle(() => {
    const h = heights();
    return {
      top: h.pauseTop,
      height: h.pause,
      opacity: pauseFade.value,
      borderWidth: pauseRoom.value,
      backgroundColor: interpolateColor(pausedOn.value, [0, 1], [colors.surface, colors.accent]),
      borderColor: interpolateColor(pausedOn.value, [0, 1], [colors.border, 'rgba(0,0,0,0)']),
    };
  });
  const previousStyle = useAnimatedStyle(() => {
    const h = heights();
    return {
      top: h.pauseTop + h.pause + BUTTON_GAP,
      height: h.previous,
      opacity: previousFade.value,
      backgroundColor: colors.surface,
      borderColor: colors.border,
    };
  });
  const nextInk = useAnimatedStyle(() => ({ opacity: 1 - calm.value }));
  const nextCalmInk = useAnimatedStyle(() => ({ opacity: calm.value }));

  return (
    <View style={{ position: 'absolute', left: rect.left, top: rect.top, width: rect.width, height: rect.height }}>
      <SideButton testID="manual-next" label="Next" style={nextStyle} onPress={onNext}>
        <View>
          <Animated.View style={nextInk}>
            <RunIcon name="right" size={30} color={colors.onAccent} />
          </Animated.View>
          <Animated.View style={[{ position: 'absolute' }, nextCalmInk]}>
            <RunIcon name="right" size={30} color={colors.text} />
          </Animated.View>
        </View>
      </SideButton>
      <SideButton testID="run-pause" label={paused ? 'Resume' : 'Pause'} disabled={!timed} style={pauseStyle} onPress={onPause}>
        <RunIcon name={paused ? 'play' : 'pause'} size={24} color={paused ? colors.onAccent : colors.text} />
      </SideButton>
      <SideButton
        testID="manual-previous"
        label={previous === 'restart' ? 'Restart the timer' : 'Previous'}
        disabled={previous === 'none'}
        style={previousStyle}
        onPress={onPrevious}
      >
        <RunIcon name="left" size={24} color={colors.text} />
      </SideButton>
    </View>
  );
});

export type MicState = 'speaking' | 'listening' | 'off';

/** One of the mic's sound bars, rising and falling at its own pace. */
function MicBar({ ms, clock, color }: { ms: number; clock: RunClock; color: string }) {
  const style = useAnimatedStyle(() => ({ transform: [{ scaleY: pingPong(clock.now.value / (2 * ms), 0.25, 1, EASE_IN_OUT) }] }));
  return <Animated.View style={[{ width: 3, height: 18, borderRadius: 2, backgroundColor: color }, style]} />;
}

/** The mic: sound bars while a step is read, a ripple while listening, crossed out when voice is off. */
export function MicButton({
  state,
  open,
  colors,
  clock,
  onPress,
}: {
  state: MicState;
  open: boolean;
  colors: RunColors;
  clock: RunClock;
  onPress: () => void;
}) {
  const ring = useAnimatedStyle(() => {
    const p = ((clock.listen.value % 1) + 1) % 1;
    const e = 1 - Math.pow(1 - p, 2);
    return { opacity: state === 'listening' ? 0.7 * (1 - e) : 0, transform: [{ scale: 1 + 0.7 * e }] };
  });
  const speaking = state === 'speaking';
  const off = state === 'off';
  return (
    <Pressable
      testID="run-mic"
      accessibilityRole="button"
      accessibilityLabel={off ? 'Voice is off' : 'Voice commands'}
      accessibilityValue={{ text: off ? 'Off' : state === 'speaking' ? 'Speaking' : 'Listening' }}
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
  playbackAvailable,
  colors,
}: {
  open: boolean;
  state: MicState;
  previous: 'restart' | 'back' | 'none';
  voiceAvailable: boolean;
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
          Voice commands aren’t available. Use the buttons on the right.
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
 * The screen's background: a soft gradient with faint lines, and the red
 * alarm that creeps in from the edges in the last ten seconds.
 */
export function Backdrop({
  width,
  height,
  colors,
  clock,
  alarm,
  lines: ruled = true,
}: {
  width: number;
  height: number;
  colors: RunColors;
  clock: RunClock;
  /** The running-out colour step (0..1); 0 when calm. */
  alarm: SharedValue<number>;
  /** The faint ruled lines ("All done" has none). */
  lines?: boolean;
}) {
  const alarmStyle = useAnimatedStyle(() => ({ opacity: alarm.value > 0 ? alarmOpacity(clock.beat.value, alarm.value) : 0 }));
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
      <Animated.View style={[{ position: 'absolute', left: 0, top: 0, width, height }, alarmStyle]}>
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
    </View>
  );
}

