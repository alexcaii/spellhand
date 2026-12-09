import type { NormalizedLandmark } from '@mediapipe/tasks-vision';

/**
 * Gestures the game understands.
 *  open  ✋  all fingers out      -> aim (no spell)
 *  point ☝️  only index out       -> Fire Bolt
 *  peace ✌️  index + middle out   -> Lightning
 *  fist  ✊  no fingers out       -> charge Arcane Orb (open hand to release)
 *  pinch 🤏  thumb touches index  -> pen down: draw a rune in the air
 *  three     index+middle+ring    -> switch element (fire → ice → water → wind)
 */
export type Gesture = 'none' | 'open' | 'fist' | 'point' | 'peace' | 'pinch' | 'three';

// MediaPipe hand landmark indices: [tip, pip, mcp] for each finger
const FINGERS: [number, number, number][] = [
  [8, 6, 5], // index
  [12, 10, 9], // middle
  [16, 14, 13], // ring
  [20, 18, 17], // pinky
];

/**
 * Rule-based classifier. Uses distances (not raw x/y), so it works whether
 * your hand is upright, tilted or facing the camera at an angle.
 * A finger counts as "extended" when its tip is clearly farther from the
 * wrist than its middle knuckle is.
 */
/**
 * Pinch: thumb-to-index gap ÷ palm length. Starting needs a real touch; once you're pinching
 * (drawing a rune), a slightly opened pinch still counts, so fast strokes don't break.
 */
export const PINCH = { start: 0.28, keep: 0.42 };

/** Thumb-tip to index-tip gap ÷ palm length (same measure the pinch uses). */
export function pinchGap(lm: NormalizedLandmark[], aspect = 4 / 3) {
  const d = (a: number, b: number) => Math.hypot((lm[a].x - lm[b].x) * aspect, lm[a].y - lm[b].y, (lm[a].z - lm[b].z) * aspect);
  return d(4, 8) / (d(0, 9) || 1e-6);
}

export function classifyGesture(lm: NormalizedLandmark[], aspect = 4 / 3, world?: { x: number; y: number; z: number }[], wasPinch = false): Gesture {
  const P = (i: number) => ({ x: lm[i].x * aspect, y: lm[i].y, z: lm[i].z * aspect });
  const dist = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) =>
    Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

  const wrist = P(0);
  const palm = dist(wrist, P(9)) || 1e-6;

  // Pinch: thumb tip touching index tip, with the index finger not folded into the palm
  // (that second check stops a tight fist from counting as a pinch).
  if (dist(P(4), P(8)) < palm * (wasPinch ? PINCH.keep : PINCH.start) && dist(P(8), P(5)) > palm * (wasPinch ? 0.35 : 0.45)) return 'pinch';

  // A finger is out when it's straight. With the 3D joints (metres), measure how much it bends:
  // the angle between its first bone and its last, which doesn't care how the hand is turned
  // and tells neighbouring fingers apart much better than flat 2D distances.
  const ext = FINGERS.map(([tip, pip, mcp], f) => {
    if (world) {
      const W = (i: number) => world[i];
      const v1 = { x: W(pip).x - W(mcp).x, y: W(pip).y - W(mcp).y, z: W(pip).z - W(mcp).z };
      const v2 = { x: W(tip).x - W(pip).x, y: W(tip).y - W(pip).y, z: W(tip).z - W(pip).z };
      const l1 = Math.hypot(v1.x, v1.y, v1.z) || 1e-6, l2 = Math.hypot(v2.x, v2.y, v2.z) || 1e-6;
      const cos = (v1.x * v2.x + v1.y * v2.y + v1.z * v2.z) / (l1 * l2);
      // Straight-ish (bent less than ~55°, a little more slack for the pinky) and pointing away from the wrist
      const w0 = W(0);
      const away = Math.hypot(W(tip).x - w0.x, W(tip).y - w0.y, W(tip).z - w0.z) > Math.hypot(W(pip).x - w0.x, W(pip).y - w0.y, W(pip).z - w0.z);
      return cos > (f === 3 ? 0.5 : 0.57) && away;
    }
    const t = P(tip);
    return dist(t, wrist) > dist(P(pip), wrist) * 1.1 && dist(t, P(mcp)) > palm * 0.35;
  });
  const [index, middle, ring, pinky] = ext;
  const count = ext.filter(Boolean).length;

  if (count === 0) return 'fist';
  if (index && !middle && !ring && !pinky) return 'point';
  if (index && middle && !ring && !pinky) return 'peace';
  // Three fingers (pinky clearly folded, not just a lazy open palm) = switch element
  if (index && middle && ring && !pinky && dist(P(20), wrist) < dist(P(18), wrist)) return 'three';
  if (count >= 4 || (index && middle && ring)) return 'open';
  return 'none';
}

/**
 * Only switch gesture after it has been seen for `need` frames in a row.
 * Stops single-frame flickers from firing the wrong spell.
 */
export class GestureStabilizer {
  current: Gesture = 'none';
  private candidate: Gesture = 'none';
  private count = 0;
  constructor(private readonly need = 3) {}

  push(g: Gesture): Gesture {
    if (g === this.candidate) this.count++;
    else {
      this.candidate = g;
      this.count = 1;
    }
    if (this.count >= this.need) this.current = this.candidate;
    return this.current;
  }

  reset() {
    this.current = this.candidate = 'none';
    this.count = 0;
  }
}
