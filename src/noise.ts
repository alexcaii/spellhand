import { mulberry32 } from './rng';

export type Noise2D = (x: number, y: number) => number;

/** Smooth value noise in roughly [-1, 1]. */
export function makeNoise2D(seed: number): Noise2D {
  const rng = mulberry32(seed);
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  const perm = new Uint16Array(512);
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  const vals = Float32Array.from({ length: 256 }, () => rng() * 2 - 1);
  const v = (i: number, j: number) => vals[perm[(perm[i & 255] + j) & 511] & 255];
  const fade = (t: number) => t * t * (3 - 2 * t);
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const u = fade(x - xi), w = fade(y - yi);
    const a = v(xi, yi), b = v(xi + 1, yi), c = v(xi, yi + 1), d = v(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * w + (a - b - c + d) * u * w;
  };
}

/** Fractal noise: several octaves layered for natural-looking hills. */
export function fbm(n: Noise2D, x: number, y: number, octaves = 4): number {
  let amp = 0.5, freq = 1, sum = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * n(x * freq, y * freq);
    freq *= 2;
    amp *= 0.5;
  }
  return sum;
}
