import {
  AlphaType,
  BlendMode,
  Canvas,
  ColorType,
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
  type SkImageFilter,
  type SkParagraph,
  type SkRect,
  type SkRuntimeEffect,
  type SkShader,
  type SkTypefaceFontProvider,
} from '@shopify/react-native-skia';
import { useEffect, useMemo, useState } from 'react';
import { PixelRatio, Platform, View } from 'react-native';
import { useAnimatedReaction, useDerivedValue, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { createWorkletRuntime, scheduleOnRN, scheduleOnRuntime, type WorkletRuntime } from 'react-native-worklets';

import { clamp01 } from './motionMath';
import { cubicBezier, GLIDE } from './bezier';
import { countdownFlipMs, countdownText, largestTimeScaleForWeight, MAX_TIME_SCALE, RUNNING_OUT_EASE_MS, RUNNING_OUT_SECONDS, runningOut, TIME_WEIGHT, TIME_WIDTH, ZERO_FLIP_MS } from './runningOut';
import type { DigitFlip, TimeDrawing, TimeFrame, TimeLook } from './timeDrawing';
import type { Rect } from './runLayout';
import { TIME_BASELINE, TIME_COLON_RISE, TIME_FONT_SIZE, TIME_GLYPH_SIZE, TIME_LETTER_SPACING, TIME_LINE_HEIGHT, TIME_ORIGIN_Y } from './timeMetrics';

const FAMILY = 'RobotoFlexTime';
/** The arc: stroke, opacity of the whole ring, and of its track. */
const ARC_STROKE = 5;
const ARC_START = 135;
const ARC_SWEEP = 270;
const RING_OPACITY = 0.9;
const TRACK_OPACITY = 0.22;
const COUNTDOWN_GLOW_SIGMA = 3;
/** Maximum radius, including the stroke and the glow's 6 dp sigma. */
const RING_RADIUS = TIME_LINE_HEIGHT * TIME_FONT_SIZE + ARC_STROKE / 2 + 4 * 6;
/** CSS perspective(400px) on each flipping digit. */
const PERSPECTIVE = 400;
const FLIP_OUT = cubicBezier(0.5, 0, 0.75, 0);
const GLYPH_SIZE = TIME_GLYPH_SIZE;
/** The room kept around a digit's line box in its image (its ink stays inside the box). */
const SPRITE_PAD = 0.06 * GLYPH_SIZE;
/** How many digit images are kept (each about a megabyte). */
const SPRITES_KEPT = 24;
const IS_ANDROID = Platform.OS === 'android';
const WEIGHT_STEP = 10;
/** Cap retained bitmap sizes on large screens. Android holds only the alpha channel. */
const MAX_SPRITE_PIXELS = 1024 / GLYPH_SIZE;
const ROOM = cubicBezier(0.45, 0, 0.25, 1);
/** The old time recedes from its first frame (cubic-bezier(.2,.6,.35,1)). */
const RECEDE = cubicBezier(0.2, 0.6, 0.35, 1);

/** A Gaussian profile around the steady countdown arc, with a falloff at each cap. */
const ARC_HALO = `
  layout(color) uniform half4 ink;
  uniform float radius;
  uniform float halfStroke;
  uniform float sigma;
  uniform float2 start;
  uniform float2 end;

  float gaussianCdf(float value) {
    float x = abs(value) * 0.70710678;
    float t = 1 / (1 + 0.3275911 * x);
    float tail = (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t
      - 0.284496736) * t + 0.254829592) * t) * exp(-x * x);
    return value < 0 ? 0.5 * tail : 1 - 0.5 * tail;
  }

  half4 main(float2 p) {
    float d = abs(length(p) - radius);
    float radial = gaussianCdf((halfStroke - d) / sigma) - gaussianCdf((-halfStroke - d) / sigma);
    // Include the stroke geometry's antialiased edge when applying cap fade.
    float fadeDistance = halfStroke + 5 * sigma;
    float2 ds = p - start;
    float2 de = p - end;
    // Extend the line by the area of each round cap at the stroke's width.
    float cap = halfStroke * 0.78539816;
    float startFade = dot(ds, ds) < fadeDistance * fadeDistance
      ? gaussianCdf((dot(ds, float2(-start.y, start.x)) / radius + cap) / sigma) : 1;
    float endFade = dot(de, de) < fadeDistance * fadeDistance
      ? gaussianCdf((dot(de, float2(end.y, -end.x)) / radius + cap) / sigma) : 1;
    half a = ink.a * radial * max(0, startFade + endFade - 1);
    return half4(ink.rgb * a, a);
  }
`;

/** Dilate the glyph by one or two screen pixels and composite its ink in one pass. */
const DIGIT_INK = `
  uniform shader mask;
  layout(color) uniform half4 ink;
  uniform float pixel;
  uniform float outline;

  half4 main(float2 p) {
    half fill = mask.eval(p).a;
    if (fill == 1) return ink;

    half inner = fill;
    for (int y = -1; y <= 1; ++y) {
      for (int x = -1; x <= 1; ++x) {
        inner = max(inner, mask.eval(p + float2(x, y) * pixel).a);
      }
    }
    half edge = inner * min(outline, 1);
    if (outline > 1) {
      half outer = inner;
      for (int i = -2; i <= 2; ++i) {
        outer = max(outer, mask.eval(p + float2(i, -2) * pixel).a);
        outer = max(outer, mask.eval(p + float2(i,  2) * pixel).a);
      }
      for (int j = -1; j <= 1; ++j) {
        outer = max(outer, mask.eval(p + float2(-2, j) * pixel).a);
        outer = max(outer, mask.eval(p + float2( 2, j) * pixel).a);
      }
      edge += (1 - edge) * outer * (outline - 1);
    }
    return half4(ink.rgb * fill, fill + (1 - fill) * edge);
  }
`;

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

/** A digit's image and visible bounds, in glyph units relative to its origin. */
type Sprite = { image: SkImage; src: SkRect; box: SkRect; ink: SkRect };
type Sprites = { items: Record<string, Sprite>; order: string[] };
type PreparedSprites = Record<string, Sprite>;
type DrawnGlyph = {
  char: string;
  left: number;
  advance: number;
  alpha: number;
  image: Sprite | null;
  transform: ReturnType<typeof toMatrix3> | null;
  bounds: SkRect | null;
};
let spriteRuntime: WorkletRuntime | undefined;

function spriteWeight(weight: number) {
  'worklet';
  return Math.round(weight / WEIGHT_STEP) * WEIGHT_STEP;
}

function digitBaseline(char: string, size: number) {
  'worklet';
  return (TIME_BASELINE - (char === ':' ? TIME_COLON_RISE : 0)) * size;
}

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
function makeSprite(cache: Cache, fonts: SkTypefaceFontProvider, char: string, weight: number, pixels: number, alphaOnly: boolean) {
  'worklet';
  const g = glyph(cache, fonts, char, GLYPH_SIZE, TIME_WIDTH, weight);
  const w = Math.ceil((g.advance + 2 * SPRITE_PAD) * pixels);
  const h = Math.ceil((TIME_LINE_HEIGHT * GLYPH_SIZE + 2 * SPRITE_PAD) * pixels);
  const surface = Skia.Surface.Make(w, h);
  if (!surface) return null;
  const c = surface.getCanvas();
  c.scale(pixels, pixels);
  g.paragraph.paint(c, SPRITE_PAD, SPRITE_PAD + digitBaseline(char, GLYPH_SIZE) - g.baseline);
  let image = surface.makeImageSnapshot();
  surface.dispose();
  const box = Skia.XYWHRect(-SPRITE_PAD, -SPRITE_PAD, w / pixels, h / pixels);
  let ink = box;
  if (alphaOnly) {
    const info = { width: w, height: h, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Premul };
    const rgba = image.readPixels(0, 0, info);
    image.dispose();
    if (!(rgba instanceof Uint8Array)) return null;
    const alpha = new Uint8Array(w * h);
    let left = w;
    let top = h;
    let right = 0;
    let bottom = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const a = rgba[4 * i + 3];
        alpha[i] = a;
        if (!a) continue;
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x + 1);
        bottom = Math.max(bottom, y + 1);
      }
    }
    if (left >= right || top >= bottom) return null;
    // Allow a source pixel around the ink for bilinear sampling.
    ink = Skia.XYWHRect(
      box.x + (left - 1) / pixels,
      box.y + (top - 1) / pixels,
      (right - left + 2) / pixels,
      (bottom - top + 2) / pixels,
    );
    const data = Skia.Data.fromBytes(alpha);
    const mask = Skia.Image.MakeImage({ ...info, colorType: ColorType.Alpha_8 }, data, w);
    data.dispose();
    if (!mask) return null;
    image = mask;
  }
  return { image, src: Skia.XYWHRect(0, 0, w, h), box, ink };
}

function restingSprite(sprites: Sprites, cache: Cache, fonts: SkTypefaceFontProvider, char: string, pixels: number) {
  'worklet';
  const key = `${char}|${pixels}`;
  const hit = sprites.items[key];
  if (hit) return hit;
  const made = makeSprite(cache, fonts, char, TIME_WEIGHT, pixels, false);
  if (!made) return null;
  sprites.items[key] = made;
  sprites.order.push(key);
  while (sprites.order.length > SPRITES_KEPT) delete sprites.items[sprites.order.shift()!];
  return made;
}

/** Prepare only the weights and characters visible during each second and its flip. */
function prepareSprites(fonts: SkTypefaceFontProvider, maxPixels: number): PreparedSprites {
  'worklet';
  const layouts: Cache = {};
  const sprites: PreparedSprites = {};
  const expiryWeight = runningOut(0).weight;
  const add = (text: string, firstWeight: number, lastWeight: number) => {
    for (let weight = firstWeight; weight >= lastWeight; weight -= WEIGHT_STEP) {
      // A weight step is rounded. Size for the largest scale that can use it.
      const scale = largestTimeScaleForWeight(weight, WEIGHT_STEP);
      const pixels = Math.min(MAX_SPRITE_PIXELS, Math.ceil(maxPixels * scale / MAX_TIME_SCALE * 8) / 8);
      for (const char of text) {
        const key = `${char}|${weight}`;
        if (sprites[key]) continue;
        const image = makeSprite(layouts, fonts, char, weight, pixels, true);
        if (image) sprites[key] = image;
      }
    }
  };
  add('0123456789:', TIME_WEIGHT, TIME_WEIGHT);
  for (let second = RUNNING_OUT_SECONDS; second > 0; second--) {
    const start = second * 1000;
    const first = spriteWeight(runningOut(start).weight);
    const last = spriteWeight(runningOut(start - 1000).weight);
    const flipEnd = spriteWeight(runningOut(start - countdownFlipMs(second)).weight);
    add(countdownText(second), first, last);
    add(countdownText(second + 1), first, flipEnd);
  }
  // The brief turn to zero can draw both digits as the next step starts easing toward rest.
  const zeroTurnEndWeight = spriteWeight(expiryWeight + (TIME_WEIGHT - expiryWeight) * GLIDE(ZERO_FLIP_MS / RUNNING_OUT_EASE_MS));
  add('01', zeroTurnEndWeight, expiryWeight);
  return sprites;
}

/** The ring follows the timer independently of the digits' growth and position. */
type ArcHalo = { effect: SkRuntimeEffect; color: string; warmOnly?: boolean };

function drawArc(canvas: SkCanvas, frame: TimeFrame, lift: number, fraction: number, color: string, glow: SkImageFilter | null, halo: ArcHalo | null, visible: number, scale: number) {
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
  canvas.drawArc(oval, ARC_START, ARC_SWEEP, false, paint);
  const sweep = ARC_SWEEP * Math.max(0.0001, clamp01(fraction));
  if (halo) {
    const start = (ARC_START * Math.PI) / 180;
    const end = ((ARC_START + sweep) * Math.PI) / 180;
    const rgb = Skia.Color(halo.color);
    const haloPaint = Skia.Paint();
    haloPaint.setAntiAlias(true);
    haloPaint.setStyle(PaintStyle.Stroke);
    haloPaint.setStrokeCap(StrokeCap.Round);
    haloPaint.setStrokeWidth(ARC_STROKE + 8 * COUNTDOWN_GLOW_SIGMA);
    haloPaint.setShader(halo.effect.makeShader([
      rgb[0], rgb[1], rgb[2], halo.warmOnly ? 0 : RING_OPACITY * visible,
      radius, ARC_STROKE / 2, COUNTDOWN_GLOW_SIGMA,
      radius * Math.cos(start), radius * Math.sin(start),
      radius * Math.cos(end), radius * Math.sin(end),
    ]));
    canvas.drawArc(oval, ARC_START, sweep, false, haloPaint);
  }
  paint.setAlphaf(RING_OPACITY * visible);
  if (glow) paint.setImageFilter(glow);
  canvas.drawArc(oval, ARC_START, sweep, false, paint);
  canvas.restore();
}

function digitMask(sprite: Sprite, left: number, top: number, transform: DrawnGlyph['transform'] = null) {
  'worklet';
  const matrix = Skia.Matrix();
  if (transform) matrix.concat(transform);
  matrix.translate(left + sprite.box.x, top + sprite.box.y);
  matrix.scale(sprite.box.width / sprite.src.width, sprite.box.height / sprite.src.height);
  return sprite.image.makeShaderOptions(
    TileMode.Decal, TileMode.Decal, FilterMode.Linear, transform ? MipmapMode.Linear : MipmapMode.None, matrix,
  );
}

function paintDigitInk(canvas: SkCanvas, bounds: SkRect, mask: SkShader, effect: SkRuntimeEffect, color: string, pixel: number, outline: number) {
  'worklet';
  const paint = Skia.Paint();
  paint.setShader(effect.makeShaderWithChildren([...Skia.Color(color), pixel, outline], [mask]));
  canvas.drawRect(bounds, paint);
}

/** The projected ink and enough room to sample its outline. */
function glyphInkBounds(glyph: Pick<DrawnGlyph, 'left' | 'transform'>, box: SkRect, top: number): SkRect | null {
  'worklet';
  const x = glyph.left + box.x;
  const y = top + box.y;
  const m = glyph.transform;
  if (!m) return Skia.XYWHRect(x, y, box.width, box.height);
  let left = Infinity;
  let right = -Infinity;
  let upper = Infinity;
  let lower = -Infinity;
  for (const cornerX of [x, x + box.width]) {
    for (const cornerY of [y, y + box.height]) {
      const w = m[6] * cornerX + m[7] * cornerY + m[8];
      if (w <= 0) return null;
      const px = (m[0] * cornerX + m[1] * cornerY + m[2]) / w;
      const py = (m[3] * cornerX + m[4] * cornerY + m[5]) / w;
      left = Math.min(left, px);
      right = Math.max(right, px);
      upper = Math.min(upper, py);
      lower = Math.max(lower, py);
    }
  }
  return Skia.XYWHRect(left, upper, right - left, lower - upper);
}

function paintFlippingDigitInk(canvas: SkCanvas, glyphs: DrawnGlyph[], effect: SkRuntimeEffect, top: number, color: string, pixel: number, outline: number) {
  'worklet';
  // A runtime image filter rasterizes at glyph resolution before Skia scales it
  // up. Project the masks in the shader so the outline samples screen pixels.
  const margin = (Math.ceil(outline) + 1) * pixel;
  const draws: { bounds: SkRect; mask: SkShader }[] = [];
  for (const glyph of glyphs) {
    const { image, left, transform, alpha, bounds } = glyph;
    if (!image || !bounds) return false;
    let mask = digitMask(image, left, top, transform);
    if (alpha < 0.999) {
      mask = Skia.Shader.MakeBlend(BlendMode.DstIn, mask, Skia.Shader.MakeColor(Float32Array.of(0, 0, 0, alpha)));
    }
    draws.push({ bounds: Skia.XYWHRect(bounds.x - margin, bounds.y - margin, bounds.width + 2 * margin, bounds.height + 2 * margin), mask });
  }

  // Outline overlapping masks together. Disjoint groups can skip sampling
  // every glyph at every pixel, especially while the prefix is turning away.
  draws.sort((a, b) => a.bounds.x - b.bounds.x);
  let { bounds, mask } = draws[0];
  for (let i = 1; i < draws.length; i++) {
    const next = draws[i];
    if (next.bounds.x >= bounds.x + bounds.width) {
      paintDigitInk(canvas, bounds, mask, effect, color, pixel, outline);
      ({ bounds, mask } = next);
      continue;
    }
    const y = Math.min(bounds.y, next.bounds.y);
    const right = Math.max(bounds.x + bounds.width, next.bounds.x + next.bounds.width);
    const bottom = Math.max(bounds.y + bounds.height, next.bounds.y + next.bounds.height);
    bounds = Skia.XYWHRect(bounds.x, y, right - bounds.x, bottom - y);
    mask = Skia.Shader.MakeBlend(BlendMode.SrcOver, mask, next.mask);
  }
  paintDigitInk(canvas, bounds, mask, effect, color, pixel, outline);
  return true;
}

/** Android's growing digits use the alpha images prepared at run entry. */
function drawDigits(canvas: SkCanvas, layer: Layer, viewport: { screenY: number; density: number; timerArea: Rect }, fonts: SkTypefaceFontProvider, cache: Cache, sprites: Sprites, prepared: PreparedSprites, pixels: number, digitInk: SkRuntimeEffect | null) {
  'worklet';
  const { screenY, density, timerArea } = viewport;
  const { frame, look } = layer;
  if (frame.fontSize <= 0 || layer.opacity <= 0) return;
  const size = frame.fontSize;
  const weight = spriteWeight(look.weight);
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
  const prefixReserve = liveFlip?.prefixReserve ?? (slots.length === 1 ? 1 : 0);
  const prefixRoom = prefixReserve > 0 ? prefixReserve * (advanceOf('0') + advanceOf(':') + advanceOf('1')) : 0;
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

  const slotStart = -total / 2 + prefixRoom + closingRoom - steer;
  // The departed prefix still reserves room for centring. At rest, that empty
  // space does not need to be part of every outline and ink pass.
  const singleDigit = slots.length === 1 && !slots[0].changed;
  const wantedScale = overallScale * k * look.scale;
  if (wantedScale <= 0) return;
  const wantedOutline = density * overallScale * look.scale * look.outline;
  const origin = y + (screenY - y) * center * center * (3 - 2 * center);
  const dy = -figureMiddle * figureCentering + layer.dy / k;
  let inkLeft = Infinity;
  let inkRight = -Infinity;
  let inkTop = Infinity;
  let inkBottom = -Infinity;
  const includeInk = (x: number, y: number, width: number, height: number) => {
    inkLeft = Math.min(inkLeft, x);
    inkRight = Math.max(inkRight, x + width);
    inkTop = Math.min(inkTop, y + dy);
    inkBottom = Math.max(inkBottom, y + dy + height);
  };
  function place() {
    // First steer the whole ink box away from the controls and cutout. Reduce
    // growth only if the visible ink physically cannot fit at its chosen size.
    const pad = (Math.ceil(wantedOutline) + 1) / density;
    const minX = timerArea.left + pad;
    const minY = timerArea.top + pad;
    const maxX = Math.max(minX + 1, timerArea.left + timerArea.width - pad);
    const maxY = Math.max(minY + 1, timerArea.top + timerArea.height - pad);
    const scale = Math.min(wantedScale, (maxX - minX) / (inkRight - inkLeft), (maxY - minY) / (inkBottom - inkTop));
    const x = Math.max(minX - inkLeft * scale, Math.min(frame.x, maxX - inkRight * scale));
    const y = Math.max(minY - inkTop * scale, Math.min(origin, maxY - inkBottom * scale));
    canvas.save();
    canvas.translate(x, y);
    canvas.scale(scale, scale);
    canvas.translate(0, dy);
    return { toScreen: density * scale, outline: wantedOutline * scale / wantedScale };
  }
  // Disjoint, opaque glyphs can be drawn directly. This also uses the same
  // GPU program on the resting timer before its first countdown digit.
  if (!liveFlip && digitInk && opacity === 1 && wantedOutline <= 2) {
    const glyphs: { sprite: Sprite; x: number }[] = [];
    const preparedMargin = Math.ceil(wantedOutline) / (density * wantedScale);
    let x = slotStart;
    let previousRight = -Infinity;
    for (let i = 0; i < slots.length; i++) {
      const sprite = prepared[`${slots[i].to}|${weight}`];
      if (!sprite || x + sprite.ink.x - preparedMargin < previousRight) break;
      glyphs.push({ sprite, x });
      previousRight = x + sprite.ink.x + sprite.ink.width + preparedMargin;
      x += rooms[i].room;
    }
    if (glyphs.length === slots.length) {
      for (const { sprite, x } of glyphs) includeInk(x + sprite.ink.x, top + sprite.ink.y, sprite.ink.width, sprite.ink.height);
      const { toScreen, outline } = place();
      const margin = Math.ceil(outline) / toScreen;
      for (const { sprite, x } of glyphs) {
        const bounds = Skia.XYWHRect(x + sprite.ink.x - margin, top + sprite.ink.y - margin,
          sprite.ink.width + 2 * margin, sprite.ink.height + 2 * margin);
        paintDigitInk(canvas, bounds, digitMask(sprite, x, top), digitInk, look.color, 1 / toScreen, outline);
      }
      canvas.restore();
      return;
    }
  }
  // Flipping glyphs can overlap, so outline their combined alpha mask.
  const inkWidth = singleDigit ? rooms[0].room + gSize * 0.4 : total + gSize;
  const layerLeft = singleDigit ? slotStart - gSize * 0.2 : -inkWidth / 2 - steer;
  const inkRect = Skia.XYWHRect(layerLeft, top - gSize * 0.4, inkWidth, gLine + gSize * 0.8);
  const glyphs: DrawnGlyph[] = [];
  let x = slotStart;
  slots.forEach((slot, i) => {
    const room = rooms[i];
    const add = (char: string, advance: number, angle: number, alpha: number) => {
      if (!char || alpha <= 0.001 || Math.abs(angle) >= 89.9) return;
      const image = IS_ANDROID ? prepared[`${char}|${weight}`] ?? null
        : weight === TIME_WEIGHT ? restingSprite(sprites, cache, fonts, char, pixels) : null;
      const left = x + (room.room - advance) / 2;
      const ox = left + (advance - spacing) / 2;
      const transform = angle === 0 ? null : toMatrix3(processTransform3d([
        { translateX: ox },
        { translateY: originY },
        { perspective: PERSPECTIVE / k },
        { rotateX: (angle * Math.PI) / 180 },
        { translateX: -ox },
        { translateY: -originY },
      ]));
      const box = image?.ink ?? Skia.XYWHRect(-SPRITE_PAD, 0, advance + 2 * SPRITE_PAD, gLine);
      const bounds = glyphInkBounds({ left, transform }, box, top);
      const extent = bounds ?? inkRect;
      includeInk(extent.x, extent.y, extent.width, extent.height);
      glyphs.push({ char, left, advance, alpha, image, transform, bounds });
    };
    if (!slot.changed) {
      add(slot.to, room.to, 0, 1);
    } else {
      const out = clamp01((flipT - slot.outDelay) / Math.max(1, slot.outMs));
      const eOut = FLIP_OUT(out);
      add(slot.from, room.from, 90 * eOut, 1 - 0.6 * eOut);
      const into = clamp01((flipT - slot.inDelay) / Math.max(1, slot.inMs));
      const eIn = GLIDE(into);
      add(slot.to, room.to, -90 * (1 - eIn), 0.4 + 0.6 * eIn);
    }
    x += room.room;
  });
  if (glyphs.length === 0) return;
  const { toScreen, outline } = place();
  if (digitInk && opacity === 1 && outline <= 2
    && paintFlippingDigitInk(canvas, glyphs, digitInk, top, look.color, 1 / toScreen, outline)) {
    canvas.restore();
    return;
  }

  const paintDigits = () => {
    for (const { char, left, advance, alpha, image, transform } of glyphs) {
      canvas.save();
      if (transform) canvas.concat(transform);
      let fade = null;
      if (alpha < 0.999) {
        fade = Skia.Paint();
        fade.setAlphaf(alpha);
      }
      if (image) {
        const at = Skia.XYWHRect(left + image.box.x, top + image.box.y, image.box.width, image.box.height);
        canvas.drawImageRectOptions(image.image, image.src, at, FilterMode.Linear, MipmapMode.Linear, fade);
      } else {
        const g = glyph(cache, fonts, char, gSize, TIME_WIDTH, weight);
        if (fade) canvas.saveLayer(fade, Skia.XYWHRect(left - gSize * 0.2, top - gSize * 0.4, advance + gSize * 0.4, gLine + gSize * 0.8));
        g.paragraph.paint(canvas, left, top + digitBaseline(char, gSize) - g.baseline);
        if (fade) canvas.restore();
      }
      canvas.restore();
    }
  };

  const ink = Skia.Paint();
  if (opacity < 1) {
    const group = Skia.Paint();
    group.setAlphaf(opacity);
    canvas.saveLayer(group, inkRect);
  }
  ink.setColorFilter(Skia.ColorFilter.MakeBlend(Skia.Color(look.color), BlendMode.SrcIn));
  // Skia's dilation grows in whole device pixels. Blend the outermost pixel
  // to animate a fractional outline, respecting both density and digit scale.
  const whole = Math.floor(outline);
  const drawEdge = (pixels: number, alpha: number) => {
    if (alpha <= 0 || pixels <= 0) return;
    const edge = Skia.Paint();
    edge.setAlphaf(alpha);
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
  if (opacity < 1) canvas.restore();
  canvas.restore();
}

/** Two canvases keep the digits' stacking independent of the ring's. */
export default function RunTimeCanvas({
  drawing: d,
  front,
  width,
  height,
  timerArea,
  centerX,
  glyphPixels,
  fontSource,
}: {
  drawing: TimeDrawing;
  front: Readonly<SharedValue<boolean>>;
  width: number;
  height: number;
  timerArea: Rect;
  centerX: number;
  glyphPixels: number;
  fontSource: DataModule;
}) {
  const fonts = useFonts({ [FAMILY]: [fontSource] });
  const digitInk = useMemo(() => IS_ANDROID ? Skia.RuntimeEffect.Make(DIGIT_INK) : null, []);
  const ringHalo = useMemo(() => IS_ANDROID ? Skia.RuntimeEffect.Make(ARC_HALO) : null, []);
  const ringCache = useSharedValue({ haloDrawn: false });
  const cache = useSharedValue<Cache>({});
  const spriteCache = useSharedValue<Sprites>({ items: {}, order: [] });
  const prepared = useSharedValue<PreparedSprites>({});
  useEffect(() => {
    if (!IS_ANDROID || !fonts || glyphPixels <= 0) return;
    let active = true;
    const install = (sprites: PreparedSprites) => {
      if (active) prepared.value = sprites;
    };
    spriteRuntime ??= createWorkletRuntime({ name: 'countdown-sprites' });
    scheduleOnRuntime(spriteRuntime, () => {
      'worklet';
      scheduleOnRN(install, prepareSprites(fonts, glyphPixels));
    });
    return () => { active = false; };
  }, [fonts, glyphPixels, prepared]);
  const density = PixelRatio.get();
  const box = { position: 'absolute', left: 0, top: 0, width, height } as const;
  // Android composites each transparent Skia canvas through its own buffer queue.
  const ringLeft = IS_ANDROID ? Math.max(0, Math.floor((centerX - RING_RADIUS) * density) / density) : 0;
  const ringRight = IS_ANDROID ? Math.min(width, Math.ceil((centerX + RING_RADIUS) * density) / density) : width;
  const ringWidth = ringRight - ringLeft;
  const [digitsInFront, setDigitsInFront] = useState(false);
  // Commit through Fabric so Android reorders the digit view and the words.
  useAnimatedReaction(
    () => front.value,
    (next, previous) => {
      if (next !== previous) scheduleOnRN(setDigitsInFront, next);
    },
  );
  const ringGlow = useDerivedValue(() => {
    if (ringHalo && d.steadyGlow.value) return null;
    const sigma = d.glow.value / 2;
    return sigma > 0.025 ? Skia.ImageFilter.MakeDropShadow(0, 0, sigma, sigma, Skia.Color(d.glowColor.value), null) : null;
  });
  const ring = useDerivedValue(() => createPicture((canvas) => {
    canvas.translate(-ringLeft, 0);
    const ghost = d.ghost.value;
    if (ghost) {
      const t = RECEDE(d.ghostT.value);
      drawArc(canvas, ghost.frame, ghost.lift, ghost.fraction, d.ring, null, null, 1 - t, 1 - 0.3 * t);
    }
    if (d.shown.value) {
      const a = d.arrivalOpacity.value;
      const steady = d.steadyGlow.value;
      // The first visible ring can initialize the GPU program transparently.
      const halo = ringHalo && (steady || !ringCache.value.haloDrawn)
        ? { effect: ringHalo, color: d.glowColor.value, warmOnly: !steady } : null;
      if (halo && a > 0) ringCache.value.haloDrawn = true;
      drawArc(canvas, d.frame.value, d.lift.value, d.fraction.value, d.ring, ringGlow.value, halo, a, 1);
    }
  }, { width: ringWidth, height }));
  const digits = useDerivedValue(() => createPicture((canvas) => {
    if (!fonts) return;
    const viewport = { screenY: height / 2, density, timerArea };
    const ghost = d.ghost.value;
    if (ghost) {
      const t = RECEDE(d.ghostT.value);
      drawDigits(canvas, {
        frame: ghost.frame, lift: ghost.lift, text: ghost.text, flip: d.ghostFlip.value, closing: ghost.closing ?? 1, look: ghost.look,
        opacity: 1 - t, dy: 0, scale: 1 - 0.3 * t,
      }, viewport, fonts, cache.value, spriteCache.value, prepared.value, glyphPixels, digitInk);
    }
    if (d.shown.value) {
      const a = GLIDE(d.appear.value);
      drawDigits(canvas, {
        frame: d.frame.value, lift: d.lift.value, text: d.text.value, flip: d.flip.value, closing: d.closing.value,
        look: d.look.value, opacity: d.arrivalOpacity.value, dy: 14 * (1 - a), scale: 0.94 + 0.06 * a,
      }, viewport, fonts, cache.value, spriteCache.value, prepared.value, glyphPixels, digitInk);
    }
  }, { width, height }));

  return (
    <>
      <Canvas style={{ ...box, left: ringLeft, width: ringWidth, zIndex: 2 }} pointerEvents="none">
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
