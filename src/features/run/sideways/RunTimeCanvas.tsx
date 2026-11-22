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
  TileMode,
  toMatrix3,
  useFonts,
  type DataModule,
  type SkCanvas,
  type SkImage,
  type SkParagraph,
  type SkRect,
  type SkTypefaceFontProvider,
} from '@shopify/react-native-skia';
import { useDerivedValue, useSharedValue } from 'react-native-reanimated';

import { clamp01 } from './motionMath';
import { cubicBezier, GLIDE } from './bezier';
import { TIME_WEIGHT, TIME_WIDTH } from './runningOut';
import type { FlipState, RippleState, TimeDrawing, TimeFrame, TimeLook } from './timeDrawing';
import { TIME_BASELINE, TIME_GLYPH_SIZE, TIME_LETTER_SPACING, TIME_LINE_HEIGHT, TIME_ORIGIN_Y } from './timeMetrics';

const FAMILY = 'RobotoFlexTime';
/** The arc: stroke, opacity of the whole ring, and of its track. */
const ARC_STROKE = 5;
const RING_OPACITY = 0.9;
const TRACK_OPACITY = 0.22;
/** CSS perspective(400px) on each flipping digit. */
const PERSPECTIVE = 400;
const FLIP_OUT = cubicBezier(0.5, 0, 0.75, 0);
/**
 * The digits are laid out at this size and scaled to the time's, so a time
 * that grows or shrinks (a step change) reuses its layouts instead of
 * shaping every digit again each frame.
 */
const GLYPH_SIZE = TIME_GLYPH_SIZE;
/** The room kept around a digit's line box in its image (its ink stays inside the box). */
const SPRITE_PAD = 0.06 * GLYPH_SIZE;
/** How many digit images are kept (each about a megabyte). */
const SPRITES_KEPT = 24;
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

/**
 * The arc behind the time, open at the bottom, `radius` from its centre and
 * filled to the step's time left. (The ring's 90% opacity is folded into its
 * track and fill.) Drawn as arcs, which the GPU draws itself; a path would be
 * rasterized on the CPU.
 */
function drawArc(canvas: SkCanvas, look: TimeLook, fraction: number, radius: number) {
  'worklet';
  const oval = Skia.XYWHRect(-radius, -radius, radius * 2, radius * 2);
  const track = Skia.Paint();
  track.setStyle(PaintStyle.Stroke);
  track.setStrokeWidth(ARC_STROKE);
  track.setStrokeCap(StrokeCap.Round);
  track.setColor(Skia.Color(look.trackColor));
  track.setAlphaf(TRACK_OPACITY * RING_OPACITY);
  canvas.drawArc(oval, 135, 270, false, track);
  const fill = Skia.Paint();
  fill.setStyle(PaintStyle.Stroke);
  fill.setStrokeWidth(ARC_STROKE);
  fill.setStrokeCap(StrokeCap.Round);
  fill.setColor(Skia.Color(look.arcColor));
  fill.setAlphaf(RING_OPACITY * clamp01(look.arcOpacity));
  if (look.glow > 0.05) {
    fill.setImageFilter(Skia.ImageFilter.MakeDropShadow(0, 0, look.glow / 2, look.glow / 2, Skia.Color(look.glowColor), null));
  }
  const filled = Number.isFinite(fraction) ? Math.max(0.0001, Math.min(1, fraction)) : 1;
  canvas.drawArc(oval, 135, 270 * filled, false, fill);
}

/**
 * The digits, each in its own room, flipping where they change (drawn in
 * glyph units, scaled to the time's `size`), in one layer for their colour,
 * blur and opacity.
 */
function drawDigits(canvas: SkCanvas, layer: Layer, size: number, fonts: SkTypefaceFontProvider, cache: Cache, sprites: Sprites, pixels: number) {
  'worklet';
  const { look } = layer;
  const variationWidth = Math.round(look.width * 2) / 2;
  const variationWeight = Math.round(look.weight);
  const k = size / GLYPH_SIZE;
  const gSize = GLYPH_SIZE;
  const gLine = TIME_LINE_HEIGHT * gSize;
  const slots = layer.flip
    ? layer.flip.slots
    : [...layer.text].map((char) => ({ from: char, to: char, changed: false, outDelay: 0, outMs: 0, inDelay: 0, inMs: 0, widthWindow: null }));
  const spacing = TIME_LETTER_SPACING * gSize;
  const advanceOf = (char: string) => (char ? glyph(cache, fonts, char, gSize, variationWidth, variationWeight).advance + spacing : 0);
  const rooms = slots.map((slot) => {
    const from = advanceOf(slot.from);
    const to = advanceOf(slot.to);
    let room = to;
    if (slot.changed && slot.widthWindow) {
      const t = clamp01((layer.flipT - slot.widthWindow.delay) / Math.max(1, slot.widthWindow.ms));
      room = from + (to - from) * ROOM(t);
    }
    return { from, to, room };
  });
  const closingRoom = layer.closingWidth * gSize * (1 - ROOM(clamp01(layer.closing)));
  const total = rooms.reduce((sum, r) => sum + r.room, 0) + closingRoom;
  const top = -gLine / 2;
  const originY = top + TIME_ORIGIN_Y * gLine;

  canvas.save();
  canvas.scale(k, k);
  canvas.translate(0, originY);
  const grow = look.swell * look.pop;
  canvas.scale(grow, grow);
  canvas.translate(0, -originY);
  const ink = Skia.Paint();
  ink.setAlphaf(clamp01(look.opacity));
  ink.setColorFilter(Skia.ColorFilter.MakeBlend(Skia.Color(look.color), BlendMode.SrcIn));
  // (Blur and perspective are in px at the time's size: divided by k here.)
  if (look.blur > 0.01) ink.setImageFilter(Skia.ImageFilter.MakeBlur(look.blur / k, look.blur / k, TileMode.Decal, null));
  const inkWidth = total + gSize;
  canvas.saveLayer(ink, Skia.XYWHRect(-inkWidth / 2, top - gSize * 0.4, inkWidth, gLine + gSize * 0.8));
  // The digits' images hold only the time's resting width and weight. While
  // those change (the last ten seconds, and easing back from them), a new
  // pair comes every few frames, too often to draw images for: the digits
  // are drawn as text then.
  const resting = variationWidth === Math.round(TIME_WIDTH * 2) / 2 && variationWeight === TIME_WEIGHT;
  let x = -total / 2 + closingRoom;
  slots.forEach((slot, i) => {
    const room = rooms[i];
    const draw = (char: string, advance: number, angle: number, alpha: number) => {
      if (!char || alpha <= 0.001 || Math.abs(angle) >= 89.9) return;
      const image = resting ? sprite(sprites, cache, fonts, char, variationWidth, variationWeight, pixels) : null;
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
        const g = glyph(cache, fonts, char, gSize, variationWidth, variationWeight);
        if (fade) canvas.saveLayer(fade, Skia.XYWHRect(left - gSize * 0.2, top - gSize * 0.4, advance + gSize * 0.4, gLine + gSize * 0.8));
        g.paragraph.paint(canvas, left, top + TIME_BASELINE * gSize - g.baseline);
        if (fade) canvas.restore();
      }
      canvas.restore();
    };
    if (!slot.changed) {
      draw(slot.to, room.to, 0, 1);
    } else {
      const out = clamp01((layer.flipT - slot.outDelay) / Math.max(1, slot.outMs));
      const eOut = FLIP_OUT(out);
      draw(slot.from, room.from, 90 * eOut, 1 - 0.6 * eOut);
      const into = clamp01((layer.flipT - slot.inDelay) / Math.max(1, slot.inMs));
      const eIn = GLIDE(into);
      draw(slot.to, room.to, -90 * (1 - eIn), 0.4 + 0.6 * eIn);
    }
    x += room.room;
  });
  canvas.restore();
  canvas.restore();
}

/** Ripples spreading from the box's centre (800 ms each). */
function drawRipples(canvas: SkCanvas, layer: Layer) {
  'worklet';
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
}

function drawLayer(canvas: SkCanvas, layer: Layer, fonts: SkTypefaceFontProvider, cache: Cache, sprites: Sprites, pixels: number) {
  'worklet';
  const { frame } = layer;
  const size = frame.fontSize;
  if (!(size > 0)) return;
  const radius = TIME_LINE_HEIGHT * size;
  canvas.save();
  canvas.translate(frame.x, frame.y + layer.lift);
  canvas.scale(frame.scale, frame.scale);
  canvas.translate(0, layer.dy);
  canvas.scale(layer.scale, layer.scale);
  // Offscreen layers cost a lot on the phone's GPU, so each is only as big
  // as what it holds, and the box's own layer is used only while it fades.
  const reach = Math.max(radius, size * 1.8) + 40;
  const fading = layer.opacity < 0.999 || layer.blur > 0.01;
  if (fading) {
    const box = Skia.Paint();
    box.setAlphaf(clamp01(layer.opacity));
    if (layer.blur > 0.01) box.setImageFilter(Skia.ImageFilter.MakeBlur(layer.blur, layer.blur, TileMode.Decal, null));
    canvas.saveLayer(box, Skia.XYWHRect(-reach, -reach, reach * 2, reach * 2));
  }
  drawArc(canvas, layer.look, layer.fraction, radius);
  drawDigits(canvas, layer, size, fonts, cache, sprites, pixels);
  drawRipples(canvas, layer);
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
  glyphPixels,
  fontSource,
}: {
  drawing: TimeDrawing;
  width: number;
  height: number;
  /** Pixels per glyph unit the digits' images are drawn at. */
  glyphPixels: number;
  fontSource: DataModule;
}) {
  const fonts = useFonts({ [FAMILY]: [fontSource] });
  const cache = useSharedValue<Cache>({});
  const spriteCache = useSharedValue<Sprites>({ items: {}, order: [] });
  const picture = useDerivedValue(() => {
    const d = drawing;
    return createPicture((canvas) => {
      if (!fonts) return;
      const store = cache.value;
      const sprites = spriteCache.value;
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
        }, fonts, store, sprites, glyphPixels);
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
          rippleColor: d.rippleColor,
        }, fonts, store, sprites, glyphPixels);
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

