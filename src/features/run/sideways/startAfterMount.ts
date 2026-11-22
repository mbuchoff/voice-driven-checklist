import { withTiming, type SharedValue, type WithTimingConfig } from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

/**
 * Starts a timing animation on the UI thread once the views React is
 * mounting there exist. Creating a new step's views can hold the UI thread
 * for a few frames; an animation started before that would already be part
 * way through when frames resume, and look like a jump. Started this way, it
 * begins from its first frame.
 */
export function timingAfterMount(
  value: SharedValue<number>,
  from: number,
  to: number,
  config: WithTimingConfig,
  onDone?: () => void,
) {
  value.value = from;
  scheduleOnUI(() => {
    'worklet';
    value.value = from;
    value.value = withTiming(to, config, (finished) => {
      if (finished && onDone) scheduleOnRN(onDone);
    });
  });
}
