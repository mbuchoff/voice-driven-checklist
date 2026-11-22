import { useEffect, useLayoutEffect } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { EASE_IN_OUT, GLIDE } from './bezier';
import { RUN_FONT } from './runFonts';
import { GHOST_MAX_WIDTH, STEP_LETTER_SPACING, STEP_LINE_HEIGHT } from './runLayout';
import { GHOST_LINE, GHOST_LINE_HEIGHT, type GhostLine, type WordRect } from './runScene';
import { WAVE_MS, type RunClock } from './useRunClock';

/** A step change's glide (650 ms, cubic-bezier(.22,.75,.2,1)). */
export const STEP_MOVE_MS = 650;
const linear = { duration: STEP_MOVE_MS, easing: Easing.linear };

/** Android draws a blur filter from version 12; the web always does. */
const canBlur = Platform.OS === 'web' || (Platform.OS === 'android' && Number(Platform.Version) >= 31);

export type WordFlight = {
  /** Arriving: where each word starts and how faint. */
  from?: WordRect[] | null;
  fromOpacity?: number;
  /** Leaving: where each word goes and how faint it ends. */
  to?: WordRect[] | null;
  toOpacity?: number;
};

function lerpRect(a: WordRect, b: WordRect, t: number) {
  'worklet';
  return {
    cx: a.cx + (b.cx - a.cx) * t,
    cy: a.cy + (b.cy - a.cy) * t,
    w: a.width * a.scale + (b.width * b.scale - a.width * a.scale) * t,
    h: a.fontSize * a.scale + (b.fontSize * b.scale - a.fontSize * a.scale) * t,
  };
}

function Word({
  text,
  index,
  rest,
  flight,
  progress,
  fade,
  wave,
  clock,
  lift,
  color,
}: {
  text: string;
  index: number;
  rest: WordRect;
  flight: WordFlight;
  progress: SharedValue<number>;
  fade: SharedValue<number>;
  wave: number;
  clock: RunClock;
  lift: SharedValue<number>;
  color: string;
}) {
  const { fontSize } = rest;
  const lineHeight = STEP_LINE_HEIGHT * fontSize;
  const from = flight.from?.[index] ?? null;
  const to = flight.to?.[index] ?? null;
  const fromOpacity = flight.fromOpacity ?? 1;
  const toOpacity = flight.toOpacity ?? 1;
  const outer = useAnimatedStyle(() => {
    const e = GLIDE(progress.value);
    let rect = { cx: rest.cx, cy: rest.cy, w: rest.width * rest.scale, h: fontSize * rest.scale };
    let opacity = 1;
    if (from) {
      rect = lerpRect(from, rest, e);
      opacity = fromOpacity + (1 - fromOpacity) * e;
    } else if (to) {
      rect = lerpRect(rest, to, e);
      opacity = 1 + (toOpacity - 1) * e;
    }
    return {
      opacity: opacity * (1 - fade.value),
      transform: [
        { translateX: rect.cx - rest.cx },
        { translateY: rect.cy - rest.cy + lift.value },
        { scaleX: rect.w / Math.max(1, rest.width) },
        { scaleY: rect.h / fontSize },
      ],
    };
  });
  // The word wave: each word bobs, a little later than the one before.
  const inner = useAnimatedStyle(() => {
    const phase = clock.wave.value - (index * 150) / Math.max(100, clock.waveMs.value || WAVE_MS);
    const p = ((phase % 1) + 1) % 1;
    const low = 2 * wave * 0.3;
    const high = -6 * wave * 0.3;
    const dim = 1 - wave * 0.2;
    const e = p < 0.5 ? EASE_IN_OUT(p * 2) : EASE_IN_OUT((p - 0.5) * 2);
    const y = p < 0.5 ? low + (high - low) * e : high + (low - high) * e;
    const o = p < 0.5 ? dim + (1 - dim) * e : 1 + (dim - 1) * e;
    return { opacity: o, transform: [{ translateY: y }] };
  });
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: 'absolute',
          left: rest.cx - rest.width / 2 - 1,
          top: rest.cy - lineHeight / 2,
          width: rest.width + 2,
          height: lineHeight,
        },
        outer,
      ]}
    >
      <Animated.Text
        numberOfLines={1}
        style={[
          {
            fontFamily: RUN_FONT.display760,
            fontSize,
            lineHeight,
            letterSpacing: STEP_LETTER_SPACING * fontSize,
            color,
            includeFontPadding: false,
            textAlignVertical: 'center',
            paddingLeft: 1,
          },
          inner,
        ]}
      >
        {text}
      </Animated.Text>
    </Animated.View>
  );
}

/**
 * A step's words, each drawn on its own so it can bob in the word wave and
 * fly word by word between the step and its neighbours' lines.
 */
export function StepWords({
  words,
  rects,
  flight,
  fading,
  wave,
  clock,
  lift,
  color,
  onDone,
  progressOut,
}: {
  words: string[];
  rects: WordRect[];
  flight: WordFlight;
  /** An older leaving step fades where it is instead. */
  fading?: boolean;
  wave: number;
  clock: RunClock;
  lift: SharedValue<number>;
  color: string;
  onDone?: () => void;
  /** Its flight's progress, for a quick second press to start from where the words are. */
  progressOut?: (progress: SharedValue<number>) => void;
}) {
  const moving = !!(flight.from || flight.to);
  const progress = useSharedValue(moving ? 0 : 1);
  const fade = useSharedValue(0);
  // Starts before the first frame is drawn, so the words never sit still a frame first.
  useLayoutEffect(() => {
    progressOut?.(progress);
    if (!moving) return;
    progress.value = withTiming(1, linear, (finished) => {
      if (finished && flight.to && onDone) scheduleOnRN(onDone);
    });
    // A flight runs once, from mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!fading) return;
    fade.value = withTiming(1, { duration: STEP_MOVE_MS * 0.4, easing: Easing.out(Easing.ease) }, (finished) => {
      if (finished && onDone) scheduleOnRN(onDone);
    });
  }, [fade, fading, onDone]);
  return (
    <>
      {words.map((word, i) => (
        <Word
          key={i}
          text={word}
          index={i}
          rest={rects[i]}
          flight={flight}
          progress={progress}
          fade={fade}
          wave={wave}
          clock={clock}
          lift={lift}
          color={color}
        />
      ))}
    </>
  );
}

export type LineMove =
  | { kind: 'from'; line: GhostLine }
  | { kind: 'fadeIn'; dy: number }
  | { kind: 'leave' }
  | null;

/**
 * A neighbouring step's line: the previous step above the current one, or a
 * later one in the list below. It can slide from where an old line was, fade
 * in, or leave upward.
 */
export function GhostText({
  line,
  move,
  hidden,
  lift,
  color,
  onDone,
}: {
  line: GhostLine;
  move: LineMove;
  hidden?: boolean;
  lift: SharedValue<number>;
  color: string;
  onDone?: () => void;
}) {
  const progress = useSharedValue(move ? 0 : 1);
  useLayoutEffect(() => {
    if (!move) return;
    const duration = move.kind === 'leave' ? STEP_MOVE_MS * 0.7 : STEP_MOVE_MS;
    progress.value = withTiming(1, { duration, easing: Easing.linear }, (finished) => {
      if (finished && onDone) scheduleOnRN(onDone);
    });
    // Each line moves once, from mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const style = useAnimatedStyle(() => {
    const e = GLIDE(progress.value);
    let dx = 0;
    let dy = 0;
    let scale = line.scale;
    let opacity = line.opacity;
    if (move?.kind === 'from') {
      const src = move.line;
      dx = (src.cx - line.cx) * (1 - e);
      dy = (src.cy - line.cy) * (1 - e);
      scale = (src.fontSize * src.scale) / line.fontSize + (line.scale - (src.fontSize * src.scale) / line.fontSize) * e;
      opacity = src.opacity + (line.opacity - src.opacity) * e;
    } else if (move?.kind === 'fadeIn') {
      dy = move.dy * (1 - e);
      opacity = line.opacity * e;
    } else if (move?.kind === 'leave') {
      dy = -24 * e;
      opacity = line.opacity * (1 - e);
    }
    return {
      opacity: hidden ? 0 : opacity,
      transform: [{ translateX: dx }, { translateY: dy + lift.value }, { scale }],
    };
  });
  const lineHeight = line.fontSize * GHOST_LINE_HEIGHT;
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: 'absolute',
          left: line.cx - GHOST_MAX_WIDTH / 2,
          top: line.cy - GHOST_LINE / 2,
          width: GHOST_MAX_WIDTH,
          height: GHOST_LINE,
        },
        style,
      ]}
    >
      <Animated.Text
        numberOfLines={1}
        style={[
          styles.ghost,
          { fontSize: line.fontSize, lineHeight, color },
          canBlur && line.blur > 0 ? { filter: `blur(${line.blur}px)` } : null,
        ]}
      >
        {line.text}
      </Animated.Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  ghost: {
    fontFamily: RUN_FONT.text700,
    textAlign: 'center',
    includeFontPadding: false,
  },
});

export function WordsLayer({ children }: { children: React.ReactNode }) {
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {children}
    </View>
  );
}
