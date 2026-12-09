import { Platform } from 'react-native';

export function canBlur(os: string, version: string | number): boolean {
  return os === 'web' || (os === 'android' && Number(version) >= 31);
}

export const RUN_BLUR_SUPPORTED = canBlur(Platform.OS, Platform.Version);
