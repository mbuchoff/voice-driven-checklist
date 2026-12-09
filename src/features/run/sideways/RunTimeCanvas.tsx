import {
  BlendMode,
  Canvas,
  createPicture,
  FilterMode,
  MipmapMode,
  PaintStyle,
  Picture,
  processTransform3d,
  Skia,
  StrokeCap,
  toMatrix3,
  useFonts,
  type DataModule,
  type SkCanvas,
  type SkImage,
  type SkParagraph,
  type SkRect,
  type SkTypefaceFontProvider,
} from '@shopify/react-native-skia';
import { useState } from 'react';
import { PixelRatio, View } from 'react-native';
import { useAnimatedReaction, useDerivedValue, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { clamp01 } from './motionMath';
import { cubicBezier, GLIDE } from './bezier';
import { TIME_WEIGHT, TIME_WIDTH } from './runningOut';
import type { DigitFlip, TimeDrawing, TimeFrame, TimeLook } from './timeDrawing';
import { TIME_BASELINE, TIME_GLYPH_SIZE, TIME_LETTER_SPACING, TIME_LINE_HEIGHT, TIME_ORIGIN_Y } from './timeMetrics';

const FAMILY = 'RobotoFlexTime';
/** The arc: stroke, opacity of the whole ring, and of its track. */
const ARC_STROKE = 5;
const RING_OPACITY = 0.9;
const TRACK_OPACITY = 0.22;
/** CSS perspective(400px) on each flipping digit. */
const PERSPECTIVE = 400;
const FLIP_OUT = cubicBezier(0.5, 0, 0.75, 0);
const GLYPH_SIZE = TIME_GLYPH_SIZE;
/** The room kept around a digit's line box in its image (its ink stays inside the box). */
const SPRITE_PAD = 0.06 * GLYPH_SIZE;
/** How many digit images are kept (each about a megabyte). */
const SPRITES_KEPT = 24;
const ROOM = cubicBezier(0.45, 0, 0.25, 1);
/** The old time recedes from its first frame (cubic-bezier(.2,.6,.35,1)). */
const RECEDE = cubicBezier(0.2, 0.6, 0.35, 1);

type Layer = {
  frame: TimeFrame;
  lift: number;
  text: string;
  flip: DigitFlip | null;
  closing: number;
  look: TimeLook;
  /** Geometry and opacity for an arriving or receding time. */
  opacity: number;
  dy: number;
  scale: number;
};

type Cache = Record<string, { paragraph: SkParagraph; advance: number; baseline: number }>;

/** A digit drawn once into an image; it covers left..left+width, top..top+height from the digit's origin (glyph units). */
type Sprite = { image: SkImage; src: SkRect; left: number; top: number; width: number; height: number };
type Sprites = { items: Record<string, Sprite>; order: string[] };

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

/**
 * A digit as an image, drawn once at `pixels` per glyph unit. Big glyphs are
 * too large for Skia's glyph cache: drawn as text, they're rasterized on the
 * CPU every frame the time's scale changes (its swell never stops). Images
 * are drawn by the GPU at any scale or perspective.
 */
function sprite(sprites: Sprites, cache: Cache, fonts: SkTypefaceFontProvider, char: string, width: number, weight: number, pixels: number) {
  'worklet';
  const key = `${char}|${width}|${weight}|${pixels}`;
  const hit = sprites.items[key];
  if (hit) return hit;
  const g = glyph(cache, fonts, char, GLYPH_SIZE, width, weight);
  const w = Math.ceil((g.advance + 2 * SPRITE_PAD) * pixels);
  const h = Math.ceil((TIME_LINE_HEIGHT * GLYPH_SIZE + 2 * SPRITE_PAD) * pixels);
  const surface = Skia.Surface.Make(w, h);
  if (!surface) return null;
  const c = surface.getCanvas();
  c.scale(pixels, pixels);
  g.paragraph.paint(c, SPRITE_PAD, SPRITE_PAD + TIME_BASELINE * GLYPH_SIZE - g.baseline);
  const made: Sprite = { image: surface.makeImageSnapshot(), src: Skia.XYWHRect(0, 0, w, h), left: -SPRITE_PAD, top: -SPRITE_PAD, width: w / pixels, height: h / pixels };
  sprites.items[key] = made;
  sprites.order.push(key);
  while (sprites.order.length > SPRITES_KEPT) delete sprites.items[sprites.order.shift()!];
  return made;
}

/** The ring follows the timer independently of the digits' growth and position. */
function drawArc(canvas: SkCanvas, frame: TimeFrame, lift: number, fraction: number, color: string, glow: number, visible: number, scale: number) {
  'worklet';
  if (frame.fontSize <= 0 || visible <= 0) return;
  canvas.save();
  canvas.translate(frame.x, frame.y + lift);
  canvas.scale(frame.scale * scale, frame.scale * scale);
  const radius = TIME_LINE_HEIGHT * frame.fontSize;
  const oval = Skia.XYWHRect(-radius, -radius, radius * 2, radius * 2);
  const paint = Skia.Paint();
  paint.setAntiAlias(true);
  paint.setStyle(PaintStyle.Stroke);
  paint.setStrokeWidth(ARC_STROKE);
  paint.setStrokeCap(StrokeCap.Round);
  paint.setColor(Skia.Color(color));
  paint.setAlphaf(TRACK_OPACITY * RING_OPACITY * visible);
  canvas.drawArc(oval, 135, 270, false, paint);
  paint.setAlphaf(RING_OPACITY * visible);
  if (glow > 0.05) {
    paint.setImageFilter(Skia.ImageFilter.MakeDropShadow(0, 0, glow / 2, glow / 2, Skia.Color(color), null));
  }
  canvas.drawArc(oval, 135, 270 * Math.max(0.0001, clamp01(fraction)), false, paint);
  canvas.restore();
}

/**
 * Digits use high-resolution sprites at rest. The weight ramp draws directly
 * from cached text layouts, with no bitmap generation inside the last 10 s.
 */
function drawDigits(canvas: SkCanvas, layer: Layer, screenY: number, density: number, fonts: SkTypefaceFontProvider, cache: Cache, sprites: Sprites, pixels: number) {
  'worklet';
  const { frame, look } = layer;
  if (frame.fontSize <= 0 || layer.opacity <= 0) return;
  const size = frame.fontSize;
  const weight = Math.round(look.weight / 10) * 10;
  const k = size / GLYPH_SIZE;
  const gSize = GLYPH_SIZE;
  const gLine = TIME_LINE_HEIGHT * gSize;
  const liveFlip = layer.flip;
  const flipT = liveFlip?.elapsed ?? 0;
  const slots = liveFlip?.slots
    ?? [...layer.text].map((char) => ({ from: char, to: char, changed: false, outDelay: 0, outMs: 0, inDelay: 0, inMs: 0, widthWindow: null }));
  const spacing = TIME_LETTER_SPACING * gSize;
  const advanceOf = (char: string) => (char ? glyph(cache, fonts, char, gSize, TIME_WIDTH, weight).advance + spacing : 0);
  const rooms = slots.map((slot) => {
    const from = advanceOf(slot.from);
    const to = advanceOf(slot.to);
    let room = slot.to ? to : from;
    if (slot.widthWindow) {
      const t = clamp01((flipT - slot.widthWindow.delay) / Math.max(1, slot.widthWindow.ms));
      room = from + (to - from) * ROOM(t);
    }
    return { from, to, room };
  });
  const prefixRoom = slots.length === 1 ? advanceOf('0') + advanceOf(':') + advanceOf('1') : 0;
  const closingRoom = advanceOf('0') * (1 - ROOM(clamp01(layer.closing)));
  const total = rooms.reduce((sum, room) => sum + room.room, 0) + prefixRoom + closingRoom;
  const onesAt = (total - (rooms[rooms.length - 1]?.room ?? 0)) / 2;
  const steer = onesAt * look.center;
  const top = -gLine / 2;
  const originY = top + TIME_ORIGIN_Y * gLine;
  const figureMiddle = top + TIME_BASELINE * gSize - (728 / 2048) * gSize;
  const figureCentering = clamp01(look.approach * 3);
  const center = clamp01(look.approach * 1.5);
  const y = frame.y + layer.lift;
  const overallScale = frame.scale * layer.scale;
  const opacity = clamp01(look.opacity * layer.opacity);

  canvas.save();
  canvas.translate(frame.x, y + (screenY - y) * center * center * (3 - 2 * center));
  canvas.scale(overallScale * k * look.scale, overallScale * k * look.scale);
  canvas.translate(0, -figureMiddle * figureCentering + layer.dy / k);
  const inkWidth = total + gSize;
  const inkRect = Skia.XYWHRect(-inkWidth / 2 - steer, top - gSize * 0.4, inkWidth, gLine + gSize * 0.8);
  const ink = Skia.Paint();
  ink.setAlphaf(opacity);
  ink.setColorFilter(Skia.ColorFilter.MakeBlend(Skia.Color(look.color), BlendMode.SrcIn));

  const paintDigits = () => {
    let x = -total / 2 + prefixRoom + closingRoom - steer;
    slots.forEach((slot, i) => {
      const room = rooms[i];
      const draw = (char: string, advance: number, angle: number, alpha: number) => {
        if (!char || alpha <= 0.001 || Math.abs(angle) >= 89.9) return;
        const image = weight === TIME_WEIGHT ? sprite(sprites, cache, fonts, char, TIME_WIDTH, weight, pixels) : null;
        const left = x + (room.room - advance) / 2;
        canvas.save();
        if (angle !== 0) {
          const ox = left + (advance - spacing) / 2;
          canvas.concat(
            toMatrix3(
              processTransform3d([
                { translateX: ox },
                { translateY: originY },
                { perspective: PERSPECTIVE / k },
                { rotateX: (angle * Math.PI) / 180 },
                { translateX: -ox },
                { translateY: -originY },
              ]),
            ),
          );
        }
        let fade = null;
        if (alpha < 0.999) {
          fade = Skia.Paint();
          fade.setAlphaf(alpha);
        }
        if (image) {
          const at = Skia.XYWHRect(left + image.left, top + image.top, image.width, image.height);
          canvas.drawImageRectOptions(image.image, image.src, at, FilterMode.Linear, MipmapMode.Linear, fade);
        } else {
          const g = glyph(cache, fonts, char, gSize, TIME_WIDTH, weight);
          if (fade) canvas.saveLayer(fade, Skia.XYWHRect(left - gSize * 0.2, top - gSize * 0.4, advance + gSize * 0.4, gLine + gSize * 0.8));
          g.paragraph.paint(canvas, left, top + TIME_BASELINE * gSize - g.baseline);
          if (fade) canvas.restore();
        }
        canvas.restore();
      };
      if (!slot.changed) {
        draw(slot.to, room.to, 0, 1);
      } else {
        const out = clamp01((flipT - slot.outDelay) / Math.max(1, slot.outMs));
        const eOut = FLIP_OUT(out);
        draw(slot.from, room.from, 90 * eOut, 1 - 0.6 * eOut);
        const into = clamp01((flipT - slot.inDelay) / Math.max(1, slot.inMs));
        const eIn = GLIDE(into);
        draw(slot.to, room.to, -90 * (1 - eIn), 0.4 + 0.6 * eIn);
      }
      x += room.room;
    });
  };

  // Skia's dilation grows in whole device pixels. Blend the outermost pixel
  // to animate a fractional outline, respecting both density and digit scale.
  const toScreen = density * overallScale * k * look.scale;
  const outline = density * overallScale * look.scale * look.outline;
  const whole = Math.floor(outline);
  const drawEdge = (pixels: number, alpha: number) => {
    if (alpha <= 0 || pixels <= 0) return;
    const edge = Skia.Paint();
    edge.setAlphaf(opacity * alpha);
    edge.setColorFilter(Skia.ColorFilter.MakeBlend(Skia.Color('black'), BlendMode.SrcIn));
    const radius = (pixels + 0.001) / toScreen;
    edge.setImageFilter(Skia.ImageFilter.MakeDilate(radius, radius, null));
    canvas.saveLayer(edge, inkRect);
    paintDigits();
    canvas.restore();
  };
  drawEdge(whole + 1, outline - whole);
  drawEdge(whole, 1);
  canvas.saveLayer(ink, inkRect);
  paintDigits();
  canvas.restore();
  canvas.restore();
}

/** Two canvases keep the digits' stacking independent of the ring's. */
export default function RunTimeCanvas({
  drawing: d,
  front,
  width,
  height,
  glyphPixels,
  fontSource,
}: {
  drawing: TimeDrawing;
  front: Readonly<SharedValue<boolean>>;
  width: number;
  height: number;
  glyphPixels: number;
  fontSource: DataModule;
}) {
  const fonts = useFonts({ [FAMILY]: [fontSource] });
  const cache = useSharedValue<Cache>({});
  const spriteCache = useSharedValue<Sprites>({ items: {}, order: [] });
  const density = PixelRatio.get();
  const box = { position: 'absolute', left: 0, top: 0, width, height } as const;
  const [digitsInFront, setDigitsInFront] = useState(false);
  // Fabric sorts siblings in the shadow tree. Reanimated's Android fast
  // path updates the native view's zIndex without reordering that tree.
  useAnimatedReaction(
    () => front.value,
    (next, previous) => {
      if (next !== previous) scheduleOnRN(setDigitsInFront, next);
    },
  );
  const ring = useDerivedValue(() => createPicture((canvas) => {
    const ghost = d.ghost.value;
    if (ghost) {
      const t = RECEDE(d.ghostT.value);
      drawArc(canvas, ghost.frame, ghost.lift, ghost.fraction, d.ring, 0, 1 - t, 1 - 0.3 * t);
    }
    if (d.shown.value) {
      const a = GLIDE(d.appear.value);
      drawArc(canvas, d.frame.value, d.lift.value, d.fraction.value, d.ring, d.glow.value, a, 1);
    }
  }, { width, height }));
  const digits = useDerivedValue(() => createPicture((canvas) => {
    if (!fonts) return;
    const ghost = d.ghost.value;
    if (ghost) {
      const t = RECEDE(d.ghostT.value);
      drawDigits(canvas, {
        frame: ghost.frame, lift: ghost.lift, text: ghost.text, flip: null, closing: 1, look: ghost.look,
        opacity: 1 - t, dy: 0, scale: 1 - 0.3 * t,
      }, height / 2, density, fonts, cache.value, spriteCache.value, glyphPixels);
    }
    if (d.shown.value) {
      const a = GLIDE(d.appear.value);
      drawDigits(canvas, {
        frame: d.frame.value, lift: d.lift.value, text: d.text.value, flip: d.flip.value, closing: d.closing.value,
        look: d.look.value, opacity: a, dy: 14 * (1 - a), scale: 0.94 + 0.06 * a,
      }, height / 2, density, fonts, cache.value, spriteCache.value, glyphPixels);
    }
  }, { width, height }));

  return (
    <>
      <Canvas style={{ ...box, zIndex: 2 }} pointerEvents="none">
        <Picture picture={ring} />
      </Canvas>
      <View style={{ ...box, zIndex: digitsInFront ? 6 : 3 }} pointerEvents="none">
        <Canvas style={box} pointerEvents="none">
          <Picture picture={digits} />
        </Canvas>
      </View>
    </>
  );
}
