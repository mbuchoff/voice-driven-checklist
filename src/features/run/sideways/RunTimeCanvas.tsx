import {
  BlendMode,
  Canvas,
  createPicture,
  PaintStyle,
  Picture,
  processTransform3d,
  Skia,
  StrokeCap,
  TileMode,
  toMatrix3,
  useFonts,
  type DataModule,
  type SkCanvas,
  type SkParagraph,
  type SkTypefaceFontProvider,
} from '@shopify/react-native-skia';
import { useDerivedValue, useSharedValue } from 'react-native-reanimated';

import { cubicBezier, GLIDE } from './bezier';
import type { FlipState, RippleState, TimeDrawing, TimeFrame, TimeLook } from './timeDrawing';
import { TIME_BASELINE, TIME_LETTER_SPACING, TIME_LINE_HEIGHT, TIME_ORIGIN_Y } from './timeMetrics';

const FAMILY = 'RobotoFlexTime';
/** The arc: stroke, opacity of the whole ring, and of its track. */
const ARC_STROKE = 5;
const RING_OPACITY = 0.9;
const TRACK_OPACITY = 0.22;
/** CSS perspective(400px) on each flipping digit. */
const PERSPECTIVE = 400;
const FLIP_OUT = cubicBezier(0.5, 0, 0.75, 0);
const ROOM = cubicBezier(0.45, 0, 0.25, 1);

type Layer = {
  frame: TimeFrame;
  lift: number;
  text: string;
  flip: FlipState | null;
  flipT: number;
  closing: number;
  closingWidth: number;
  fraction: number;
  look: TimeLook;
  /** The whole box: opacity, a drop (px), a scale and a blur (arriving or receding). */
  opacity: number;
  dy: number;
  scale: number;
  blur: number;
  ripples: RippleState[];
  now: number;
  rippleColor: string;
};

type Cache = Record<string, { paragraph: SkParagraph; advance: number; baseline: number }>;

function glyph(cache: Cache, fonts: SkTypefaceFontProvider, char: string, size: number, width: number, weight: number) {
  'worklet';
  const key = `${char}|${size}|${width}|${weight}`;
  const hit = cache[key];
  if (hit) return hit;
  if (Object.keys(cache).length > 400) for (const old of Object.keys(cache)) delete cache[old];
  const builder = Skia.ParagraphBuilder.Make({}, fonts);
  builder.pushStyle({
    fontFamilies: [FAMILY],
    fontSize: size,
    color: Skia.Color('white'),
    fontFeatures: [{ name: 'tnum', value: 1 }],
    fontVariations: [
      { axis: 'wdth', value: width },
      { axis: 'wght', value: weight },
    ],
  });
  builder.addText(char);
  const paragraph = builder.build();
  paragraph.layout(100000);
  const metrics = paragraph.getLineMetrics();
  const made = { paragraph, advance: paragraph.getMaxIntrinsicWidth(), baseline: metrics.length ? metrics[0].baseline : size * 0.93 };
  cache[key] = made;
  return made;
}

function drawLayer(canvas: SkCanvas, layer: Layer, fonts: SkTypefaceFontProvider, cache: Cache) {
  'worklet';
  const { frame, look } = layer;
  const size = Math.round(frame.fontSize * 10) / 10;
  const lineHeight = TIME_LINE_HEIGHT * size;
  const variationWidth = Math.round(look.width * 2) / 2;
  const variationWeight = Math.round(look.weight);
  canvas.save();
  canvas.translate(frame.x, frame.y + layer.lift);
  canvas.scale(frame.scale, frame.scale);
  canvas.translate(0, layer.dy);
  canvas.scale(layer.scale, layer.scale);
  // Offscreen layers cost a lot on the phone's GPU, so each is only as big
  // as what it holds, and the box's own layer is used only while it fades.
  const radius = lineHeight;
  const reach = Math.max(radius, size * 1.8) + 40;
  const fading = layer.opacity < 0.999 || layer.blur > 0.01;
  if (fading) {
    const box = Skia.Paint();
    box.setAlphaf(Math.max(0, Math.min(1, layer.opacity)));
    if (layer.blur > 0.01) box.setImageFilter(Skia.ImageFilter.MakeBlur(layer.blur, layer.blur, TileMode.Decal, null));
    canvas.saveLayer(box, Skia.XYWHRect(-reach, -reach, reach * 2, reach * 2));
  }

  // The arc behind the time: open at the bottom, as tall as twice the box.
  // (The ring's 90% opacity is folded into its track and fill.)
  const arc = Skia.Path.Make();
  arc.addArc(Skia.XYWHRect(-radius, -radius, radius * 2, radius * 2), 135, 270);
  const track = Skia.Paint();
  track.setStyle(PaintStyle.Stroke);
  track.setStrokeWidth(ARC_STROKE);
  track.setStrokeCap(StrokeCap.Round);
  track.setColor(Skia.Color(look.trackColor));
  track.setAlphaf(TRACK_OPACITY * RING_OPACITY);
  canvas.drawPath(arc, track);
  const fraction = Number.isFinite(layer.fraction) ? Math.max(0.0001, Math.min(1, layer.fraction)) : 1;
  const filled = arc.copy().trim(0, fraction, false);
  if (filled) {
    const fill = Skia.Paint();
    fill.setStyle(PaintStyle.Stroke);
    fill.setStrokeWidth(ARC_STROKE);
    fill.setStrokeCap(StrokeCap.Round);
    fill.setColor(Skia.Color(look.arcColor));
    fill.setAlphaf(RING_OPACITY * Math.max(0, Math.min(1, look.arcOpacity)));
    if (look.glow > 0.05) {
      fill.setImageFilter(Skia.ImageFilter.MakeDropShadow(0, 0, look.glow / 2, look.glow / 2, Skia.Color(look.glowColor), null));
    }
    canvas.drawPath(filled, fill);
  }

  // The digits: each in its own room, flipping where they change.
  const slots = layer.flip
    ? layer.flip.slots
    : [...layer.text].map((char) => ({ from: char, to: char, changed: false, outDelay: 0, outMs: 0, inDelay: 0, inMs: 0, widthWindow: null }));
  const spacing = TIME_LETTER_SPACING * size;
  const advanceOf = (char: string) => (char ? glyph(cache, fonts, char, size, variationWidth, variationWeight).advance + spacing : 0);
  const rooms = slots.map((slot) => {
    const from = advanceOf(slot.from);
    const to = advanceOf(slot.to);
    let room = to;
    if (slot.changed && slot.widthWindow) {
      const t = Math.max(0, Math.min(1, (layer.flipT - slot.widthWindow.delay) / Math.max(1, slot.widthWindow.ms)));
      room = from + (to - from) * ROOM(t);
    }
    return { from, to, room };
  });
  const closingRoom = layer.closingWidth * size * (1 - ROOM(Math.max(0, Math.min(1, layer.closing))));
  const total = rooms.reduce((sum, r) => sum + r.room, 0) + closingRoom;
  const top = -lineHeight / 2;
  const originY = top + TIME_ORIGIN_Y * lineHeight;

  canvas.save();
  canvas.translate(0, originY);
  const grow = look.swell * look.pop;
  canvas.scale(grow, grow);
  canvas.translate(0, -originY);
  const ink = Skia.Paint();
  ink.setAlphaf(Math.max(0, Math.min(1, look.opacity)));
  ink.setColorFilter(Skia.ColorFilter.MakeBlend(Skia.Color(look.color), BlendMode.SrcIn));
  if (look.blur > 0.01) ink.setImageFilter(Skia.ImageFilter.MakeBlur(look.blur, look.blur, TileMode.Decal, null));
  const inkWidth = total + size;
  canvas.saveLayer(ink, Skia.XYWHRect(-inkWidth / 2, top - size * 0.4, inkWidth, lineHeight + size * 0.8));
  let x = -total / 2 + closingRoom;
  slots.forEach((slot, i) => {
    const room = rooms[i];
    const draw = (char: string, advance: number, angle: number, alpha: number) => {
      if (!char || alpha <= 0.001 || Math.abs(angle) >= 89.9) return;
      const g = glyph(cache, fonts, char, size, variationWidth, variationWeight);
      const left = x + (room.room - advance) / 2;
      canvas.save();
      if (angle !== 0) {
        const ox = left + (advance - spacing) / 2;
        canvas.concat(
          toMatrix3(
            processTransform3d([
              { translateX: ox },
              { translateY: originY },
              { perspective: PERSPECTIVE },
              { rotateX: (angle * Math.PI) / 180 },
              { translateX: -ox },
              { translateY: -originY },
            ]),
          ),
        );
      }
      if (alpha < 0.999) {
        const fade = Skia.Paint();
        fade.setAlphaf(alpha);
        canvas.saveLayer(fade, Skia.XYWHRect(left - size * 0.2, top - size * 0.4, advance + size * 0.4, lineHeight + size * 0.8));
      }
      g.paragraph.paint(canvas, left, top + TIME_BASELINE * size - g.baseline);
      if (alpha < 0.999) canvas.restore();
      canvas.restore();
    };
    if (!slot.changed) {
      draw(slot.to, room.to, 0, 1);
    } else {
      const out = Math.max(0, Math.min(1, (layer.flipT - slot.outDelay) / Math.max(1, slot.outMs)));
      const eOut = FLIP_OUT(out);
      draw(slot.from, room.from, 90 * eOut, 1 - 0.6 * eOut);
      const into = Math.max(0, Math.min(1, (layer.flipT - slot.inDelay) / Math.max(1, slot.inMs)));
      const eIn = GLIDE(into);
      draw(slot.to, room.to, -90 * (1 - eIn), 0.4 + 0.6 * eIn);
    }
    x += room.room;
  });
  canvas.restore();
  canvas.restore();

  // Ripples spread from the box's centre.
  layer.ripples.forEach((ripple) => {
    const t = (layer.now - ripple.start) / 800;
    if (t < 0 || t >= 1) return;
    const k = 1 - Math.pow(1 - t, 2);
    const scale = 0.8 + (ripple.to - 0.8) * k;
    const paint = Skia.Paint();
    paint.setStyle(PaintStyle.Stroke);
    paint.setStrokeWidth(3 * scale);
    paint.setColor(Skia.Color(layer.rippleColor));
    paint.setAlphaf(0.9 * (1 - k));
    canvas.drawCircle(0, 0, 58.5 * scale, paint);
  });

  if (fading) canvas.restore();
  canvas.restore();
}

/**
 * The time and its arc, drawn with Skia so the time can narrow and thin
 * (Roboto Flex's width and weight) as it runs out, blur softly and flip
 * digit by digit. Draws the current step's time and, while one recedes, the
 * last step's.
 */
export default function RunTimeCanvas({
  drawing,
  width,
  height,
  fontSource,
}: {
  drawing: TimeDrawing;
  width: number;
  height: number;
  fontSource: DataModule;
}) {
  const fonts = useFonts({ [FAMILY]: [fontSource] });
  const cache = useSharedValue<Cache>({});
  const picture = useDerivedValue(() => {
    const d = drawing;
    return createPicture((canvas) => {
      if (!fonts) return;
      const store = cache.value;
      const ghost = d.ghost.value;
      if (ghost) {
        const t = d.ghostT.value;
        const k = RECEDE(t);
        drawLayer(canvas, {
          frame: ghost.frame,
          lift: d.lift.value,
          text: ghost.text,
          flip: null,
          flipT: 0,
          closing: 1,
          closingWidth: 0,
          fraction: ghost.fraction,
          look: ghost.look,
          opacity: 1 - k,
          dy: 0,
          scale: 1 - 0.3 * k,
          blur: 10 * k,
          ripples: [],
          now: 0,
          rippleColor: 'transparent',
        }, fonts, store);
      }
      if (d.shown.value) {
        const a = GLIDE(d.appear.value);
        drawLayer(canvas, {
          frame: d.frame.value,
          lift: d.lift.value,
          text: d.text.value,
          flip: d.flip.value,
          flipT: d.flipT.value,
          closing: d.closing.value,
          closingWidth: d.closingWidth.value,
          fraction: d.fraction.value,
          look: d.look.value,
          opacity: a,
          dy: 14 * (1 - a),
          scale: 0.94 + 0.06 * a,
          blur: 0,
          ripples: d.ripples.value,
          now: d.now.value,
          rippleColor: d.rippleColor.value,
        }, fonts, store);
      }
    }, { width, height });
  });
  return (
    <Canvas style={{ position: 'absolute', left: 0, top: 0, width, height }} pointerEvents="none">
      <Picture picture={picture} />
    </Canvas>
  );
}

/** The old time recedes from its first frame (cubic-bezier(.2,.6,.35,1)). */
const RECEDE = cubicBezier(0.2, 0.6, 0.35, 1);

