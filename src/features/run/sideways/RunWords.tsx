import { memo } from 'react';
import { Platform, StyleSheet } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';

import { EASE_IN_OUT } from './bezier';
import { RUN_FONT } from './runFonts';
import { GHOST_FONT_SIZE, GHOST_MAX_WIDTH, STEP_LETTER_SPACING, STEP_LINE_HEIGHT } from './runLayout';
import { GHOST_LINE, GHOST_LINE_HEIGHT, type Scene, type WordRect } from './runScene';
import { linePose, wordPose, wordsShown, type Move } from './stepMoves';
import { WAVE_MS, type RunClock } from './useRunClock';

/** Roboto Flex's ascent plus descent, per font size (1900 + 500 of 2048). */
const FONT_HEIGHT = (1900 + 500) / 2048;

/** A step change's glide (650 ms, cubic-bezier(.22,.75,.2,1)). */
export const STEP_MOVE_MS = 650;

/** Android draws a blur filter from version 12; the web always does. */
const canBlur = Platform.OS === 'web' || (Platform.OS === 'android' && Number(Platform.Version) >= 31);

/** What every word and line reads on the UI thread to know where it is. */
export type MoveState = {
  scenes: SharedValue<Scene[]>;
  move: SharedValue<Move>;
  t: SharedValue<number>;
  lift: SharedValue<number>;
};

function Word({
  step,
  index,
  text,
  rest,
  wave,
  state,
  clock,
  color,
}: {
  step: number;
  index: number;
  text: string;
  /** Where the word sits when its step is current (its box is laid out there). */
  rest: WordRect;
  wave: number;
  state: MoveState;
  clock: RunClock;
  color: string;
}) {
  const { fontSize } = rest;
  const lineHeight = STEP_LINE_HEIGHT * fontSize;
  const outer = useAnimatedStyle(() => {
    const pose = wordPose(state.scenes.value, state.move.value, state.t.value, step, index);
    // Hidden: the same value every frame, so nothing is sent to the view.
    if (!pose) return { opacity: 0 };
    return {
      opacity: pose.opacity,
      transform: [
        { translateX: pose.cx - rest.cx },
        { translateY: pose.cy - rest.cy + state.lift.value },
        { scaleX: pose.w / Math.max(1, rest.width) },
        { scaleY: pose.h / fontSize },
      ],
    };
  });
  // The word wave: each word bobs, a little later than the one before
  // (only while the word is drawn; otherwise the view is left alone).
  const inner = useAnimatedStyle(() => {
    if (!wordsShown(state.move.value, state.t.value, step)) return { opacity: 1 };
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
      {/* The text keeps its full height (ascent and descent), placed so its
          baseline sits where the 1.08 line puts it: a shorter text box cuts
          off descenders like the g of "Lunges" on Android. */}
      <Animated.Text
        numberOfLines={1}
        style={[
          {
            position: 'absolute',
            left: 0,
            top: ((STEP_LINE_HEIGHT - FONT_HEIGHT) / 2) * fontSize,
            fontFamily: RUN_FONT.display760,
            fontSize,
            letterSpacing: STEP_LETTER_SPACING * fontSize,
            color,
            includeFontPadding: false,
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
 * A step's words, drawn one by one so each bobs in the word wave and flies
 * on its own between the step and its neighbours' lines. They stay mounted
 * while the step is near the current one; where they are is worked out on
 * the UI thread, so a step change starts without creating any view.
 */
export const StepWords = memo(function StepWords({
  step,
  words,
  rects,
  wave,
  state,
  clock,
  color,
}: {
  step: number;
  words: string[];
  rects: WordRect[];
  wave: number;
  state: MoveState;
  clock: RunClock;
  color: string;
}) {
  return (
    <>
      {words.map((word, i) =>
        rects[i] ? (
          <Word key={i} step={step} index={i} text={word} rest={rects[i]} wave={wave} state={state} clock={clock} color={color} />
        ) : null,
      )}
    </>
  );
});

/**
 * A neighbouring step's line: above the current step, or in the list below.
 * Every step's line stays mounted; on the UI thread each slides along the
 * list, drops in, leaves upward or hides while words fly out of or into it.
 */
export const StepLine = memo(function StepLine({
  step,
  text,
  blur,
  state,
  color,
}: {
  step: number;
  text: string;
  /** Later lines in the list are a touch blurrier (set at rest). */
  blur: number;
  state: MoveState;
  color: string;
}) {
  const style = useAnimatedStyle(() => {
    const pose = linePose(state.scenes.value, state.move.value, state.t.value, step);
    if (!pose) return { opacity: 0 };
    return {
      opacity: pose.opacity,
      transform: [
        { translateX: pose.cx - GHOST_MAX_WIDTH / 2 },
        { translateY: pose.cy - GHOST_LINE / 2 + state.lift.value },
        { scale: pose.size / GHOST_FONT_SIZE },
      ],
    };
  });
  return (
    <Animated.View
      pointerEvents="none"
      style={[{ position: 'absolute', left: 0, top: 0, width: GHOST_MAX_WIDTH, height: GHOST_LINE }, style]}
    >
      <Animated.Text
        numberOfLines={1}
        style={[
          styles.ghost,
          { fontSize: GHOST_FONT_SIZE, lineHeight: GHOST_FONT_SIZE * GHOST_LINE_HEIGHT, color },
          canBlur && blur > 0 ? { filter: `blur(${blur}px)` } : null,
        ]}
      >
        {text}
      </Animated.Text>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  ghost: {
    fontFamily: RUN_FONT.text700,
    textAlign: 'center',
    includeFontPadding: false,
  },
});
