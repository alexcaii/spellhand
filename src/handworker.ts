import { generateHand, type HandTier } from './handgen';

// Builds hand meshes off the main thread (see handgen.ts).
const ctx = self as unknown as { onmessage: (e: MessageEvent<HandTier>) => void; postMessage(d: unknown, transfer: Transferable[]): void };
ctx.onmessage = (e) => {
  const d = generateHand(e.data);
  ctx.postMessage(d, [d.position.buffer, d.normal.buffer, d.index.buffer, d.skinIndex.buffer, d.skinWeight.buffer, d.mask.buffer, d.joint.buffer]);
};
