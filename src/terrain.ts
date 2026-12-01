import * as THREE from 'three';
import { makeNoise2D, fbm } from './noise';
import { mulberry32 } from './rng';
import { getTextures } from './textures';

export const WORLD_R = 72;
export const CELL = 0.8;
export const WATER_LEVEL = -1.1;

const V2 = (x: number, z: number) => new THREE.Vector2(x, z);
/** Landmarks of the island (x, z). */
export const PLACES = {
  village: V2(0, 0),
  pond: V2(-31, 22),
  windmill: V2(33, 14),
  tower: V2(-30, -22),
  portal: V2(0, -54),
  start: V2(0, 36),
  field: V2(29, 33),
};

/** Dirt roads as polylines of [x, z]. */
export const ROADS: [number, number][][] = [
  [[1, 70], [3, 52], [-1, 36], [0, 18], [0, 7]],
  [[0, -7], [2, -20], [-2, -34], [0, -47]],
  [[7, 1], [19, 6], [30, 12]],
  [[-7, -1], [-18, -10], [-28, -19]],
  [[-5, 5], [-17, 14], [-24, 19]],
];

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax, dz = bz - az;
  const t = clamp01(((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz));
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

export function roadDistance(x: number, z: number): number {
  let best = Infinity;
  for (const road of ROADS) {
    for (let i = 0; i < road.length - 1; i++) {
      best = Math.min(best, segDist(x, z, road[i][0], road[i][1], road[i + 1][0], road[i + 1][1]));
    }
  }
  return best;
}

let current: Terrain | null = null;
/** Ground height at (x, z), including craters. Returns -60 off the edge of the island. */
export function heightAt(x: number, z: number): number {
  return current ? current.heightAt(x, z) : 0;
}

export class Terrain {
  readonly N: number;
  readonly heights: Float32Array;
  readonly mesh: THREE.Mesh;
  /** Called after a crater is dug so decorations (grass) can react. */
  onCrater: (x: number, z: number, r: number) => void = () => {};
  readonly pos: THREE.BufferAttribute;
  readonly col: THREE.BufferAttribute;

  constructor() {
    current = this;
    const R = WORLD_R;
    const N = (this.N = Math.floor((2 * R) / CELL) + 1);
    const n1 = makeNoise2D(11), n2 = makeNoise2D(23), n3 = makeNoise2D(37);
    const P = PLACES;

    const base = (x: number, z: number) => {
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
      flat(P.portal, 8, 16, 1.2);
      flat(P.field, 9, 15, 1.4);
      const rd = roadDistance(x, z);
      h = lerp(h, h * 0.5 + 0.3, (1 - smooth(2, 6, rd)) * 0.6);
      flat(P.pond, 6, 13, -2.8);
      // The island edge drops off into a cliff
      return lerp(h, -0.6, smooth(R - 4, R, r));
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
    const c = new THREE.Color();
    const C = {
      grassA: new THREE.Color(0x4e9a3f), grassB: new THREE.Color(0x8ccf5a), meadow: new THREE.Color(0xc6d46a),
      dirt: new THREE.Color(0xb08a5a), cobble: new THREE.Color(0xa09a92), rock: new THREE.Color(0x8a8296),
      snow: new THREE.Color(0xf2f4f8), sand: new THREE.Color(0xe0cc95), mud: new THREE.Color(0x6f6a4a),
      tilled: new THREE.Color(0x8a6440), crop: new THREE.Color(0xd8c45a),
    };
    const rng = mulberry32(5);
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

        const n = 0.5 + 0.5 * fbm(n2, x * 0.05, z * 0.05, 3) * 1.6;
        c.copy(C.grassA).lerp(C.grassB, clamp01(n));
        c.lerp(C.meadow, smooth(0.15, 0.45, fbm(n3, x * 0.03 + 5, z * 0.03, 2)) * 0.6);
        const slope = Math.hypot(H(i + 1, j) - H(i - 1, j), H(i, j + 1) - H(i, j - 1)) / (2 * CELL);
        c.lerp(C.rock, smooth(0.55, 1.0, slope));
        c.lerp(C.snow, smooth(11, 14, y));
        const fx = x - P.field.x, fz = z - P.field.y;
        if (Math.abs(fx) < 8 && Math.abs(fz) < 5) c.copy(Math.sin(x * 2.4) > 0 ? C.tilled : C.crop);
        c.lerp(C.dirt, (1 - smooth(1.3, 2.4, roadDistance(x, z))) * 0.9);
        c.lerp(C.cobble, 1 - smooth(6.5, 8, Math.hypot(x - P.village.x, z - P.village.y)));
        const pd = Math.hypot(x - P.pond.x, z - P.pond.y);
        c.lerp(C.sand, 1 - smooth(11, 13.5, pd));
        if (y < WATER_LEVEL) c.lerp(C.mud, 0.7);
        c.lerp(C.dirt, smooth(R - 4.5, R, r));
        c.multiplyScalar(0.94 + rng() * 0.12);
        colors.set([c.r, c.g, c.b], idx * 3);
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
    geo.setIndex(idx);
    geo.computeBoundingSphere();
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
    // Ground detail: fine grit + large-scale variation, and rock texture on steep slopes
    const T = getTextures();
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.tGround = { value: T.ground };
      shader.uniforms.tRock = { value: T.rock };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vGPos;\nvarying vec3 vGNrm;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGPos = position;\nvGNrm = normal;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D tGround;\nuniform sampler2D tRock;\nvarying vec3 vGPos;\nvarying vec3 vGNrm;')
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
  {
    float g1 = texture2D(tGround, vGPos.xz * 0.35).r;
    float g2 = texture2D(tGround, vGPos.xz * 0.05 + 0.5).r;
    vec3 n = normalize(vGNrm);
    vec3 bw = pow(abs(n), vec3(4.0));
    bw /= (bw.x + bw.y + bw.z);
    vec3 rp = vGPos * 0.22;
    float rk = texture2D(tRock, rp.zy).r * bw.x + texture2D(tRock, rp.xz).r * bw.y + texture2D(tRock, rp.xy).r * bw.z;
    float steep = smoothstep(0.28, 0.55, 1.0 - n.y);
    diffuseColor.rgb = mix(diffuseColor.rgb * (g1 * 0.55 + g2 * 0.65) * 1.1, vec3(0.42, 0.4, 0.45) * rk * 1.25, steep);
  }`,
        );
    };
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
    const scorch = new THREE.Color(0x4f3f33);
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
