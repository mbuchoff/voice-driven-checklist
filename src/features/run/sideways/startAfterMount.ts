import { withTiming, type SharedValue, type WithTimingConfig } from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

/**
 * Runs `start` on the UI thread once the views React is mounting there have
 * been drawn: the task runs after the mount, then waits out the next frame
 * (the slow first draw of a new step's words, with their text layout and new
 * glyph sizes) and starts on the frame after it.
 *
 * An animation started earlier would already be part way through when that
 * slow frame finished, and look like a jump; started this way it begins
 * from its first frame.
 */
export function afterFirstDraw(start: () => void) {
  scheduleOnUI(() => {
    'worklet';
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        start();
      });
    });
  });
}

/** A timing animation from `from` to `to`, started after the first draw. */
export function timingAfterMount(
  value: SharedValue<number>,
  from: number,
  to: number,
  config: WithTimingConfig,
  onDone?: () => void,
) {
  value.value = from;
  afterFirstDraw(() => {
    'worklet';
    value.value = withTiming(to, config, (finished) => {
      if (finished && onDone) scheduleOnRN(onDone);
    });
  });
}
