import { WithSkiaWeb } from '@shopify/react-native-skia/lib/module/web';

import type { RunTimeProps } from './RunTime';

// The web build gives a bundled font as its URL; Skia takes a URL as { uri }.
const fontUrl = require('../../../../assets/fonts/RobotoFlexTime.ttf') as unknown;
const fontSource = (typeof fontUrl === 'string' ? { uri: fontUrl } : fontUrl) as number;

/**
 * On the web, Skia needs CanvasKit (public/canvaskit.wasm) loaded before any
 * Skia module runs, so the canvas is imported only once it has loaded.
 */
export function RunTime(props: RunTimeProps) {
  return (
    <WithSkiaWeb
      opts={{ locateFile: (file: string) => `/${file}` }}
      getComponent={() => import('./RunTimeCanvas')}
      componentProps={{ ...props, fontSource }}
      fallback={null}
    />
  );
}
