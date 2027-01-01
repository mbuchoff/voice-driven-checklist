import { render } from '@testing-library/react-native';
import { AlphaType as mockAlphaType, ColorType as mockColorType } from '@shopify/react-native-skia';
import type { SkCanvas, Skia, SkTypefaceFontProvider } from '@shopify/react-native-skia';
import CanvasKitInit from 'canvaskit-wasm';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TextDecoder } from 'node:util';
import { PixelRatio, Platform } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';

import { countdownFlipMs, countdownFlipPlan, runningOut, ZERO_FLIP_MS } from './runningOut';
import { screenFrame } from './runLayout';
import { computeScene } from './runScene';
import { TIME_RECEDE_MS, type DigitFlip, type GhostState, type TimeDrawing, type TimeFrame, type TimeLook } from './timeDrawing';

let mockSkia: typeof Skia;
let mockFonts: SkTypefaceFontProvider;
let mockPictures: { drawRect: number; saveLayer: number }[];
let mockInk: { centers: number[]; peakAlpha: number; left: number; right: number }[] | null = null;

jest.mock('@shopify/react-native-skia', () => ({
  ...jest.requireActual('@shopify/react-native-skia/lib/commonjs/skia/types'),
  Skia: new Proxy({}, { get: (_, name: keyof typeof Skia) => mockSkia[name] }),
  useFonts: () => mockFonts,
  Canvas: () => null,
  Picture: () => null,
  createPicture: (draw: (canvas: SkCanvas) => void, size: { width: number; height: number }) => {
    const recorder = mockSkia.PictureRecorder();
    const canvas = recorder.beginRecording(mockSkia.XYWHRect(0, 0, size.width, size.height));
    const drawRect = jest.spyOn(canvas, 'drawRect');
    const saveLayer = jest.spyOn(canvas, 'saveLayer');
    draw(canvas);
    mockPictures.push({ drawRect: drawRect.mock.calls.length, saveLayer: saveLayer.mock.calls.length });
    const picture = recorder.finishRecordingAsPicture();
    if (mockInk) {
      const { width, height } = size;
      const surface = mockSkia.Surface.MakeOffscreen(width, height)!;
      const canvas = surface.getCanvas();
      canvas.drawPicture(picture);
      const pixels = canvas.readPixels(0, 0, { width, height, colorType: mockColorType.RGBA_8888, alphaType: mockAlphaType.Premul })!;
      const centers: number[] = [];
      let top = height;
      let bottom = -1;
      let peakAlpha = 0;
      let left = width;
      let right = -1;
      for (let x = 0; x < width; x++) {
        let hasInk = false;
        for (let y = 0; y < height; y++) {
          const alpha = pixels[(y * width + x) * 4 + 3];
          peakAlpha = Math.max(peakAlpha, alpha);
          if (alpha < 64) continue;
          left = Math.min(left, x);
          right = Math.max(right, x);
          hasInk = true;
          top = Math.min(top, y);
          bottom = Math.max(bottom, y);
        }
        if (!hasInk && bottom >= 0) {
          centers.push((top + bottom) / 2);
          top = height;
          bottom = -1;
        }
      }
      mockInk.push({ centers, peakAlpha, left, right });
      surface.dispose();
    }
    picture.dispose();
    recorder.dispose();
    return null;
  },
}));

const value = <T,>(v: T) => ({ value: v }) as SharedValue<T>;

describe('Android countdown digits', () => {
  const originalPlatform = Platform.OS;
  let RunTimeCanvas: typeof import('./RunTimeCanvas').default;

  beforeAll(async () => {
    Platform.OS = 'android';
    jest.spyOn(PixelRatio, 'get').mockReturnValue(2.875);
    const { JsiSkApi } = jest.requireActual('@shopify/react-native-skia/lib/commonjs/skia/web/JsiSkia');
    const decoder = Object.getOwnPropertyDescriptor(globalThis, 'TextDecoder')!;
    // Expo's Jest polyfill does not handle CanvasKit's UTF-16 decoder.
    Object.defineProperty(globalThis, 'TextDecoder', { configurable: true, value: TextDecoder });
    try {
      mockSkia = JsiSkApi(await CanvasKitInit());
    } finally {
      Object.defineProperty(globalThis, 'TextDecoder', decoder);
    }
    mockFonts = mockSkia.TypefaceFontProvider.Make();
    const fontData = mockSkia.Data.fromBytes(readFileSync(join(__dirname, '../../../../assets/fonts/RobotoFlexTime.ttf')));
    const typeface = mockSkia.Typeface.MakeFreeTypeFaceFromData(fontData)!;
    mockFonts.registerFont(typeface, 'RobotoFlexTime');
    // CanvasKit cannot run a native runtime image filter. Accept that filter at
    // recording time so its saveLayer call still reaches the assertion below.
    jest.spyOn(mockSkia, 'RuntimeShaderBuilder').mockReturnValue({
      __typename__: 'RuntimeShaderBuilder',
      setUniform: jest.fn(),
      dispose: jest.fn(),
      [Symbol.dispose]: jest.fn(),
    });
    jest.spyOn(mockSkia.ImageFilter, 'MakeRuntimeShaderWithChildren').mockImplementation(
      () => mockSkia.ImageFilter.MakeDilate(1, 1, null),
    );
    const worklets = jest.requireMock<typeof import('react-native-worklets')>('react-native-worklets');
    jest.spyOn(worklets, 'scheduleOnRuntime').mockImplementation((_, worklet, ...args) => worklet(...args));
    jest.spyOn(worklets, 'scheduleOnRN').mockImplementation((callback, ...args) => callback(...args));
    RunTimeCanvas = jest.requireActual<typeof import('./RunTimeCanvas')>('./RunTimeCanvas').default;
  });

  afterAll(() => {
    Platform.OS = originalPlatform;
    jest.restoreAllMocks();
    mockFonts?.dispose();
  });

  function renderDigits(text: string, flip: DigitFlip | null, remaining: number, {
    opacity = 1,
    recedeAt,
    screen = { width: 860, height: 490 },
    place = { x: 430, y: 245, fontSize: 112, scale: 1 },
    timerArea = { left: 0, top: 0, ...screen },
    total = 10_000,
  }: {
    opacity?: number; recedeAt?: number; screen?: { width: number; height: number }; place?: TimeFrame;
    timerArea?: { left: number; top: number; width: number; height: number }; total?: number;
  } = {}) {
    const shown = value(false);
    const look = { ...runningOut(remaining, total), opacity, color: '#e64639' };
    const drawing: TimeDrawing = {
      shown,
      frame: value(place),
      lift: value(0),
      text: value(text),
      flip: value(flip),
      closing: value(1),
      fraction: value(0),
      look: value<TimeLook>(look),
      ring: '#204139',
      glow: value(0),
      glowColor: value('#e64639'),
      steadyGlow: value(false),
      appear: value(1),
      ghost: value<GhostState | null>(null),
      ghostFlip: value(recedeAt === undefined ? null : flip),
      ghostT: value((recedeAt ?? 0) / TIME_RECEDE_MS),
    };
    const frame = () => (
      <RunTimeCanvas drawing={drawing} front={value(false)} centerX={place.x} {...screen} timerArea={timerArea} glyphPixels={7.125} fontSource={0} />
    );
    mockPictures = [];
    const result = render(frame());
    mockPictures = [];
    if (recedeAt === undefined) shown.value = true;
    else drawing.ghost = value<GhostState | null>({ text, fraction: 0, frame: place, look, lift: 0 });
    result.rerender(frame());
  }

  it.each([
    { from: '9', to: '8', elapsed: 120, remaining: 7900, draws: 1 },
    { from: '0:10', to: '9', elapsed: 26, remaining: 8974, draws: 4 },
  ])('draws $from → $to directly while the digits turn', ({ from, to, elapsed, remaining, draws }) => {
    renderDigits(to, { slots: countdownFlipPlan(from, to, countdownFlipMs(Number(to))), elapsed }, remaining);

    expect(mockPictures).toHaveLength(2);
    expect(mockPictures[1]).toEqual({ drawRect: draws, saveLayer: 0 });
  });

  it.each([
    { state: 'before 0:10 flips', text: '0:10', flip: null, remaining: 10_000 },
    { state: 'as 0:10 flips to 9', text: '9', flip: { slots: countdownFlipPlan('0:10', '9', countdownFlipMs(9)), elapsed: 26 }, remaining: 8974 },
  ])('aligns the colon vertically with the digits $state', ({ text, flip, remaining }) => {
    mockInk = [];
    try {
      renderDigits(text, flip, remaining);
      const glyphCenters = mockInk.find(({ centers }) => centers.length === 4)?.centers;
      expect(glyphCenters).toBeDefined();
      const [zero, colon, one] = glyphCenters!;
      expect(Math.abs(colon - (zero + one) / 2)).toBeLessThan(4);
    } finally {
      mockInk = null;
    }
  });

  it('draws a paused digit’s solid centre at 35% opacity', () => {
    mockInk = [];
    try {
      renderDigits('8', null, 8_000, { opacity: 0.35 });
      const alpha = mockInk.at(-1)!.peakAlpha;
      expect(alpha).toBeGreaterThanOrEqual(88);
      expect(alpha).toBeLessThanOrEqual(90);
    } finally {
      mockInk = null;
    }
  });

  it.each(['a timed step', 'a step without a timer'])('renders the turn from 1 to 0 while expiry brings in %s', (destination) => {
    const slots = countdownFlipPlan('1', '0', ZERO_FLIP_MS);
    const alphas = [12, 25, 38].map((elapsed) => {
      mockInk = [];
      try {
        renderDigits('0', { slots, elapsed }, 0, { recedeAt: destination === 'a timed step' ? undefined : elapsed });
        return mockInk.at(-1)!.peakAlpha;
      } finally {
        mockInk = null;
      }
    });
    expect(alphas[0]).toBeGreaterThan(100);
    expect(alphas[1]).toBe(0);
    expect(alphas[2]).toBeGreaterThan(100);
  });

  it.each(['left', 'right'] as const)('keeps the growing two-second countdown clear of the controls and the %s cutout', (side) => {
    const screen = { width: 740, height: 360 };
    const { unit, buttons } = screenFrame(screen.width, screen.height, true, { [side]: 40 });
    const { time } = computeScene({ unit, steps: [{ text: 'Go', timerSeconds: 2, targetReps: null }], stepIndex: 0, widths: {}, repsEmHeight: null });
    const place = { x: unit.left + time!.cx, y: time!.cy, fontSize: time!.fontSize, scale: time!.scale };
    for (const opacity of [1, 0.35]) {
      mockInk = [];
      try {
        renderDigits('2', null, 1_700, { screen, place, timerArea: unit, opacity, total: 2_000 });
        const ink = mockInk.at(-1)!;
        expect(ink.left).toBeGreaterThanOrEqual(unit.left);
        expect(ink.right).toBeLessThan(Math.min(buttons.left, unit.left + unit.width));
        expect(ink.right - ink.left).toBeGreaterThan(170);
      } finally {
        mockInk = null;
      }
    }
  });
});
