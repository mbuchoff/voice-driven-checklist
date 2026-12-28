import { render } from '@testing-library/react-native';
import type { SkCanvas, Skia, SkTypefaceFontProvider } from '@shopify/react-native-skia';
import CanvasKitInit from 'canvaskit-wasm';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TextDecoder } from 'node:util';
import { PixelRatio, Platform } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';

import { countdownFlipMs, countdownFlipPlan, runningOut } from './runningOut';
import type { DigitFlip, GhostState, TimeDrawing, TimeLook } from './timeDrawing';

let mockSkia: typeof Skia;
let mockFonts: SkTypefaceFontProvider;
let mockPictures: { drawRect: number; saveLayer: number }[];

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
    recorder.finishRecordingAsPicture().dispose();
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

  it.each([
    { from: '9', to: '8', elapsed: 120, remaining: 7900, draws: 1 },
    { from: '0:10', to: '9', elapsed: 26, remaining: 8974, draws: 4 },
  ])('draws $from → $to directly while the digits turn', ({ from, to, elapsed, remaining, draws }) => {
    const shown = value(false);
    const drawing: TimeDrawing = {
      shown,
      frame: value({ x: 430, y: 245, fontSize: 112, scale: 1 }),
      lift: value(0),
      text: value(to),
      flip: value<DigitFlip | null>({ slots: countdownFlipPlan(from, to, countdownFlipMs(Number(to))), elapsed }),
      closing: value(1),
      fraction: value(0),
      look: value<TimeLook>({ ...runningOut(remaining), opacity: 1, color: '#e64639' }),
      ring: '#204139',
      glow: value(0),
      glowColor: value('#e64639'),
      steadyGlow: value(false),
      appear: value(1),
      ghost: value<GhostState | null>(null),
      ghostT: value(0),
    };
    const frame = () => (
      <RunTimeCanvas drawing={drawing} front={value(false)} centerX={430} width={860} height={490} glyphPixels={7.125} fontSource={0} />
    );
    mockPictures = [];
    const result = render(frame());
    mockPictures = [];
    shown.value = true;
    result.rerender(frame());

    expect(mockPictures).toHaveLength(2);
    expect(mockPictures[1]).toEqual({ drawRect: draws, saveLayer: 0 });
  });
});
