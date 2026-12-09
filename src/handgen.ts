/**
 * Builds the first-person hand meshes: a smooth, chunky cartoon hand (signed distance field →
 * surface nets) with a big thumb, round fingertips and, for some hands, nails or claws, skinned to a
 * 17-bone skeleton that follows the 21 MediaPipe hand landmarks.
 *
 * No three.js in here: it runs in a Web Worker (handworker.ts) so the game never stutters
 * while a hand is being built.
 *
 * Rest pose: right hand, fingers up (+y), back of the hand toward +z, thumb toward -x. Metres.
 */

export type HandTier = 'human' | 'goblin' | 'wizard' | 'demon';
export type V3 = [number, number, number];

const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => mul(a, 1 / (len(a) || 1));
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * Proportions per hand. The style is a soft cartoon hand: chunky rounded fingers, a broad palm,
 * a big thumb, no fine detail. `nails` adds rounded nails, `claw` the length of claws.
 */
export const HAND_SHAPE: Record<HandTier, { finger: number; width: number; palm: number; claw: number; nails: boolean; warts: number; spikes: boolean }> = {
  human: { finger: 1, width: 1, palm: 1, claw: 0, nails: false, warts: 0, spikes: false },
  goblin: { finger: 1.14, width: 0.86, palm: 0.95, claw: 0.016, nails: true, warts: 9, spikes: false },
  wizard: { finger: 1.08, width: 0.93, palm: 0.98, claw: 0, nails: false, warts: 0, spikes: false },
  demon: { finger: 1.08, width: 1.08, palm: 1.04, claw: 0.024, nails: true, warts: 0, spikes: true },
};

/** The 21 landmarks of the rest pose (MediaPipe order). */
export function restLandmarks(tier: HandTier): V3[] {
  const s = HAND_SHAPE[tier];
  const L: V3[] = [];
  L[0] = [0, 0, 0];
  const p = s.palm;
  // Thumb: low on the palm, splayed out wide (like a mitten's thumb)
  L[1] = [-0.03 * p, 0.018 * p, -0.006];
  L[2] = add(L[1], mul(norm([-0.72, 0.66, -0.1]), 0.032 * p));
  L[3] = add(L[2], mul(norm([-0.6, 0.8, -0.06]), 0.029 * (0.5 + 0.5 * s.finger)));
  L[4] = add(L[3], mul(norm([-0.42, 0.9, -0.03]), 0.027 * (0.5 + 0.5 * s.finger)));
  const mcp: V3[] = [[-0.029 * p, 0.084 * p, 0], [-0.0065 * p, 0.09 * p, 0], [0.0155 * p, 0.087 * p, 0], [0.035 * p, 0.077 * p, 0]];
  const seg = [[0.036, 0.023, 0.02], [0.04, 0.026, 0.021], [0.037, 0.024, 0.02], [0.029, 0.019, 0.018]];
  const fan = [-0.14, -0.035, 0.07, 0.2];
  for (let f = 0; f < 4; f++) {
    const d = norm([Math.sin(fan[f]), Math.cos(fan[f]), 0]);
    let at = mcp[f];
    L[5 + f * 4] = at;
    for (let k = 0; k < 3; k++) {
      at = add(at, mul(d, seg[f][k] * s.finger));
      L[5 + f * 4 + k + 1] = at;
    }
  }
  return L;
}

/** Bones: [from landmark, to landmark]; bone 0 is the forearm (wrist → elbow), bone 1 the palm. */
export const BONES: { from: number; to: number; name: string }[] = [
  { from: 0, to: -1, name: 'forearm' },
  { from: 0, to: 9, name: 'palm' },
  { from: 1, to: 2, name: 'thumb1' }, { from: 2, to: 3, name: 'thumb2' }, { from: 3, to: 4, name: 'thumb3' },
  { from: 5, to: 6, name: 'index1' }, { from: 6, to: 7, name: 'index2' }, { from: 7, to: 8, name: 'index3' },
  { from: 9, to: 10, name: 'middle1' }, { from: 10, to: 11, name: 'middle2' }, { from: 11, to: 12, name: 'middle3' },
  { from: 13, to: 14, name: 'ring1' }, { from: 14, to: 15, name: 'ring2' }, { from: 15, to: 16, name: 'ring3' },
  { from: 17, to: 18, name: 'pinky1' }, { from: 18, to: 19, name: 'pinky2' }, { from: 19, to: 20, name: 'pinky3' },
];
export const ELBOW: V3 = [0, -0.26, 0];
/** Each bone's parent in the chain (-1 = none) and children. */
const PARENT = [-1, 0, 1, 2, 3, 1, 5, 6, 1, 8, 9, 1, 11, 12, 1, 14, 15];
const CHILDREN = PARENT.map((_, i) => PARENT.map((p, j) => (p === i ? j : -1)).filter((j) => j >= 0));

// ---------------------------------------------------------------- signed distance primitives
interface Prim {
  /** Bounding box (expanded by the blend radius) for quick rejection. */
  lo: V3;
  hi: V3;
  d(p: V3): number;
  k: number;
  /** Subtract instead of add. */
  cut?: boolean;
}

/** Tapered capsule from a (radius ra) to b (radius rb). Inigo Quilez's round cone. */
function roundCone(a: V3, b: V3, ra: number, rb: number, k: number): Prim {
  const ba = sub(b, a);
  const l2 = dot(ba, ba);
  const rr = ra - rb;
  const a2 = l2 - rr * rr;
  const il2 = 1 / l2;
  const r = Math.max(ra, rb) + k;
  return {
    k,
    lo: [Math.min(a[0], b[0]) - r, Math.min(a[1], b[1]) - r, Math.min(a[2], b[2]) - r],
    hi: [Math.max(a[0], b[0]) + r, Math.max(a[1], b[1]) + r, Math.max(a[2], b[2]) + r],
    d(p) {
      const pa = sub(p, a);
      const y = dot(pa, ba);
      const z = y - l2;
      const xv = sub(mul(pa, l2), mul(ba, y));
      const x2 = dot(xv, xv);
      const y2 = y * y * l2;
      const z2 = z * z * l2;
      const kk = Math.sign(rr) * rr * rr * x2;
      if (Math.sign(z) * a2 * z2 > kk) return Math.sqrt(x2 + z2) * il2 - rb;
      if (Math.sign(y) * a2 * y2 < kk) return Math.sqrt(x2 + y2) * il2 - ra;
      return (Math.sqrt(x2 * a2 * il2) + y * rr) * il2 - ra;
    },
  };
}
function sphere(c: V3, r: number, k: number, cut = false): Prim {
  const e = r + k;
  return { k, cut, lo: [c[0] - e, c[1] - e, c[2] - e], hi: [c[0] + e, c[1] + e, c[2] + e], d: (p) => len(sub(p, c)) - r };
}
/** Ellipsoid in a local frame (x = side, y = along, z = up). Approximate distance. */
function ellipsoid(c: V3, ax: V3, ay: V3, az: V3, r: V3, k: number): Prim {
  const e = Math.max(r[0], r[1], r[2]) + k;
  return {
    k,
    lo: [c[0] - e, c[1] - e, c[2] - e],
    hi: [c[0] + e, c[1] + e, c[2] + e],
    d(p) {
      const q = sub(p, c);
      const l: V3 = [dot(q, ax) / r[0], dot(q, ay) / r[1], dot(q, az) / r[2]];
      const k0 = len(l);
      const l1: V3 = [l[0] / r[0], l[1] / r[1], l[2] / r[2]];
      const k1 = len(l1);
      return k1 > 0 ? (k0 * (k0 - 1)) / k1 : -Math.min(r[0], r[1], r[2]);
    },
  };
}
function roundBox(c: V3, h: V3, round: number, k: number): Prim {
  const e = Math.max(h[0], h[1], h[2]) + round + k;
  return {
    k,
    lo: [c[0] - h[0] - round - k, c[1] - h[1] - round - k, c[2] - h[2] - round - k],
    hi: [c[0] + h[0] + round + k, c[1] + h[1] + round + k, c[2] + h[2] + round + k],
    d(p) {
      const q: V3 = [Math.abs(p[0] - c[0]) - h[0], Math.abs(p[1] - c[1]) - h[1], Math.abs(p[2] - c[2]) - h[2]];
      void e;
      return len([Math.max(q[0], 0), Math.max(q[1], 0), Math.max(q[2], 0)]) + Math.min(Math.max(q[0], q[1], q[2]), 0) - round;
    },
  };
}
const smin = (a: number, b: number, k: number) => {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
const smax = (a: number, b: number, k: number) => -smin(-a, -b, k);

/** Seeded random. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Finger {
  /** Landmark ids from base to tip. */
  ids: number[];
  radius: number[];
  /** Back-of-finger direction (where the nail is). */
  dorsal: V3;
}

/** Everything needed to sculpt one hand. */
function buildPrims(tier: HandTier) {
  const s = HAND_SHAPE[tier];
  const L = restLandmarks(tier);
  const prims: Prim[] = [];
  const nails: Prim[] = [];
  const w = s.width;
  const P = s.palm;
  // ---- palm: a soft, broad slab with rounded edges
  prims.push(roundBox([0.003 * P, 0.045 * P, 0.0], [0.03 * P * w, 0.027 * P, 0.0055 * w], 0.0095 * w, 0.014));
  for (const [i, x] of [[5, -0.014], [9, -0.003], [13, 0.009], [17, 0.019]] as [number, number][]) {
    prims.push(roundCone([x * P, 0.016, 0.0], sub(L[i], [0, 0.004, 0]), 0.0108 * w, 0.011 * w, 0.012));
  }
  // The big round pad at the base of the thumb
  const Z: V3 = [0, 0, 1];
  prims.push(ellipsoid([-0.022 * P, 0.03 * P, -0.004], norm([0.8, 0.6, 0]), norm([-0.6, 0.8, 0]), Z, [0.019 * w, 0.025 * P, 0.0135 * w], 0.014));
  // Wrist and forearm: an oval column that widens gently toward the elbow
  // Three side-by-side capsules give an oval cross-section about as thick as the palm
  for (const sx of [-1, 0, 1]) prims.push(roundCone([sx * 0.015, -0.17, 0], [sx * 0.012 * P, 0.012, 0], 0.022 * w, 0.0155 * w, 0.02));

  // ---- fingers: chunky tapered sausages with round tips
  const fingers: Finger[] = [];
  fingers.push({ ids: [1, 2, 3, 4], radius: [0.0158, 0.0146, 0.0133, 0.0118].map((r) => r * w), dorsal: norm([-0.55, 0.05, 0.83]) });
  const widths = [1.0, 1.03, 0.98, 0.88];
  for (let f = 0; f < 4; f++) {
    const base = 5 + f * 4;
    fingers.push({ ids: [base, base + 1, base + 2, base + 3], radius: [0.0118, 0.0111, 0.0104, 0.0096].map((r) => r * w * widths[f]), dorsal: Z });
  }
  for (const fg of fingers) {
    const n = fg.ids.length;
    for (let k = 0; k < n - 1; k++) {
      const a = L[fg.ids[k]], b = L[fg.ids[k + 1]];
      const dir = norm(sub(b, a));
      const side = norm(cross(dir, fg.dorsal));
      const up = norm(cross(side, dir));
      const r0 = fg.radius[k], r1 = fg.radius[k + 1];
      const isTip = k === n - 2;
      const end = isTip ? sub(b, mul(dir, r1 * 0.85)) : b;
      prims.push(roundCone(a, end, r0, r1, 0.0022));
      if (isTip && s.nails) {
        // A rounded nail shell on the back of the tip
        const segLen = len(sub(b, a));
        const nc = add(add(b, mul(dir, -segLen * 0.3)), mul(up, r1 * 0.66));
        const nail = ellipsoid(nc, side, dir, up, [r1 * 0.74, segLen * 0.4, r1 * 0.32], 0.0016);
        prims.push(nail);
        nails.push(nail);
        if (s.claw > 0) {
          // Claw: curving forward and down from the nail, to a point
          let at = add(add(b, mul(dir, -0.003)), mul(up, r1 * 0.4));
          let rad = r1 * 0.6;
          const steps = 4;
          for (let c = 0; c < steps; c++) {
            const bend = (c + 1) / steps;
            const d = norm(add(dir, mul(up, -0.6 * bend)));
            const next = add(at, mul(d, s.claw / steps));
            const r2 = rad * (c === steps - 1 ? 0.15 : 0.74);
            const cp = roundCone(at, next, rad, r2, 0.0015);
            prims.push(cp);
            nails.push(cp);
            at = next;
            rad = r2;
          }
        }
      }
    }
  }
  // ---- extras
  const R = rng(tier.length * 977);
  const warts: V3[] = [];
  for (let i = 0; i < s.warts; i++) {
    // A few big round warts on the back of the hand and fingers
    const onFinger = R() < 0.35;
    let p: V3;
    if (onFinger) {
      const fg = fingers[1 + Math.floor(R() * 4)];
      const a = L[fg.ids[0]], b = L[fg.ids[1]];
      p = add(add(a, mul(sub(b, a), 0.3 + R() * 0.5)), [0, 0, fg.radius[0] * 0.92]);
    } else p = [(R() - 0.5) * 0.05, 0.02 + R() * 0.055, 0.0148 * w];
    warts.push(p);
    prims.push(sphere(p, 0.0026 + R() * 0.0026, 0.002));
  }
  if (s.spikes) {
    // Little horns on the knuckles and the back of the wrist
    for (const i of [5, 9, 13, 17]) prims.push(roundCone(add(L[i], [0, -0.004, 0.01]), add(L[i], [0, 0.003, 0.027]), 0.0055, 0.0008, 0.003));
    for (const x of [-0.012, 0, 0.012]) prims.push(roundCone([x, -0.03, 0.014], [x * 1.2, -0.02, 0.031], 0.005, 0.0008, 0.003));
  }
  return { prims, nails, fingers, L, warts };
}

/** The surface: smooth union of every shape. */
function makeField(prims: Prim[]) {
  return (p: V3) => {
    let d = 0.05;
    for (const pr of prims) {
      if (p[0] < pr.lo[0] || p[1] < pr.lo[1] || p[2] < pr.lo[2] || p[0] > pr.hi[0] || p[1] > pr.hi[1] || p[2] > pr.hi[2]) continue;
      const v = pr.d(p);
      d = pr.cut ? smax(d, -v, pr.k) : smin(d, v, pr.k);
    }
    return d;
  };
}

export interface HandMeshData {
  tier: HandTier;
  position: Float32Array;
  normal: Float32Array;
  index: Uint32Array;
  skinIndex: Uint16Array;
  skinWeight: Float32Array;
  /** x = nail/claw, y = joint crease strength, z = thinness (light shines through), w = wart. */
  mask: Float32Array;
  /** Signed distance along the finger from the nearest joint (for wrinkle lines). */
  joint: Float32Array;
  landmarks: V3[];
}

// ---------------------------------------------------------------- surface nets
export function generateHand(tier: HandTier, cell = 0.00125): HandMeshData {
  const { prims, nails, fingers, L, warts } = buildPrims(tier);
  const f = makeField(prims);
  // Bounds around the sculpt
  const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const p of prims) for (let a = 0; a < 3; a++) {
    lo[a] = Math.min(lo[a], p.lo[a]);
    hi[a] = Math.max(hi[a], p.hi[a]);
  }
  lo[1] = Math.max(lo[1], -0.15); // the forearm carries on below this as a plain tube (see viewhand.ts)
  const nx = Math.ceil((hi[0] - lo[0]) / cell) + 1, ny = Math.ceil((hi[1] - lo[1]) / cell) + 1, nz = Math.ceil((hi[2] - lo[2]) / cell) + 1;
  const field = new Float32Array(nx * ny * nz);
  const id = (i: number, j: number, k: number) => (k * ny + j) * nx + i;
  // Evaluate coarsely first, then only refine near the surface
  const C = 4;
  const p: V3 = [0, 0, 0];
  for (let k = 0; k < nz; k += 1) {
    for (let j = 0; j < ny; j += C) {
      for (let i = 0; i < nx; i += C) {
        p[0] = lo[0] + i * cell; p[1] = lo[1] + j * cell; p[2] = lo[2] + k * cell;
        const d = f(p);
        const far = Math.abs(d) > cell * C * 1.8;
        for (let jj = j; jj < Math.min(ny, j + C); jj++) {
          for (let ii = i; ii < Math.min(nx, i + C); ii++) {
            if (far) field[id(ii, jj, k)] = d;
            else {
              p[0] = lo[0] + ii * cell; p[1] = lo[1] + jj * cell; p[2] = lo[2] + k * cell;
              field[id(ii, jj, k)] = f(p);
            }
          }
        }
      }
    }
  }
  // One vertex per cell that the surface passes through, at the average of its edge crossings
  const vid = new Int32Array(nx * ny * nz).fill(-1);
  const pos: number[] = [];
  const EDGES: [number, number][] = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const corner = (c: number): V3 => [c & 1, (c >> 1) & 1, (c >> 2) & 1];
  const vals = new Float32Array(8);
  for (let k = 0; k < nz - 1; k++) {
    for (let j = 0; j < ny - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          const v = field[id(i + (c & 1), j + ((c >> 1) & 1), k + ((c >> 2) & 1))];
          vals[c] = v;
          if (v < 0) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;
        let sx = 0, sy = 0, sz = 0, n = 0;
        for (const [a, b] of EDGES) {
          if ((vals[a] < 0) === (vals[b] < 0)) continue;
          const t = vals[a] / (vals[a] - vals[b]);
          const ca = corner(a), cb = corner(b);
          sx += ca[0] + (cb[0] - ca[0]) * t;
          sy += ca[1] + (cb[1] - ca[1]) * t;
          sz += ca[2] + (cb[2] - ca[2]) * t;
          n++;
        }
        vid[id(i, j, k)] = pos.length / 3;
        pos.push(lo[0] + (i + sx / n) * cell, lo[1] + (j + sy / n) * cell, lo[2] + (k + sz / n) * cell);
      }
    }
  }
  // Quads across every edge the surface crosses
  const idx: number[] = [];
  for (let k = 1; k < nz - 1; k++) {
    for (let j = 1; j < ny - 1; j++) {
      for (let i = 1; i < nx - 1; i++) {
        const v0 = field[id(i, j, k)];
        const inside = v0 < 0;
        // x edge
        if (inside !== field[id(i + 1, j, k)] < 0) {
          const q = [vid[id(i, j - 1, k - 1)], vid[id(i, j, k - 1)], vid[id(i, j, k)], vid[id(i, j - 1, k)]];
          quad(q, !inside);
        }
        if (inside !== field[id(i, j + 1, k)] < 0) {
          const q = [vid[id(i - 1, j, k - 1)], vid[id(i - 1, j, k)], vid[id(i, j, k)], vid[id(i, j, k - 1)]];
          quad(q, !inside);
        }
        if (inside !== field[id(i, j, k + 1)] < 0) {
          const q = [vid[id(i - 1, j - 1, k)], vid[id(i, j - 1, k)], vid[id(i, j, k)], vid[id(i - 1, j, k)]];
          quad(q, !inside);
        }
      }
    }
  }
  function quad(q: number[], flip: boolean) {
    if (q.some((v) => v < 0)) return;
    if (flip) idx.push(q[0], q[2], q[1], q[0], q[3], q[2]);
    else idx.push(q[0], q[1], q[2], q[0], q[2], q[3]);
  }

  // Pull each vertex onto the true surface and take the normal from the field's gradient
  const count = pos.length / 3;
  const position = new Float32Array(pos);
  const normal = new Float32Array(count * 3);
  const e = cell * 0.35;
  for (let v = 0; v < count; v++) {
    let q: V3 = [position[v * 3], position[v * 3 + 1], position[v * 3 + 2]];
    let g: V3 = [0, 0, 1];
    for (let it = 0; it < 3; it++) {
      const d = f(q);
      g = norm([f([q[0] + e, q[1], q[2]]) - f([q[0] - e, q[1], q[2]]), f([q[0], q[1] + e, q[2]]) - f([q[0], q[1] - e, q[2]]), f([q[0], q[1], q[2] + e]) - f([q[0], q[1], q[2] - e])]);
      q = sub(q, mul(g, clamp(d, -cell, cell)));
    }
    position.set(q, v * 3);
    normal.set(g, v * 3);
  }
  // One pass of gentle smoothing (keeps the surface fair without losing the shape)
  for (let k = 0; k < 3; k++) smoothMesh(position, idx, 0.4);

  // ---- attributes: nails, creases, thinness, warts, skin weights
  const mask = new Float32Array(count * 4);
  const joint = new Float32Array(count);
  const skinIndex = new Uint16Array(count * 4);
  const skinWeight = new Float32Array(count * 4);
  const segs = BONES.map((b, i) => ({ i, a: L[b.from], b: b.to < 0 ? ELBOW : L[b.to] }));
  // The palm bone covers the whole palm: wrist to each knuckle
  const palmSegs: [V3, V3][] = [5, 9, 13, 17, 1].map((m) => [L[0], L[m]]);
  const segDist = (q: V3, a: V3, b: V3) => {
    const ab = sub(b, a);
    const t = clamp(dot(sub(q, a), ab) / dot(ab, ab), 0, 1);
    return { d: len(sub(q, add(a, mul(ab, t)))), t };
  };
  const jointIds = [2, 3, 6, 7, 10, 11, 14, 15, 18, 19, 5, 9, 13, 17];
  for (let v = 0; v < count; v++) {
    const q: V3 = [position[v * 3], position[v * 3 + 1], position[v * 3 + 2]];
    const n: V3 = [normal[v * 3], normal[v * 3 + 1], normal[v * 3 + 2]];
    // Nail / claw
    let nail = 0;
    for (const pr of nails) {
      const d = pr.d(q);
      if (d < 0.0009) nail = Math.max(nail, 1 - smoothstep(0.0002, 0.0009, d));
    }
    // Skin weights: closeness to each bone, softly blended
    const ws: { i: number; w: number }[] = [];
    for (const s of segs) {
      let d: number;
      if (s.i === 1) d = Math.min(...palmSegs.map(([a, b]) => segDist(q, a, b).d));
      else d = segDist(q, s.a, s.b).d;
      ws.push({ i: s.i, w: d });
    }
    ws.sort((a, b) => a.w - b.w);
    // Only blend with the nearest bone's own neighbours in the chain (parent / child), never with
    // another finger, or spreading the fingers would drag skin between them and make them look fat
    const near = ws[0].i;
    const allowed = new Set([near, PARENT[near], ...CHILDREN[near]]);
    const best = ws[0].w;
    const sigma = 0.0085;
    const top = ws.filter((x) => allowed.has(x.i)).slice(0, 4).map((x) => ({ i: x.i, w: Math.exp(-((x.w - best) ** 2) / (sigma * sigma)) }));
    while (top.length < 4) top.push({ i: near, w: 0 });
    // Fingertips and nails belong fully to their last bone
    if (nail > 0.5) for (const t of top) t.w = t.i === top[0].i ? 1 : 0;
    const sum = top.reduce((a, b) => a + b.w, 0);
    for (let k = 0; k < 4; k++) {
      skinIndex[v * 4 + k] = top[k].i;
      skinWeight[v * 4 + k] = top[k].w / sum;
    }
    // Wrist: blend palm and forearm over a long stretch so bending the wrist doesn't crease it
    if (near <= 1 && q[1] < 0.025) {
      const wf = smoothstep(0.03, -0.06, q[1]);
      skinIndex.set([0, 1, 0, 0], v * 4);
      skinWeight.set([wf, 1 - wf, 0, 0], v * 4);
    }
    // Wrinkles: near a knuckle, on the back or the palm side of a finger
    let crease = 0, jd = 1;
    for (const j of jointIds) {
      const dj = len(sub(q, L[j]));
      if (dj < 0.016 && dj < Math.abs(jd) + 0.0001) {
        // Along the finger: which way is "along" at this joint
        const fg = fingers.find((x) => x.ids.includes(j));
        const next = fg ? L[fg.ids[Math.min(fg.ids.length - 1, fg.ids.indexOf(j) + 1)]] : L[j];
        const dir = norm(sub(next, L[j]));
        const along = dot(sub(q, L[j]), dir);
        jd = along;
        crease = Math.max(crease, smoothstep(0.016, 0.004, dj));
      }
    }
    // How thin the hand is here (light glows through fingers and webbing)
    let rad = 0.02;
    for (const fg of fingers) {
      for (let k = 0; k < fg.ids.length - 1; k++) {
        const { d, t } = segDist(q, L[fg.ids[k]], L[fg.ids[k + 1]]);
        if (d < rad) rad = Math.max(d, fg.radius[k] * (1 - t) + fg.radius[k + 1] * t);
      }
    }
    let wart = 0;
    for (const w of warts) wart = Math.max(wart, smoothstep(0.004, 0.0012, len(sub(q, w))));
    mask[v * 4] = nail;
    mask[v * 4 + 1] = crease * (1 - nail);
    mask[v * 4 + 2] = smoothstep(0.016, 0.007, rad);
    mask[v * 4 + 3] = wart;
    joint[v] = jd;
    void n;
  }
  return { tier, position, normal, index: new Uint32Array(idx), skinIndex, skinWeight, mask, joint, landmarks: L };
}

/** Laplacian smoothing toward the neighbours' average (factor 0..1). */
function smoothMesh(pos: Float32Array, idx: number[], k: number) {
  const n = pos.length / 3;
  const sum = new Float32Array(n * 3);
  const cnt = new Uint16Array(n);
  for (let t = 0; t < idx.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = idx[t + e], b = idx[t + ((e + 1) % 3)];
      for (let c = 0; c < 3; c++) {
        sum[a * 3 + c] += pos[b * 3 + c];
        sum[b * 3 + c] += pos[a * 3 + c];
      }
      cnt[a]++;
      cnt[b]++;
    }
  }
  for (let v = 0; v < n; v++) {
    if (!cnt[v]) continue;
    for (let c = 0; c < 3; c++) pos[v * 3 + c] += (sum[v * 3 + c] / cnt[v] - pos[v * 3 + c]) * k;
  }
}

// ---------------------------------------------------------------- poses

/** Bend angles (radians) per finger joint for a gesture: [thumb, index, middle, ring, pinky] × [base, middle, tip]. */
export type PoseAngles = number[][];
export const POSES: Record<string, PoseAngles> = {
  open: [[0.15, 0.15, 0.1], [0.12, 0.12, 0.08], [0.1, 0.12, 0.08], [0.12, 0.14, 0.1], [0.16, 0.18, 0.12]],
  relaxed: [[0.25, 0.3, 0.2], [0.35, 0.4, 0.25], [0.4, 0.45, 0.3], [0.48, 0.5, 0.32], [0.55, 0.55, 0.35]],
  ready: [[0.1, 0.15, 0.1], [0.06, 0.1, 0.06], [0.08, 0.1, 0.06], [0.12, 0.14, 0.08], [0.16, 0.16, 0.1]],
  point: [[0.55, 0.75, 0.5], [0.0, 0.03, 0.02], [1.45, 1.6, 0.9], [1.45, 1.65, 0.9], [1.4, 1.65, 0.9]],
  peace: [[0.6, 0.8, 0.5], [0.0, 0.03, 0.02], [0.0, 0.03, 0.02], [1.45, 1.65, 0.9], [1.4, 1.65, 0.9]],
  three: [[0.6, 0.8, 0.5], [0.0, 0.04, 0.02], [0.0, 0.04, 0.02], [0.05, 0.06, 0.03], [1.4, 1.65, 0.9]],
  fist: [[0.7, 0.9, 0.6], [1.5, 1.7, 0.95], [1.5, 1.75, 0.95], [1.5, 1.75, 0.95], [1.45, 1.7, 0.95]],
  pinch: [[0.55, 0.45, 0.3], [0.65, 0.75, 0.45], [0.5, 0.6, 0.4], [0.6, 0.7, 0.45], [0.7, 0.75, 0.5]],
};

/**
 * Landmarks for a pose (in the rest frame). Fingers curl toward the palm (-z); the thumb
 * folds across it. Used when you play with the mouse, and for the shop's display hands.
 */
export function poseLandmarks(tier: HandTier, angles: PoseAngles, spread = 1): V3[] {
  const R = restLandmarks(tier);
  const out = R.map((p) => [...p] as V3);
  const rotate = (v: V3, axis: V3, a: number): V3 => {
    // Rodrigues
    const c = Math.cos(a), s = Math.sin(a);
    return add(add(mul(v, c), mul(cross(axis, v), s)), mul(axis, dot(axis, v) * (1 - c)));
  };
  const chains = [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]];
  chains.forEach((ch, fi) => {
    const isThumb = fi === 0;
    // Bend axis: sideways across the finger (thumb bends across the palm)
    const baseDir = norm(sub(R[ch[1]], R[ch[0]]));
    // Rotating about (dir × target) swings the finger toward the target: the palm side for fingers,
    // across the palm for the thumb
    const axis = norm(cross(baseDir, isThumb ? norm([0.55, 0.15, -0.8]) : [0, 0, -1]));
    let at = R[ch[0]];
    let acc = 0;
    for (let k = 0; k < 3; k++) {
      acc += angles[fi][k] * (isThumb && k === 0 ? 0.8 : 1);
      const restSeg = sub(R[ch[k + 1]], R[ch[k]]);
      let seg = rotate(restSeg, axis, acc);
      if (!isThumb && spread !== 1) {
        const lean = (fi - 2) * 0.06 * (spread - 1);
        seg = rotate(seg, [0, 0, 1], -lean);
      }
      at = add(at, seg);
      out[ch[k + 1]] = at;
    }
  });
  return out;
}
