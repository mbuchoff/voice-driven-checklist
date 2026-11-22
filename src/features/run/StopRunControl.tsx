import {
  Pressable,
  Text,
  type NativePointerEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { Icon } from '@/src/components/Icon';
import type { RunColors } from './sideways/runColors';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

const STOP_CONTROL_REST_SIZE = 44;
/** The sideways run screen's ✕ (Run Round 14) is a little larger. */
export const SIDEWAYS_STOP_SIZE = 46;
const STOP_CONTROL_MIN_HELD_SIZE = 66;
const STOP_CONTROL_MAX_HELD_SIZE = 108;
const STOP_CONTROL_CONTACT_PADDING = 24;
const STOP_CONTROL_RETURN_MS = 140;

export function getHeldStopControlSize(width: number, height: number) {
  'worklet';
  return Math.min(
    STOP_CONTROL_MAX_HELD_SIZE,
    Math.max(
      STOP_CONTROL_MIN_HELD_SIZE,
      Math.max(width, height) + STOP_CONTROL_CONTACT_PADDING,
    ),
  );
}

export function applyHeldStopControlSizeIfActive(
  size: Pick<SharedValue<number>, 'value'>,
  holdActive: Pick<SharedValue<boolean>, 'value'>,
  width: number,
  height: number,
) {
  'worklet';
  if (!holdActive.value) return false;
  size.value = getHeldStopControlSize(width, height);
  return true;
}

export function getStopControlPosition(
  size: number,
  pointerX: number,
  pointerY: number,
) {
  'worklet';
  return {
    left: pointerX - size / 2,
    top: pointerY - size / 2,
  };
}

export function StopRunControl({
  colors,
  talkBackEnabled,
  holdingStop,
  stopHoldProgress,
  onBeginStopHold,
  onReleaseStopHold,
  onRequestStop,
  restSize = STOP_CONTROL_REST_SIZE,
}: {
  restSize?: number;
  /** The run screen's colours. */
  colors: RunColors;
  talkBackEnabled: boolean;
  holdingStop: boolean;
  stopHoldProgress: SharedValue<number>;
  onBeginStopHold: () => void;
  onReleaseStopHold: () => void;
  onRequestStop: () => void | Promise<void>;
}) {
  const stopControlSize = useSharedValue(restSize);
  const stopGestureActive = useSharedValue(false);
  const pointerX = useSharedValue(restSize / 2);
  const pointerY = useSharedValue(restSize / 2);
  const stopControlPositionStyle = useAnimatedStyle(() =>
    getStopControlPosition(
      stopControlSize.value,
      pointerX.value,
      pointerY.value,
    ),
  );
  const stopControlSizeStyle = useAnimatedStyle(() => ({
    width: stopControlSize.value,
    height: stopControlSize.value,
    borderRadius: stopControlSize.value / 2,
  }));

  const sizeForPointerContact = (
    event: NativeSyntheticEvent<NativePointerEvent>,
  ) => {
    if (talkBackEnabled) return;
    const { width, height } = event.nativeEvent;
    scheduleOnUI(
      applyHeldStopControlSizeIfActive,
      stopControlSize,
      stopGestureActive,
      width,
      height,
    );
  };

  const stopGesture = Gesture.Pan()
    .withTestId('stop-hold-gesture')
    .enabled(!talkBackEnabled)
    .minDistance(0)
    .maxPointers(1)
    .shouldCancelWhenOutside(false)
    .onBegin((event) => {
      'worklet';
      stopGestureActive.value = true;
      stopControlSize.value = Math.max(
        stopControlSize.value,
        STOP_CONTROL_MIN_HELD_SIZE,
      );
      pointerX.value = event.x;
      pointerY.value = event.y;
      scheduleOnRN(onBeginStopHold);
    })
    .onUpdate((event) => {
      'worklet';
      pointerX.value = event.x;
      pointerY.value = event.y;
    })
    .onFinalize(() => {
      'worklet';
      stopGestureActive.value = false;
      const timing = { duration: STOP_CONTROL_RETURN_MS };
      stopControlSize.value = withTiming(restSize, timing);
      pointerX.value = withTiming(restSize / 2, timing);
      pointerY.value = withTiming(restSize / 2, timing);
      scheduleOnRN(onReleaseStopHold);
    });

  return (
    <GestureDetector gesture={stopGesture}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Stop run"
        accessibilityHint={
          talkBackEnabled
            ? 'Opens a confirmation dialog'
            : 'Press and hold for one point two seconds'
        }
        testID="stop-run"
        onPointerDown={sizeForPointerContact}
        onPress={() => {
          if (talkBackEnabled) void onRequestStop();
        }}
        style={{
          width: restSize,
          height: restSize,
          overflow: 'visible',
        }}
      >
        <Animated.View
          pointerEvents="none"
          style={[
            {
              position: 'absolute',
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
            },
            stopControlPositionStyle,
          ]}
        >
          <Animated.View
            testID="stop-hold-control"
            style={[
              {
                width: restSize,
                height: restSize,
                borderRadius: restSize / 2,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.surface,
                alignItems: 'center',
                justifyContent: 'center',
              },
              stopControlSizeStyle,
            ]}
          >
            {/* The progress ring shows only while held; at rest the ✕ has a thin border. */}
            {holdingStop ? (
              <HoldProgressRing
                progress={stopHoldProgress}
                color={colors.accent}
                trackColor={colors.border}
              />
            ) : null}
            <Icon
              name="close"
              color={colors.text}
              size={holdingStop ? 26 : 20}
              testID="stop-run-icon"
            />
          </Animated.View>
          {holdingStop ? (
            <Text
              numberOfLines={1}
              style={{
                color: colors.onAccent,
                backgroundColor: colors.accent,
                borderRadius: 9,
                paddingHorizontal: 12,
                paddingVertical: 6,
                fontWeight: '800',
                fontSize: 12,
                lineHeight: 16,
              }}
            >
              Keep holding
            </Text>
          ) : null}
        </Animated.View>
      </Pressable>
    </GestureDetector>
  );
}

function HoldProgressRing({
  progress,
  color,
  trackColor,
}: {
  progress: SharedValue<number>;
  color: string;
  trackColor: string;
}) {
  const circumference = 2 * Math.PI * 24;
  const animatedProps = useAnimatedProps(() => ({
    strokeDashoffset: circumference * (1 - progress.value),
  }));

  return (
    <Animated.View
      pointerEvents="none"
      style={{ position: 'absolute', top: -4, right: -4, bottom: -4, left: -4 }}
    >
      <Svg testID="stop-progress-arc" width="100%" height="100%" viewBox="0 0 52 52">
        <Circle
          cx="26"
          cy="26"
          r="24"
          fill="none"
          stroke={trackColor}
          strokeWidth="3"
        />
        <AnimatedCircle
          animatedProps={animatedProps}
          cx="26"
          cy="26"
          r="24"
          fill="none"
          stroke={color}
          strokeWidth="3"
          strokeDasharray={`${circumference} ${circumference}`}
          strokeLinecap="round"
          rotation={-90}
          origin="26, 26"
        />
      </Svg>
    </Animated.View>
  );
}
