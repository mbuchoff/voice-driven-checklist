import {
  Pressable,
  Text,
  type NativePointerEvent,
  type NativeSyntheticEvent,
  type ViewStyle,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type AnimatedStyle,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { Icon } from '@/src/components/Icon';
import type { RunColors } from './sideways/runColors';
import type { Rect } from './sideways/runLayout';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

export const STOP_CONTROL_REST_SIZE = 46;
const STOP_CONTROL_RING_PAD = 4;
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
  bounds: Rect,
) {
  'worklet';
  return {
    left: Math.max(bounds.left + STOP_CONTROL_RING_PAD, Math.min(
      pointerX - size / 2,
      bounds.left + bounds.width - size - STOP_CONTROL_RING_PAD,
    )),
    top: Math.max(bounds.top + STOP_CONTROL_RING_PAD, Math.min(
      pointerY - size / 2,
      bounds.top + bounds.height - size - STOP_CONTROL_RING_PAD,
    )),
  };
}

export type StopHold = {
  stopHoldProgress: SharedValue<number>;
  onBeginStopHold: () => void;
  onReleaseStopHold: () => void;
  onRequestStop: () => void | Promise<void>;
};

export function StopRunControl({
  anchor,
  bounds,
  buttonFilter,
  chromeFilter,
  colors,
  renderToHardwareTextureAndroid,
  talkBackEnabled,
  holdingStop,
  stopHoldProgress,
  onBeginStopHold,
  onReleaseStopHold,
  onRequestStop,
}: StopHold & {
  anchor: Pick<Rect, 'left' | 'top'>;
  /** The visible screen in the gesture target's coordinates. */
  bounds: Rect;
  buttonFilter: AnimatedStyle<ViewStyle>;
  chromeFilter: AnimatedStyle<ViewStyle>;
  /** The run screen's colours. */
  colors: RunColors;
  renderToHardwareTextureAndroid: boolean;
  talkBackEnabled: boolean;
  holdingStop: boolean;
}) {
  const stopControlSize = useSharedValue(STOP_CONTROL_REST_SIZE);
  const stopGestureActive = useSharedValue(false);
  const pointerX = useSharedValue(STOP_CONTROL_REST_SIZE / 2);
  const pointerY = useSharedValue(STOP_CONTROL_REST_SIZE / 2);
  const maxSize = Math.max(0, Math.min(bounds.width, bounds.height) - 2 * STOP_CONTROL_RING_PAD);
  const stopControlPositionStyle = useAnimatedStyle(() =>
    getStopControlPosition(
      Math.min(stopControlSize.value, maxSize),
      pointerX.value,
      pointerY.value,
      bounds,
    ),
  );
  const stopControlSizeStyle = useAnimatedStyle(() => {
    const size = Math.min(stopControlSize.value, maxSize);
    return { width: size, height: size, borderRadius: size / 2 };
  });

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
      stopControlSize.value = withTiming(STOP_CONTROL_REST_SIZE, timing);
      pointerX.value = withTiming(STOP_CONTROL_REST_SIZE / 2, timing);
      pointerY.value = withTiming(STOP_CONTROL_REST_SIZE / 2, timing);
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
          position: 'absolute',
          left: anchor.left,
          top: anchor.top,
          width: STOP_CONTROL_REST_SIZE,
          height: STOP_CONTROL_REST_SIZE,
          overflow: 'visible',
          zIndex: 8,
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
          {/* This moving filter needs room for the ring that extends beyond the circle. */}
          <Animated.View
            renderToHardwareTextureAndroid={renderToHardwareTextureAndroid}
            style={[{ padding: STOP_CONTROL_RING_PAD, margin: -STOP_CONTROL_RING_PAD }, buttonFilter]}
          >
            <Animated.View
              testID="stop-hold-control"
              style={[
                {
                  borderWidth: 1,
                  borderColor: colors.border,
                  backgroundColor: colors.surface,
                  alignItems: 'center',
                  justifyContent: 'center',
                },
                stopControlSizeStyle,
              ]}
            >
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
          </Animated.View>
          {holdingStop ? (
            <Animated.View style={chromeFilter}>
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
            </Animated.View>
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
      style={{
        position: 'absolute',
        top: -STOP_CONTROL_RING_PAD,
        right: -STOP_CONTROL_RING_PAD,
        bottom: -STOP_CONTROL_RING_PAD,
        left: -STOP_CONTROL_RING_PAD,
      }}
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
