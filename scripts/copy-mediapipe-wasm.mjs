// Copies MediaPipe's WebAssembly runtime into public/ so the game can load it
// from its own origin (works offline in dev and when hosted on itch.io etc.).
import { cpSync, existsSync, mkdirSync } from 'node:fs';

const src = 'node_modules/@mediapipe/tasks-vision/wasm';
const dest = 'public/mediapipe/wasm';

if (existsSync(src)) {
  mkdirSync(dest, { recursive: true });
  cpSync(src, dest, { recursive: true });
  console.log(`Copied MediaPipe wasm -> ${dest}`);
} else {
  console.warn('MediaPipe not installed yet; skipping wasm copy.');
}
