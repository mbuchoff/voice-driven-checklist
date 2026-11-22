import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Pressable, Text, View, type LayoutChangeEvent, type TextStyle } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming, type AnimatedStyle } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';

import { GLIDE } from './bezier';
import { ConfirmButton, CONFIRM_SIZE, DIAL_HEIGHT, DIAL_WIDTH, RepsDial, RepsLabel, repsWord } from './RepsDial';
import { RUN_FONT } from './runFonts';
import type { RunColors } from './runColors';
import { RunIcon } from './RunIcons';
import { timingAfterMount } from './startAfterMount';

/** Confirming or reopening a count: its flights (560 ms). */
const FLY_MS = 560;
const DIAL_GAP = 0.35;
/** The dial and its ✓, in em: width, and where the picked number and the ✓ sit from its centre. */
const LINE_WIDTH = DIAL_WIDTH + DIAL_GAP + CONFIRM_SIZE * 0.95;
const NUMBER_X = -LINE_WIDTH / 2 + DIAL_WIDTH / 2;
const CHECK_X = LINE_WIDTH / 2 - (CONFIRM_SIZE * 0.95) / 2;
const LINE_Y = DIAL_HEIGHT / 2;

type PillLayout = { left: number; numberX: number; numberY: number; checkX: number; checkY: number };

function Haze({ colors }: { colors: RunColors }) {
  // A soft backdrop behind the bare dial, so the faint later steps don't show through it.
  return (
    <Svg style={{ position: 'absolute', left: -56, right: -56, top: -22, bottom: -22, opacity: 0.6 }} pointerEvents="none">
      <Defs>
        <RadialGradient id="haze" cx="50%" cy="50%" rx="50%" ry="50%">
          <Stop offset="0.55" stopColor={colors.background2} stopOpacity={1} />
          <Stop offset="0.75" stopColor={colors.background2} stopOpacity={0.7} />
          <Stop offset="1" stopColor={colors.background2} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill="url(#haze)" />
    </Svg>
  );
}

/** "15 of 15 reps ✓": a confirmed count. Tap it to change it. */
function ConfirmedPill({
  value,
  target,
  em,
  colors,
  stepText,
  onPress,
  hideParts,
  restOpacity,
  onLayoutParts,
  testID,
}: {
  value: number;
  target: number;
  em: number;
  colors: RunColors;
  stepText: string;
  onPress?: () => void;
  hideParts: boolean;
  restOpacity?: AnimatedStyle<TextStyle>;
  onLayoutParts?: (parts: { pill: LayoutChangeEvent['nativeEvent']['layout']; number?: LayoutChangeEvent['nativeEvent']['layout']; check?: LayoutChangeEvent['nativeEvent']['layout'] }) => void;
  testID?: string;
}) {
  const parts = useRef<{ pill?: any; number?: any; check?: any }>({});
  const report = () => {
    if (parts.current.pill) onLayoutParts?.(parts.current as never);
  };
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={`${stepText}, ${value} of ${target} ${repsWord(target)}, confirmed`}
      accessibilityHint="Double-tap to change"
      onPress={onPress}
      onLayout={(event) => {
        parts.current.pill = event.nativeEvent.layout;
        report();
      }}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 0.45 * em,
        paddingVertical: 0.25 * em,
        paddingHorizontal: 0.8 * em,
        minHeight: 2.2 * em,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: 'transparent',
      }}
    >
      <Text
        onLayout={(event) => {
          parts.current.number = event.nativeEvent.layout;
          report();
        }}
        style={{ fontFamily: RUN_FONT.text800, fontSize: 1.5 * em, lineHeight: 1.5 * em * 1.1, color: colors.text, includeFontPadding: false, fontVariant: ['tabular-nums'], opacity: hideParts ? 0 : 1 }}
      >
        {value}
      </Text>
      <Animated.Text style={[{ fontFamily: RUN_FONT.text700, fontSize: 0.72 * em, color: colors.muted, includeFontPadding: false }, restOpacity]}>
        of {target} {repsWord(target)}
      </Animated.Text>
      <View
        onLayout={(event) => {
          parts.current.check = event.nativeEvent.layout;
          report();
        }}
        style={{ opacity: hideParts ? 0 : 1 }}
      >
        <RunIcon name="check" size={em} color={colors.ring} />
      </View>
    </Pressable>
  );
}

function labelFor(value: number, target: number) {
  return value === target ? `reps · target ${target} · drag to change, ✓ to accept` : `reps · target ${target} · ✓ to accept`;
}

/**
 * The current step's reps, under its time: the dial with its ✓ and label, or,
 * once confirmed, the count. Confirming flies the picked number into the
 * count and the ✓ into its small tick; reopening flies them back.
 */
export function CurrentReps({
  stepIndex,
  stepText,
  value,
  target,
  confirmed,
  place,
  unitWidth,
  colors,
  glide,
  glideKey,
  onChange,
  onConfirm,
  onReopen,
  onEmHeight,
}: {
  stepIndex: number;
  stepText: string;
  value: number;
  target: number;
  confirmed: boolean;
  place: { cx: number; top: number; fontSize: number };
  unitWidth: number;
  colors: RunColors;
  /** Gliding here from where the last step's reps were: dx, dy and scale at the start. */
  glide: { dx: number; dy: number; scale: number } | null;
  /** Changes with each arrival, so the glide runs once per step change. */
  glideKey: number;
  onChange: (n: number) => void;
  onConfirm: () => void;
  onReopen: () => void;
  onEmHeight: (height: number) => void;
}) {
  const em = place.fontSize;
  const [flight, setFlight] = useState<'accept' | 'reopen' | null>(null);
  const progress = useSharedValue(1);
  const shownRef = useRef({ stepIndex, confirmed });
  const [pill, setPill] = useState<PillLayout | null>(null);

  // Confirming or reopening on the same step flies; arriving at a step doesn't.
  useLayoutEffect(() => {
    const was = shownRef.current;
    shownRef.current = { stepIndex, confirmed };
    if (was.stepIndex !== stepIndex || was.confirmed === confirmed) return;
    setFlight(confirmed ? 'accept' : 'reopen');
    timingAfterMount(progress, 0, 1, { duration: FLY_MS, easing: Easing.linear }, () => setFlight(null));
  }, [confirmed, progress, stepIndex]);

  const move = useSharedValue(glide ? 0 : 1);
  useLayoutEffect(() => {
    if (!glide) return;
    timingAfterMount(move, 0, 1, { duration: 650, easing: Easing.linear });
    // Once per step change (the glide object is new on every render).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [glideKey]);
  const glideStyle = useAnimatedStyle(() => {
    if (!glide) return { transform: [] };
    const e = 1 - GLIDE(move.value);
    return { transform: [{ translateX: glide.dx * e }, { translateY: glide.dy * e }, { scale: 1 + (glide.scale - 1) * e }] };
  });

  const half = unitWidth / 2;
  // The dial fading where it was, and the pill gathering around the flown number.
  const dialGhost = useAnimatedStyle(() => {
    const t = Math.min(1, progress.value / 0.6);
    const e = 1 - Math.pow(1 - t, 2);
    return { opacity: 1 - e, transform: [{ scale: 1 - 0.1 * e }] };
  });
  const pillRest = useAnimatedStyle(() => {
    if (flight !== 'accept') return { opacity: 1, transform: [{ translateX: 0 }] };
    const t = Math.max(0, Math.min(1, (progress.value - 0.45) / 0.6));
    const e = GLIDE(t);
    return { opacity: e, transform: [{ translateX: -6 * (1 - e) }] };
  });
  const pillGhost = useAnimatedStyle(() => {
    const t = Math.min(1, progress.value / 0.45);
    const e = t * t;
    return { opacity: 1 - e, transform: [{ translateX: 8 * e }] };
  });
  const dialIn = useAnimatedStyle(() => {
    if (flight !== 'reopen') return { opacity: 1, transform: [{ scale: 1 }] };
    const t = Math.max(0, Math.min(1, (progress.value - 0.3) / 0.7));
    const e = GLIDE(t);
    return { opacity: e, transform: [{ scale: 0.92 + 0.08 * e }] };
  });
  const labelIn = useAnimatedStyle(() => {
    if (flight !== 'reopen') return { opacity: 1 };
    return { opacity: Math.max(0, Math.min(1, (progress.value - 0.4) / 0.6)) };
  });

  // Where the number and the ✓ fly between (centres, from the reps' top centre).
  const dialNumber = { x: NUMBER_X * em, y: LINE_Y * em, size: 1.35 * em };
  const dialCheck = { x: CHECK_X * em, y: LINE_Y * em, icon: 1.05 * 0.95 * em };
  const pillNumber = pill ? { x: pill.numberX, y: pill.numberY, size: 1.5 * em } : null;
  const pillCheck = pill ? { x: pill.checkX, y: pill.checkY, icon: em } : null;

  const numberFlight = useAnimatedStyle(() => {
    if (!flight || !pillNumber) return { opacity: 0 };
    const e = GLIDE(progress.value);
    const a = flight === 'accept' ? dialNumber : pillNumber;
    const b = flight === 'accept' ? pillNumber : dialNumber;
    const x = a.x + (b.x - a.x) * e;
    const y = a.y + (b.y - a.y) * e;
    const scale = (a.size + (b.size - a.size) * e) / b.size;
    return { opacity: 1, transform: [{ translateX: x }, { translateY: y }, { scale }] };
  });
  const checkFlight = useAnimatedStyle(() => {
    if (!flight || !pillCheck) return { opacity: 0 };
    const e = GLIDE(progress.value);
    const toSmall = flight === 'accept' ? e : 1 - e;
    const x = dialCheck.x + (pillCheck.x - dialCheck.x) * toSmall;
    const y = dialCheck.y + (pillCheck.y - dialCheck.y) * toSmall;
    const scale = 1 + (pillCheck.icon / dialCheck.icon - 1) * toSmall;
    return { opacity: 1, transform: [{ translateX: x }, { translateY: y }, { scale }] };
  });
  const checkCircle = useAnimatedStyle(() => {
    const e = GLIDE(progress.value);
    const toSmall = flight === 'accept' ? e : 1 - e;
    return { opacity: 1 - toSmall };
  });
  const checkWhite = useAnimatedStyle(() => {
    const e = GLIDE(progress.value);
    return { opacity: 1 - (flight === 'accept' ? e : 1 - e) };
  });

  const dialLine = (hidden: boolean, interactive: boolean) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: DIAL_GAP * em }} pointerEvents={interactive ? 'auto' : 'none'}>
      <RepsDial
        key={stepIndex}
        value={value}
        target={target}
        em={em}
        colors={colors}
        stepText={stepText}
        onChange={onChange}
        hideValue={hidden}
        testID={interactive ? `run-reps-dial-${stepIndex}` : undefined}
      />
      <ConfirmButton
        em={em}
        colors={colors}
        onPress={onConfirm}
        hidden={hidden}
        label={`Confirm ${value} ${repsWord(value)}`}
        testID={interactive ? `run-reps-confirm-${stepIndex}` : undefined}
      />
    </View>
  );

  return (
    <Animated.View
      style={[{ position: 'absolute', left: place.cx - half, top: place.top, width: unitWidth, alignItems: 'center' }, glideStyle]}
      pointerEvents="box-none"
    >
      <View
        style={{ alignItems: 'center' }}
        onLayout={(event) => onEmHeight(event.nativeEvent.layout.height / em)}
      >
        <Haze colors={colors} />
        {confirmed ? (
          <ConfirmedPill
            testID={`run-reps-confirmed-${stepIndex}`}
            value={value}
            target={target}
            em={em}
            colors={colors}
            stepText={stepText}
            onPress={onReopen}
            hideParts={flight === 'accept'}
            restOpacity={pillRest}
          />
        ) : (
          <Animated.View style={[{ alignItems: 'center', gap: 6 }, dialIn]}>
            {dialLine(flight === 'reopen', true)}
            <Animated.View style={labelIn}>
              <RepsLabel text={labelFor(value, target)} em={em} colors={colors} />
            </Animated.View>
          </Animated.View>
        )}
      </View>

      {/* The count's layout, measured where it would sit, so a flight knows where to land. */}
      <View style={{ position: 'absolute', left: 0, right: 0, top: 0, alignItems: 'center', opacity: 0 }} pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <ConfirmedPill
          value={value}
          target={target}
          em={em}
          colors={colors}
          stepText={stepText}
          hideParts={false}
          onLayoutParts={({ pill: p, number, check }) => {
            if (!number || !check) return;
            const left = p.x - half;
            setPill({
              left,
              numberX: left + number.x + number.width / 2,
              numberY: p.y + number.y + number.height / 2,
              checkX: left + check.x + check.width / 2,
              checkY: p.y + check.y + check.height / 2,
            });
          }}
        />
      </View>

      {flight === 'accept' ? (
        <Animated.View style={[{ position: 'absolute', top: 0, left: 0, right: 0, alignItems: 'center' }, dialGhost]} pointerEvents="none">
          {dialLine(true, false)}
        </Animated.View>
      ) : null}
      {flight === 'reopen' ? (
        <Animated.View style={[{ position: 'absolute', top: 0, left: 0, right: 0, alignItems: 'center' }, pillGhost]} pointerEvents="none">
          <ConfirmedPill value={value} target={target} em={em} colors={colors} stepText={stepText} hideParts />
        </Animated.View>
      ) : null}
      {flight ? (
        <>
          <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: half, top: 0, width: 0, height: 0, alignItems: 'center', justifyContent: 'center' }, numberFlight]}>
            <Text style={{ position: 'absolute', fontFamily: RUN_FONT.text800, fontSize: 1.5 * em, color: colors.text, includeFontPadding: false, fontVariant: ['tabular-nums'], width: 4 * em, textAlign: 'center' }}>
              {value}
            </Text>
          </Animated.View>
          <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: half, top: 0, width: 0, height: 0, alignItems: 'center', justifyContent: 'center' }, checkFlight]}>
            <Animated.View
              style={[{ position: 'absolute', width: CONFIRM_SIZE * 0.95 * em, height: CONFIRM_SIZE * 0.95 * em, borderRadius: em, backgroundColor: colors.ring }, checkCircle]}
            />
            <View style={{ position: 'absolute' }}>
              <RunIcon name="check" size={1.05 * 0.95 * em} color={colors.ring} />
            </View>
            <Animated.View style={[{ position: 'absolute' }, checkWhite]}>
              <RunIcon name="check" size={1.05 * 0.95 * em} color="#ffffff" />
            </Animated.View>
          </Animated.View>
        </>
      ) : null}
    </Animated.View>
  );
}

/**
 * Reps not confirmed when the run moved on wait in the lower-left corner: a
 * small card with the step, its dial and its ✓. It flies there from the
 * step's dial, and shrinks away once confirmed.
 */
export function CarryCard({
  stepIndex,
  stepText,
  value,
  target,
  leaving,
  flyFrom,
  colors,
  onChange,
  onConfirm,
  onGone,
}: {
  stepIndex: number;
  stepText: string;
  value: number;
  target: number;
  leaving: boolean;
  /** Where the step's dial and ✓ were (screen centre and width), to fly from. */
  flyFrom: { cx: number; cy: number; width: number } | null;
  colors: RunColors;
  onChange: (n: number) => void;
  onConfirm: () => void;
  onGone: () => void;
}) {
  const em = 16;
  const [line, setLine] = useState<{ cx: number; cy: number; width: number } | null>(null);
  const [card, setCard] = useState<{ x: number; y: number } | null>(null);
  const fly = useSharedValue(flyFrom ? 0 : 1);
  const out = useSharedValue(0);
  const started = useRef(false);
  const cardWidth = useSharedValue(0);
  const cardHeight = useSharedValue(0);
  useEffect(() => {
    if (!flyFrom || !line || !card || started.current) return;
    started.current = true;
    timingAfterMount(fly, 0, 1, { duration: 650, easing: Easing.linear });
  }, [card, fly, flyFrom, line]);
  useEffect(() => {
    if (!leaving) return;
    out.value = withTiming(1, { duration: 450, easing: Easing.bezier(0.42, 0, 1, 1) }, (finished) => {
      if (finished) scheduleOnRN(onGone);
    });
  }, [leaving, onGone, out]);
  const cardStyle = useAnimatedStyle(() => {
    const leave = out.value;
    let dx = 0;
    let dy = 8 * leave;
    let s = 1 - 0.2 * leave;
    let chrome = 1;
    if (flyFrom && line && card && fly.value < 1) {
      const e = GLIDE(fly.value);
      const k = flyFrom.width / line.width;
      const ox = card.x + line.cx;
      const oy = card.y + line.cy;
      const fx = (flyFrom.cx - ox) * (1 - e);
      const fy = (flyFrom.cy - oy) * (1 - e);
      const k2 = k + (1 - k) * e;
      // Scale about the dial line's centre, not the card's.
      const cx = card.x + line.cx;
      const cy = card.y + line.cy;
      dx = fx + (cx - (card.x + cardWidth.value / 2)) * (1 - k2);
      dy = fy + (cy - (card.y + cardHeight.value / 2)) * (1 - k2);
      s = k2;
      chrome = e;
    } else if (!flyFrom || fly.value >= 1) {
      chrome = 1;
    }
    // Flying in, it stays hidden until it knows where it lands (one frame), so it never shows in the corner first.
    const waiting = !!flyFrom && (!line || !card);
    return { opacity: waiting ? 0 : 1 - leave, transform: [{ translateX: dx }, { translateY: dy }, { scale: s }], backgroundColor: chrome >= 1 ? colors.card : 'transparent', borderColor: chrome >= 1 ? colors.border : 'transparent' };
  });
  const labelStyle = useAnimatedStyle(() => {
    if (!flyFrom || fly.value >= 1) return { opacity: 1 };
    return { opacity: fly.value < 0.5 ? 0 : (fly.value - 0.5) * 2 };
  });
  return (
    <Animated.View
      testID="run-carry"
      onLayout={(event) => {
        const { x, y, width, height } = event.nativeEvent.layout;
        cardWidth.value = width;
        cardHeight.value = height;
        setCard({ x, y });
      }}
      style={[
        {
          position: 'absolute',
          left: 18,
          bottom: 12,
          zIndex: 4,
          alignItems: 'center',
          gap: 2,
          paddingTop: 6,
          paddingHorizontal: 8,
          paddingBottom: 8,
          borderRadius: 18,
          borderWidth: 1,
          boxShadow: '0 8px 22px rgba(10,30,24,0.12)',
        },
        cardStyle,
      ]}
    >
      <Animated.View style={labelStyle}>
        <RepsLabel text={`${stepText} · reps`} em={em} colors={colors} strong />
      </Animated.View>
      <View
        style={{ flexDirection: 'row', alignItems: 'center', gap: 0.3 * em }}
        onLayout={(event) => {
          const { x, y, width, height } = event.nativeEvent.layout;
          setLine({ cx: x + width / 2, cy: y + height / 2, width });
        }}
      >
        <RepsDial value={value} target={target} em={em} colors={colors} stepText={stepText} onChange={onChange} testID={`run-carry-dial-${stepIndex}`} />
        <ConfirmButton em={em} colors={colors} onPress={onConfirm} label={`Confirm ${value} ${repsWord(value)}`} testID={`run-carry-confirm-${stepIndex}`} />
      </View>
    </Animated.View>
  );
}
