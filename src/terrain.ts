import * as THREE from 'three';
import { makeNoise2D, fbm, type Noise2D } from './noise';
import { mulberry32 } from './rng';
import { getTextures } from './textures';

/** Every world is a floating island this big (radius in metres). */
export const WORLD_R = 72;
export const CELL = 0.8;
/** Height of water / ice / lava surfaces in every world. */
export const WATER_LEVEL = -1.1;

const V2 = (x: number, z: number) => new THREE.Vector2(x, z);
/** Landmarks of the village hub (x, z). */
export const PLACES = {
  village: V2(0, 0),
  pond: V2(-31, 22),
  windmill: V2(33, 14),
  tower: V2(-30, -22),
  /** The portal plaza: one gate per outer world. */
  portal: V2(0, -50),
  start: V2(0, 36),
  field: V2(29, 33),
};

/** Dirt roads of the village as polylines of [x, z]. */
export const HUB_ROADS: [number, number][][] = [
  [[1, 70], [3, 52], [-1, 36], [0, 18], [0, 7]],
  [[0, -7], [2, -20], [-2, -34], [0, -43]],
  [[7, 1], [19, 6], [30, 12]],
  [[-7, -1], [-18, -10], [-28, -19]],
  [[-5, 5], [-17, 14], [-24, 19]],
];

export const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax, dz = bz - az;
  const t = clamp01(((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz));
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

/** Distance to the nearest road of the current world (Infinity if it has none). */
export function roadDistance(x: number, z: number): number {
  const roads = current?.spec.roads ?? [];
  let best = Infinity;
  for (const road of roads) {
    for (let i = 0; i < road.length - 1; i++) {
      best = Math.min(best, segDist(x, z, road[i][0], road[i][1], road[i + 1][0], road[i + 1][1]));
    }
  }
  return best;
}

export interface Noises {
  n1: Noise2D;
  n2: Noise2D;
  n3: Noise2D;
}

/** Everything that makes one world's ground different from another's. */
export interface TerrainSpec {
  seed: number;
  /** Ground height inside the island (the cliff edge is added automatically). */
  height(x: number, z: number, n: Noises): number;
  /** Ground colour. `slope` is rise over run; write the colour into `out`. */
  color(x: number, z: number, y: number, slope: number, n: Noises, out: THREE.Color): void;
  roads?: [number, number][][];
  /** Colour of rock on steep slopes (multiplied by the rock texture). */
  rockTint?: number;
  /** Glowing ground (lava cracks, void veins), 0..1 per point. */
  glow?(x: number, z: number, y: number, n: Noises): number;
  glowColor?: THREE.ColorRepresentation;
  /** Glints on snow (0 = none). */
  sparkle?: number;
  /** Cliffs show layered bands of rock (sandstone strata) instead of plain stone. */
  strata?: boolean;
  /** Colour of the ground around a crater. */
  scorch?: number;
  /** Where grass grows (0..1) and how tall (×1 = normal). */
  grass?(x: number, z: number, y: number, n: Noises): { density: number; height: number; bareSlope?: number };
}

let current: Terrain | null = null;
/** Ground height at (x, z) in the current world, including craters. Returns -60 off the edge of the island. */
export function heightAt(x: number, z: number): number {
  return current ? current.heightAt(x, z) : 0;
}

/** Animated values for the ground shader (glowing cracks pulse). */
export const terrainUniforms = { uTime: { value: 0 } };

export class Terrain {
  readonly N: number;
  readonly heights: Float32Array;
  readonly mesh: THREE.Mesh;
  /** Called after a crater is dug so decorations (grass) can react. */
  onCrater: (x: number, z: number, r: number) => void = () => {};
  readonly pos: THREE.BufferAttribute;
  readonly col: THREE.BufferAttribute;
  readonly noises: Noises;

  constructor(readonly spec: TerrainSpec) {
    current = this;
    const R = WORLD_R;
    const N = (this.N = Math.floor((2 * R) / CELL) + 1);
    const n = (this.noises = { n1: makeNoise2D(spec.seed * 3 + 11), n2: makeNoise2D(spec.seed * 5 + 23), n3: makeNoise2D(spec.seed * 7 + 37) });

    const base = (x: number, z: number) => {
      const r = Math.hypot(x, z);
      // The island edge drops off into a cliff
      return lerp(spec.height(x, z, n), -0.6, smooth(R - 4, R, r));
    };

    // ---- heights grid ----
    const heights = (this.heights = new Float32Array(N * N));
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const x = -R + i * CELL, z = -R + j * CELL;
        heights[j * N + i] = Math.hypot(x, z) <= R ? base(x, z) : -60;
      }
    }

    // ---- mesh ----
    const positions = new Float32Array(N * N * 3);
    const colors = new Float32Array(N * N * 3);
    const glow = new Float32Array(N * N);
    const c = new THREE.Color();
    const rng = mulberry32(spec.seed + 5);
    const H = (i: number, j: number) => heights[Math.min(N - 1, Math.max(0, j)) * N + Math.min(N - 1, Math.max(0, i))];
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const idx = j * N + i;
        let x = -R + i * CELL, z = -R + j * CELL;
        const r = Math.hypot(x, z);
        let y = heights[idx];
        if (r > R) {
          // Pull outside vertices onto the rim so the island edge is a clean circle
          x *= R / r;
          z *= R / r;
          y = -0.6;
        }
        positions.set([x, y, z], idx * 3);
        const slope = Math.hypot(H(i + 1, j) - H(i - 1, j), H(i, j + 1) - H(i, j - 1)) / (2 * CELL);
        spec.color(x, z, y, slope, n, c);
        c.multiplyScalar(0.94 + rng() * 0.12);
        colors.set([c.r, c.g, c.b], idx * 3);
        if (spec.glow && r <= R - 2) glow[idx] = clamp01(spec.glow(x, z, y, n));
      }
    }
    const idx: number[] = [];
    const inside = (i: number, j: number) => Math.hypot(-R + i * CELL, -R + j * CELL) <= R + CELL * 1.5;
    for (let j = 0; j < N - 1; j++) {
      for (let i = 0; i < N - 1; i++) {
        if (!inside(i, j) && !inside(i + 1, j) && !inside(i, j + 1) && !inside(i + 1, j + 1)) continue;
        const a = j * N + i, b = a + 1, cc = a + N, d = cc + 1;
        idx.push(a, cc, b, b, cc, d);
      }
    }
    const geo = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(positions, 3);
    this.col = new THREE.BufferAttribute(colors, 3);
    geo.setAttribute('position', this.pos);
    geo.setAttribute('color', this.col);
    geo.setAttribute('aGlow', new THREE.BufferAttribute(glow, 1));
    geo.setIndex(idx);
    geo.computeBoundingSphere();
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
    // Ground detail: fine grit + large-scale variation, rock texture on steep slopes,
    // optional glowing cracks and snow glints
    const T = getTextures();
    const rockTint = new THREE.Color(spec.rockTint ?? 0x6b6672);
    const glowColor = new THREE.Color(spec.glowColor ?? 0x000000);
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.tGround = { value: T.ground };
      shader.uniforms.tRock = { value: T.rock };
      shader.uniforms.uRockTint = { value: rockTint };
      shader.uniforms.uGlowColor = { value: glowColor };
      shader.uniforms.uSparkle = { value: spec.sparkle ?? 0 };
      shader.uniforms.uStrata = { value: spec.strata ? 1 : 0 };
      shader.uniforms.uTime = terrainUniforms.uTime;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aGlow;\nvarying float vGlow;\nvarying vec3 vGPos;\nvarying vec3 vGNrm;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGPos = position;\nvGNrm = normal;\nvGlow = aGlow;');
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nuniform sampler2D tGround;\nuniform sampler2D tRock;\nuniform vec3 uRockTint;\nuniform vec3 uGlowColor;\nuniform float uSparkle;\nuniform float uStrata;\nuniform float uTime;\nvarying vec3 vGPos;\nvarying vec3 vGNrm;\nvarying float vGlow;\nfloat tHash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }',
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
  float g1 = texture2D(tGround, vGPos.xz * 0.35).r;
  float g2 = texture2D(tGround, vGPos.xz * 0.05 + 0.5).r;
  vec3 gn = normalize(vGNrm);
  vec3 bw = pow(abs(gn), vec3(4.0));
  bw /= (bw.x + bw.y + bw.z);
  vec3 rp = vGPos * 0.22;
  float rk = texture2D(tRock, rp.zy).r * bw.x + texture2D(tRock, rp.xz).r * bw.y + texture2D(tRock, rp.xy).r * bw.z;
  float steep = smoothstep(uStrata > 0.5 ? 0.2 : 0.28, uStrata > 0.5 ? 0.42 : 0.55, 1.0 - gn.y);
  vec3 rockCol = uRockTint * rk * 1.9;
  if (uStrata > 0.5) {
    // Layered cliffs: warm bands of rock stacked like a cake, with darker seams, wobbling a little
    float wob = texture2D(tRock, vGPos.xz * 0.02).r * 2.2;
    float layer = vGPos.y * 0.55 + wob;
    float band = fract(layer);
    float which = fract(sin(floor(layer) * 12.9898) * 43758.5);
    vec3 c1 = vec3(0.66, 0.5, 0.36), c2 = vec3(0.52, 0.46, 0.42), c3 = vec3(0.76, 0.62, 0.44);
    vec3 strat = which < 0.33 ? c1 : which < 0.66 ? c2 : c3;
    strat *= 0.8 + rk * 0.35;
    strat *= 1.0 - smoothstep(0.08, 0.0, band) * 0.35 - smoothstep(0.92, 1.0, band) * 0.2;
    rockCol = strat;
  }
  diffuseColor.rgb = mix(diffuseColor.rgb * (g1 * 0.55 + g2 * 0.65) * 1.1, rockCol, steep);
  // Cracks glow brightest in their thin centre lines
  float crack = vGlow * smoothstep(0.35, 0.75, texture2D(tRock, vGPos.xz * 0.11).r + vGlow * 0.4);`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
  float pulse = 0.75 + 0.25 * sin(uTime * 1.7 + vGPos.x * 0.3 + vGPos.z * 0.21);
  totalEmissiveRadiance += uGlowColor * (crack * 1.8 + vGlow * vGlow * 0.18) * pulse;
  diffuseColor.rgb *= 1.0 - vGlow * 0.55;
  if (uSparkle > 0.0) {
    // Tiny glints that twinkle as you move (they depend on the view direction)
    vec3 cell = floor(vGPos * 55.0);
    float s = step(0.9975, tHash(cell + floor(normalize(vViewPosition) * 9.0)));
    float bright = smoothstep(0.62, 0.8, dot(diffuseColor.rgb, vec3(0.333)));
    float fade = 1.0 - smoothstep(6.0, 22.0, length(vViewPosition));
    totalEmissiveRadiance += vec3(1.5, 1.6, 1.9) * s * bright * fade * uSparkle;
  }`,
        );
    };
    mat.customProgramCacheKey = () => `terrain-${spec.glow ? 1 : 0}-${spec.sparkle ? 1 : 0}-${spec.strata ? 1 : 0}`;
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.receiveShadow = true;
  }

  heightAt(x: number, z: number): number {
    const R = WORLD_R;
    if (x * x + z * z > R * R) return -60;
    const N = this.N;
    const gx = (x + R) / CELL, gz = (z + R) / CELL;
    const i = Math.min(N - 2, Math.max(0, Math.floor(gx)));
    const j = Math.min(N - 2, Math.max(0, Math.floor(gz)));
    const fx = gx - i, fz = gz - j;
    const h = this.heights;
    const a = h[j * N + i], b = h[j * N + i + 1], c = h[(j + 1) * N + i], d = h[(j + 1) * N + i + 1];
    return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
  }

  /** Dig a bowl-shaped crater and scorch the ground. */
  crater(cx: number, cz: number, radius: number, depth: number) {
    const R = WORLD_R, N = this.N;
    const i0 = Math.max(0, Math.floor((cx - radius + R) / CELL)), i1 = Math.min(N - 1, Math.ceil((cx + radius + R) / CELL));
    const j0 = Math.max(0, Math.floor((cz - radius + R) / CELL)), j1 = Math.min(N - 1, Math.ceil((cz + radius + R) / CELL));
    const scorch = new THREE.Color(this.spec.scorch ?? 0x4f3f33);
    const c = new THREE.Color();
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const x = -R + i * CELL, z = -R + j * CELL;
        const d = Math.hypot(x - cx, z - cz);
        if (d >= radius || Math.hypot(x, z) > R - 1.5) continue;
        const k = 1 - (d / radius) ** 2;
        const id = j * N + i;
        this.heights[id] = Math.max(this.heights[id] - depth * k, -9);
        this.pos.setY(id, this.heights[id]);
        c.fromBufferAttribute(this.col, id).lerp(scorch, Math.min(1, k * 0.9));
        this.col.setXYZ(id, c.r, c.g, c.b);
      }
    }
    this.pos.needsUpdate = true;
    this.col.needsUpdate = true;
    if (depth > 0) this.mesh.geometry.computeVertexNormals();
    this.onCrater(cx, cz, radius);
  }

  /** Distance along a ray to the ground, or null if it doesn't hit within maxDist. */
  rayMarch(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): number | null {
    const step = 0.5;
    let prev = 0;
    for (let t = step; t <= maxDist; t += step) {
      const x = origin.x + dir.x * t, y = origin.y + dir.y * t, z = origin.z + dir.z * t;
      if (y < this.heightAt(x, z)) {
        let lo = prev, hi = t;
        for (let k = 0; k < 8; k++) {
          const m = (lo + hi) / 2;
          if (origin.y + dir.y * m < this.heightAt(origin.x + dir.x * m, origin.z + dir.z * m)) hi = m;
          else lo = m;
        }
        return hi;
      }
      prev = t;
    }
    return null;
  }
}

// ---------------------------------------------------------------- the village hub's ground

const HUB_COLORS = {
  grassA: new THREE.Color(0x4e9a3f), grassB: new THREE.Color(0x8ccf5a), meadow: new THREE.Color(0xc6d46a),
  dirt: new THREE.Color(0xb08a5a), cobble: new THREE.Color(0xa09a92), rock: new THREE.Color(0x8a8296),
  snow: new THREE.Color(0xf2f4f8), sand: new THREE.Color(0xe0cc95), mud: new THREE.Color(0x6f6a4a),
  tilled: new THREE.Color(0x8a6440), crop: new THREE.Color(0xd8c45a), plaza: new THREE.Color(0x9a92a8),
};

export const HUB_TERRAIN: TerrainSpec = {
  seed: 1,
  roads: HUB_ROADS,
  height(x, z, { n1, n2, n3 }) {
    const R = WORLD_R, P = PLACES;
    const r = Math.hypot(x, z);
    let h = fbm(n1, x * 0.022, z * 0.022, 4) * 7 + fbm(n2, x * 0.08, z * 0.08, 3) * 0.9;
    // Mountains around the rim, tallest in the north-east
    const ang = Math.atan2(z, x);
    const ridge = smooth(R * 0.6, R * 0.92, r) * (7 + 5 * Math.sin(ang * 2 + 0.6) + 6 * fbm(n3, x * 0.05, z * 0.05, 3));
    h += Math.max(0, ridge);
    h += 3.5 * Math.exp(-((x - P.windmill.x) ** 2 + (z - P.windmill.y) ** 2) / (2 * 10 * 10));
    const flat = (c: THREE.Vector2, r0: number, r1: number, target: number) => {
      h = lerp(h, target, 1 - smooth(r0, r1, Math.hypot(x - c.x, z - c.y)));
    };
    flat(P.village, 18, 30, 0.5);
    flat(P.start, 5, 12, 0.8);
    flat(P.portal, 15, 23, 1.2);
    flat(P.field, 9, 15, 1.4);
    const rd = roadDistance(x, z);
    h = lerp(h, h * 0.5 + 0.3, (1 - smooth(2, 6, rd)) * 0.6);
    flat(P.pond, 6, 13, -2.8);
    return h;
  },
  color(x, z, y, slope, { n2, n3 }, c) {
    const C = HUB_COLORS, P = PLACES;
    const n = 0.5 + 0.5 * fbm(n2, x * 0.05, z * 0.05, 3) * 1.6;
    c.copy(C.grassA).lerp(C.grassB, clamp01(n));
    c.lerp(C.meadow, smooth(0.15, 0.45, fbm(n3, x * 0.03 + 5, z * 0.03, 2)) * 0.6);
    c.lerp(C.rock, smooth(0.55, 1.0, slope));
    c.lerp(C.snow, smooth(11, 14, y));
    const fx = x - P.field.x, fz = z - P.field.y;
    if (Math.abs(fx) < 8 && Math.abs(fz) < 5) c.copy(Math.sin(x * 2.4) > 0 ? C.tilled : C.crop);
    c.lerp(C.dirt, (1 - smooth(1.3, 2.4, roadDistance(x, z))) * 0.9);
    c.lerp(C.cobble, 1 - smooth(6.5, 8, Math.hypot(x - P.village.x, z - P.village.y)));
    // Flagstone plaza in front of the portals
    const px = x - P.portal.x, pz = z - P.portal.y;
    c.lerp(C.plaza, (1 - smooth(13, 15, Math.hypot(px * 0.8, pz * 1.6))) * 0.85);
    const pd = Math.hypot(x - P.pond.x, z - P.pond.y);
    c.lerp(C.sand, 1 - smooth(11, 13.5, pd));
    if (y < WATER_LEVEL) c.lerp(C.mud, 0.7);
    c.lerp(C.dirt, smooth(WORLD_R - 4.5, WORLD_R, Math.hypot(x, z)));
  },
  grass(x, z, y) {
    const P = PLACES;
    let density = 1;
    let height = 0.75 + 0.35 * Math.sin(x * 0.13 + 1) * Math.cos(z * 0.11);
    if (y < WATER_LEVEL + 0.15) density = 0;
    const rd = roadDistance(x, z);
    density *= smooth(1.1, 2.2, rd);
    height *= 0.45 + 0.55 * smooth(1.5, 4, rd);
    density *= smooth(7, 8.5, Math.hypot(x - P.village.x, z - P.village.y));
    density *= smooth(12, 15, Math.hypot((x - P.portal.x) * 0.8, (z - P.portal.y) * 1.6));
    density *= 1 - smooth(8, 11, y);
    density *= smooth(10.5, 12.5, Math.hypot(x - P.pond.x, z - P.pond.y));
    if (Math.abs(x - P.field.x) < 8 && Math.abs(z - P.field.y) < 5) {
      density = 1;
      height = 1.9; // wheat
    }
    return { density, height };
  },
};
