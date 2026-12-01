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
export function classifyGesture(lm: NormalizedLandmark[], aspect = 4 / 3): Gesture {
  const P = (i: number) => ({ x: lm[i].x * aspect, y: lm[i].y, z: lm[i].z * aspect });
  const dist = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) =>
    Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

  const wrist = P(0);
  const palm = dist(wrist, P(9)) || 1e-6;

  // Pinch: thumb tip touching index tip, with the index finger not folded into the palm
  // (that second check stops a tight fist from counting as a pinch).
  if (dist(P(4), P(8)) < palm * 0.28 && dist(P(8), P(5)) > palm * 0.45) return 'pinch';

  const ext = FINGERS.map(([tip, pip, mcp]) => {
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
