import { memo, useEffect } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';

import { LISTENING_ISSUE_TEXT, type ListeningIssue } from '@/src/services/speech/listening';

import type { PreviousMove } from '../runReducer';
import { EASE_IN_OUT } from './bezier';
import { RUN_FONT } from './runFonts';
import type { RunColors } from './runColors';
import { RunIcon } from './RunIcons';
import { alarmOpacity, ALARM_RED } from './runningOut';
import { pingPong, type RunClock } from './useRunClock';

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
      accessibilityLabel={voiceOff ? 'Listening is unavailable' : 'Voice commands'}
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
  issue,
  playbackAvailable,
  colors,
  insetRight,
}: {
  open: boolean;
  state: MicState;
  previous: PreviousMove;
  voiceAvailable: boolean;
  issue: ListeningIssue | null;
  playbackAvailable: boolean;
  colors: RunColors;
  /** The screen's inset on the right (a cutout or navigation bar): the card keeps clear of it. */
  insetRight: number;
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
  const heading = !voiceAvailable ? 'Listening is unavailable' : state === 'speaking' ? 'Speaking · then say' : 'Listening · say';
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
          right: 14 + insetRight,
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
          {LISTENING_ISSUE_TEXT[issue ?? 'recognizer']} The buttons still work.
          {issue && issue !== 'recognizer' ? ' Open Settings → Listening to fix it.' : ''}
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
