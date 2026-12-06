// Copies Skia's CanvasKit (WebAssembly) into public/, where the web build
// serves it; the run screen's time is drawn with Skia. Runs after install.
import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
try {
  const source = require.resolve('canvaskit-wasm/bin/full/canvaskit.wasm');
  mkdirSync('public', { recursive: true });
  copyFileSync(source, 'public/canvaskit.wasm');
} catch (error) {
  console.warn(`CanvasKit not copied for the web build: ${error.message}`);
}
