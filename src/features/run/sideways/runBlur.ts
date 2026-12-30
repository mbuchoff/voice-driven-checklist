import { Platform, type ViewStyle } from 'react-native';

export function canBlur(os: string, version: string | number): boolean {
  return os === 'web' || (os === 'android' && Number(version) >= 31);
}

export const RUN_BLUR_SUPPORTED = canBlur(Platform.OS, Platform.Version);

export function runFilter(web: boolean, blur: number, brightness?: number): ViewStyle['filter'] {
  'worklet';
  if (blur <= 0 && (brightness === undefined || brightness === 1)) return web ? 'none' : [];
  if (web) {
    const blurCss = blur > 0 ? `blur(${blur}px)` : '';
    const brightnessCss = brightness === undefined ? '' : `brightness(${brightness})`;
    return blurCss && brightnessCss ? `${blurCss} ${brightnessCss}` : blurCss || brightnessCss;
  }
  if (blur <= 0) return [{ brightness: brightness! }];
  return brightness === undefined ? [{ blur }] : [{ blur }, { brightness }];
}
