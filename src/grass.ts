import * as THREE from 'three';
import { type Terrain, WORLD_R, CELL } from './terrain';
import type { GrassPatch } from './quality';

/** Shared, per-frame values for everything that sways (grass, leaves). Updated from main.ts. */
export const windUniforms = {
  uTime: { value: 0 },
  uWind: { value: new THREE.Vector2(0.8, 0.35) },
  uPlayer: { value: new THREE.Vector3() },
  /** Last explosion: xyz position, w = strength (fades to 0). Flattens the grass around it. */
  uBlast: { value: new THREE.Vector4(0, -999, 0, 0) },
  uBlastR: { value: 8 },
  /** Strongest tornado: xyz position, w = strength. Grass swirls around it. */
  uTornado: { value: new THREE.Vector4(0, -999, 0, 0) },
  /** A moving wall of wind/water (gale, tidal wave): position (w = strength), direction and radius. */
  uGust: { value: new THREE.Vector4(0, 0, 0, 0) },
  uGustDir: { value: new THREE.Vector2(1, 0) },
  uGustR: { value: 6 },
};

/**
 * Grass is drawn as patches (see QUALITY in quality.ts). Each patch is a grid of blades that
 * follows the player around (blades stay put in the world, the grid just wraps), so we only
 * draw grass nearby, densest close up.
 */

const HEAD = /* glsl */ `
uniform float uTime;
uniform vec2 uWind;
uniform vec3 uPlayer;
uniform vec4 uBlast;
uniform float uBlastR;
uniform vec4 uTornado;
uniform vec4 uGust;
uniform vec2 uGustDir;
uniform float uGustR;
uniform sampler2D uHeight;
uniform sampler2D uColor;
uniform sampler2D uMask;
uniform float uN, uR, uCell, uSize, uSpacing, uInner, uScale;
attribute vec2 aOffset;
varying vec3 vGrassColor;
float gHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float gTex(vec2 ij) { return texture2D(uHeight, (ij + 0.5) / uN).r; }
float gHeight(vec2 w) {
  vec2 g = (w + uR) / uCell;
  vec2 i = floor(g);
  vec2 f = g - i;
  float a = gTex(i), b = gTex(i + vec2(1.0, 0.0)), c = gTex(i + vec2(0.0, 1.0)), d = gTex(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
`;

const BODY = /* glsl */ `
vec2 cam = uPlayer.xz;
vec2 wp = cam + mod(aOffset - cam + uSize * 0.5, uSize) - uSize * 0.5;
vec2 cellId = floor(wp / uSpacing + 0.5);
float r1 = gHash(cellId);
float r2 = gHash(cellId + 19.17);
float r3 = gHash(cellId + 41.3);
wp += (vec2(r1, r2) - 0.5) * uSpacing;
vec2 tuv = ((wp + uR) / uCell + 0.5) / uN;
vec2 m = texture2D(uMask, tuv).rg;
float dist = length(wp - cam);
float hs = uSize * 0.5;
float fade = (1.0 - smoothstep(hs * 0.7, hs * 0.98, dist)) * smoothstep(uInner, uInner + 3.0, dist);
float bladeH = (0.3 + r1 * 0.45) * (m.g * 2.5) * uScale * fade * step(r3, m.r);
float alive = step(0.03, bladeH);
float ground = gHeight(wp);
float h = position.y;
float ang = r2 * 6.2831;
float width = position.x * (0.7 + r3 * 0.6) * uScale * alive;
vec3 transformed = vec3(wp.x + cos(ang) * width, ground + h * bladeH, wp.y + sin(ang) * width);
// Wind gusts, a natural lean, the player pushing through, and explosion shockwaves
float gust = 0.55 + 0.45 * sin(uTime * 1.4 + dot(wp, vec2(0.13, 0.09))) + 0.2 * sin(uTime * 3.3 + wp.x * 0.6);
vec2 bend = uWind * gust * 0.5 + vec2(sin(r1 * 6.2831), cos(r1 * 6.2831)) * 0.15;
vec2 dp = wp - uPlayer.xz;
float pd = length(dp);
bend += dp / max(pd, 0.001) * smoothstep(1.3, 0.2, pd) * 1.3;
vec2 db = wp - uBlast.xz;
float bd = length(db);
bend += db / max(bd, 0.001) * uBlast.w * smoothstep(uBlastR, 0.0, bd) * 2.2;
vec2 dtw = wp - uTornado.xz;
float tdist = max(length(dtw), 0.001);
bend += (vec2(-dtw.y, dtw.x) * 1.6 - dtw * 0.8) / tdist * uTornado.w * smoothstep(8.0, 0.5, tdist);
bend += uGustDir * uGust.w * smoothstep(uGustR, 0.0, length(wp - uGust.xz)) * 2.4;
float k = h * h * bladeH;
transformed.xz += bend * k;
transformed.y -= min(length(bend), 1.6) * k * 0.35;
vec3 gc = texture2D(uColor, tuv).rgb;
// Patches of lush and sun-dried grass, plus the odd straw-coloured blade
float dry = smoothstep(0.35, 0.95, 0.5 + 0.5 * sin(wp.x * 0.083 + 1.7) * sin(wp.y * 0.067 - 0.4) + 0.3 * sin(wp.x * 0.21 + wp.y * 0.17));
gc = mix(gc, gc * vec3(1.32, 1.12, 0.62), dry * 0.65);
gc = mix(gc, vec3(0.62, 0.56, 0.3), step(0.94, r3) * 0.6);
// Painted look: deep roots, warm sunlit tips, and bright bands of wind sweeping across the field
vec3 tip = gc * vec3(1.32, 1.28, 0.82) + vec3(0.05, 0.07, 0.0);
float wave = sin(dot(wp, normalize(uWind) * 0.32) - uTime * 2.1 + sin(wp.x * 0.045 + wp.y * 0.03) * 2.5);
float shimmer = smoothstep(0.55, 1.0, wave * 0.5 + 0.5);
vGrassColor = mix(gc * 0.55, tip, h) * (0.88 + r2 * 0.24);
vGrassColor += vec3(0.16, 0.18, 0.07) * shimmer * h * h;
`;

export class Grass {
  private readonly N: number;
  private readonly mask: Uint8Array;
  private readonly colorData: Float32Array;
  private readonly maskTex: THREE.DataTexture;
  private readonly colorTex: THREE.DataTexture;
  private readonly heightTex: THREE.DataTexture;
  private patches: THREE.Mesh[] = [];

  constructor(private readonly scene: THREE.Object3D, private readonly terrain: Terrain, patches: GrassPatch[]) {
    const N = (this.N = terrain.N);
    const R = WORLD_R;
    const H = terrain.heights;

    // Where grass grows (R = density) and how tall (G)
    this.mask = new Uint8Array(N * N * 2);
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const x = -R + i * CELL, z = -R + j * CELL;
        const id = j * N + i;
        const h = H[id];
        const r = Math.hypot(x, z);
        const g = terrain.spec.grass ? terrain.spec.grass(x, z, h, terrain.noises) : { density: 0, height: 0 };
        let density = r > R - 1.5 ? 0 : g.density;
        const height = g.height;
        const hx = H[Math.min(N - 1, id + 1)] - H[Math.max(0, id - 1)];
        const hz = H[Math.min(N * N - 1, id + N)] - H[Math.max(0, id - N)];
        const slope = Math.hypot(hx, hz) / (2 * CELL);
        if (g.bareSlope !== undefined && slope > g.bareSlope) density = 0;
        else if (slope > 0.8) density *= 0.35;
        this.mask[id * 2] = Math.round(Math.max(0, Math.min(1, density)) * 255);
        this.mask[id * 2 + 1] = Math.round(Math.max(0, Math.min(1, height / 2.5)) * 255);
      }
    }
    this.maskTex = new THREE.DataTexture(this.mask, N, N, THREE.RGFormat, THREE.UnsignedByteType);
    this.maskTex.magFilter = this.maskTex.minFilter = THREE.LinearFilter;
    this.maskTex.needsUpdate = true;

    this.colorData = new Float32Array(N * N * 4);
    this.copyColors(0, N - 1, 0, N - 1);
    this.colorTex = new THREE.DataTexture(this.colorData, N, N, THREE.RGBAFormat, THREE.FloatType);
    this.colorTex.needsUpdate = true;

    this.heightTex = new THREE.DataTexture(H, N, N, THREE.RedFormat, THREE.FloatType);
    this.heightTex.needsUpdate = true;

    this.setPatches(patches);
  }

  /** Swap the grass density (quality setting). */
  setPatches(patches: GrassPatch[]) {
    for (const m of this.patches) {
      this.scene.remove(m);
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    this.patches = patches.map((p) => this.makePatch(p));
    for (const m of this.patches) this.scene.add(m);
  }

  /** Free the GPU memory (when leaving this world). */
  dispose() {
    for (const m of this.patches) {
      this.scene.remove(m);
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    this.patches = [];
    this.maskTex.dispose();
    this.colorTex.dispose();
    this.heightTex.dispose();
  }

  /** How many grass blades are drawn (for the dev console). */
  get bladeCount() {
    return this.patches.reduce((n, m) => n + (m.geometry as THREE.InstancedBufferGeometry).instanceCount, 0);
  }

  private copyColors(i0: number, i1: number, j0: number, j1: number) {
    const src = this.terrain.col.array as Float32Array;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const id = j * this.N + i;
        this.colorData[id * 4] = src[id * 3];
        this.colorData[id * 4 + 1] = src[id * 3 + 1];
        this.colorData[id * 4 + 2] = src[id * 3 + 2];
        this.colorData[id * 4 + 3] = 1;
      }
    }
  }

  /** After a crater or fire: remove grass in the area and pick up the new ground colours/heights. */
  clear(cx: number, cz: number, r: number) {
    const N = this.N, R = WORLD_R;
    const i0 = Math.max(0, Math.floor((cx - r + R) / CELL)), i1 = Math.min(N - 1, Math.ceil((cx + r + R) / CELL));
    const j0 = Math.max(0, Math.floor((cz - r + R) / CELL)), j1 = Math.min(N - 1, Math.ceil((cz + r + R) / CELL));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const x = -R + i * CELL, z = -R + j * CELL;
        if (Math.hypot(x - cx, z - cz) < r * 0.85) this.mask[(j * N + i) * 2] = 0;
      }
    }
    this.copyColors(i0, i1, j0, j1);
    this.maskTex.needsUpdate = this.colorTex.needsUpdate = this.heightTex.needsUpdate = true;
  }

  /** Grass density (0..1) at a world point. Fire uses this as fuel. */
  densityAt(x: number, z: number): number {
    const N = this.N;
    const i = Math.round((x + WORLD_R) / CELL), j = Math.round((z + WORLD_R) / CELL);
    if (i < 0 || j < 0 || i >= N || j >= N) return 0;
    return this.mask[(j * N + i) * 2] / 255;
  }

  private makePatch(p: GrassPatch) {
    // One blade: 3 segments, tapering to a point
    const levels = [0, 0.35, 0.7, 1];
    const widths = [0.05, 0.042, 0.028, 0];
    const pos: number[] = [];
    for (let k = 0; k < levels.length; k++) {
      if (widths[k] === 0) pos.push(0, levels[k], 0);
      else pos.push(-widths[k], levels[k], 0, widths[k], levels[k], 0);
    }
    const idx = [0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4, 4, 5, 6];
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(new Array((pos.length / 3) * 3).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    geo.setIndex(idx);
    const n = Math.floor(p.size / p.spacing);
    const offsets = new Float32Array(n * n * 2);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        offsets[(j * n + i) * 2] = (i - n / 2) * p.spacing;
        offsets[(j * n + i) * 2 + 1] = (j - n / 2) * p.spacing;
      }
    }
    geo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 2));
    geo.instanceCount = n * n;

    const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, windUniforms, {
        uHeight: { value: this.heightTex },
        uColor: { value: this.colorTex },
        uMask: { value: this.maskTex },
        uN: { value: this.N },
        uR: { value: WORLD_R },
        uCell: { value: CELL },
        uSize: { value: n * p.spacing },
        uSpacing: { value: p.spacing },
        uInner: { value: p.inner },
        uScale: { value: p.scale },
      });
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${HEAD}`)
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);')
        .replace('#include <begin_vertex>', BODY);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vGrassColor;')
        .replace('#include <color_fragment>', 'diffuseColor.rgb *= vGrassColor;')
        // Both sides of a blade face the sky for lighting
        .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');
    };
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    return mesh;
  }
}
