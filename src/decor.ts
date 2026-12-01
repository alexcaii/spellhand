import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { heightAt, WATER_LEVEL } from './terrain';
import { windUniforms } from './grass';

/** Give a geometry a solid vertex colour (optionally darker at the bottom). */
function colored(geo: THREE.BufferGeometry, hex: number, dark = 1): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const p = g.getAttribute('position');
  g.computeBoundingBox();
  const { min, max } = g.boundingBox!;
  const c = new THREE.Color(hex);
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const t = (p.getY(i) - min.y) / Math.max(1e-6, max.y - min.y);
    const k = dark + (1 - dark) * t;
    col.set([c.r * k, c.g * k, c.b * k], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/** A fern: arching fronds radiating from the centre. */
function fernGeometry(): THREE.BufferGeometry {
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  const dark = new THREE.Color(0x2f6b34), light = new THREE.Color(0x8fcf62), c = new THREE.Color();
  const fronds = 7, segs = 6;
  for (let f = 0; f < fronds; f++) {
    const a = (f / fronds) * Math.PI * 2 + Math.sin(f * 12.9) * 0.3;
    const len = 0.8 + 0.25 * Math.abs(Math.sin(f * 7.1));
    const base = pos.length / 3;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const d = t * len;
      const y = Math.sin(t * Math.PI * 0.85) * 0.42 * len;
      const w = 0.17 * Math.sin(Math.PI * Math.min(1, t * 1.15 + 0.05));
      const cx = Math.cos(a) * d, cz = Math.sin(a) * d;
      const sx = -Math.sin(a) * w, sz = Math.cos(a) * w;
      pos.push(cx - sx, y, cz - sz, cx + sx, y, cz + sz);
      c.copy(dark).lerp(light, t);
      col.push(c.r, c.g, c.b, c.r, c.g, c.b);
      if (s > 0) {
        const i0 = base + (s - 1) * 2;
        idx.push(i0, i0 + 1, i0 + 2, i0 + 1, i0 + 3, i0 + 2);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function reedGeometry() {
  const stem = colored(new THREE.CylinderGeometry(0.018, 0.03, 1.5, 4).translate(0, 0.75, 0), 0x6f9a45, 0.6);
  const head = colored(new THREE.CylinderGeometry(0.055, 0.055, 0.32, 6).translate(0, 1.28, 0), 0x6b4a2e);
  return mergeGeometries([stem, head])!;
}

function mushroomGeometry() {
  const stem = colored(new THREE.CylinderGeometry(0.05, 0.07, 0.22, 6).translate(0, 0.11, 0), 0xf1e6d2);
  const cap = colored(new THREE.SphereGeometry(0.16, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 0.2, 0), 0xffffff, 0.7);
  return mergeGeometries([stem, cap])!;
}

/** A clump of tall, thick grass blades leaning outwards. */
function tuftGeometry(): THREE.BufferGeometry {
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  const base = new THREE.Color(0x3d6a2a), tip = new THREE.Color(0xb8c76a), c = new THREE.Color();
  const blades = 11;
  for (let b = 0; b < blades; b++) {
    const a = (b / blades) * Math.PI * 2 + Math.sin(b * 31.7) * 0.5;
    const hgt = 0.55 + 0.4 * Math.abs(Math.sin(b * 12.3));
    const lean = 0.18 + 0.22 * Math.abs(Math.sin(b * 5.1));
    const w = 0.035 + 0.015 * Math.abs(Math.sin(b * 3.3));
    const r0 = 0.04 + 0.05 * Math.abs(Math.sin(b * 7.7));
    const dx = Math.cos(a), dz = Math.sin(a), sx = -dz, sz = dx;
    const i0 = pos.length / 3;
    const segs = 3;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const out = r0 + lean * t * t * hgt;
      const ww = w * (1 - t * 0.85);
      const x = dx * out, z = dz * out, y = hgt * t * (1 - 0.15 * t);
      pos.push(x - sx * ww, y, z - sz * ww, x + sx * ww, y, z + sz * ww);
      c.copy(base).lerp(tip, t * (0.8 + 0.2 * Math.sin(b)));
      col.push(c.r, c.g, c.b, c.r, c.g, c.b);
      if (s > 0) {
        const k = i0 + (s - 1) * 2;
        idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setIndex(idx);
  return g;
}

/** A scatter of fallen leaves lying flat (instance colour picks green, gold or rust). */
function leafLitterGeometry(): THREE.BufferGeometry {
  const pos: number[] = [], col: number[] = [];
  const n = 9;
  for (let i = 0; i < n; i++) {
    const a = i * 2.4, r = 0.12 + 0.4 * Math.abs(Math.sin(i * 9.1));
    const cx = Math.cos(a) * r, cz = Math.sin(a) * r, rot = i * 1.7, L = 0.09, W = 0.05;
    const f = [Math.cos(rot), Math.sin(rot)], sd = [-f[1], f[0]];
    const y = 0.01 + i * 0.002;
    const pts = [[cx + f[0] * L, cz + f[1] * L], [cx + sd[0] * W, cz + sd[1] * W], [cx - f[0] * L, cz - f[1] * L], [cx - sd[0] * W, cz - sd[1] * W]];
    for (const [p, q, r2] of [[0, 1, 2], [0, 2, 3]]) {
      for (const k of [p, q, r2]) pos.push(pts[k][0], y, pts[k][1]);
    }
    const k = 0.75 + 0.5 * Math.abs(Math.sin(i * 4.3));
    for (let v = 0; v < 6; v++) col.push(k, k * (0.9 + 0.1 * Math.sin(i)), k * 0.85);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  return g;
}

/** A forked stick lying on the ground. */
function twigGeometry() {
  const main = new THREE.CylinderGeometry(0.018, 0.026, 0.7, 4).rotateZ(Math.PI / 2).translate(0, 0.025, 0);
  const fork = new THREE.CylinderGeometry(0.012, 0.018, 0.3, 4).rotateZ(Math.PI / 2).rotateY(0.6).translate(0.18, 0.025, -0.08);
  return colored(mergeGeometries([main.toNonIndexed(), fork.toNonIndexed()])!, 0x6a4a30, 0.7);
}

/** Low clover / ground-cover clump: a few round leaf blobs. */
function cloverGeometry() {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 5; i++) {
    const a = i * 1.26, r = i ? 0.13 : 0;
    parts.push(new THREE.SphereGeometry(0.1, 6, 3, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.45, 1).translate(Math.cos(a) * r, 0, Math.sin(a) * r).toNonIndexed());
  }
  return colored(mergeGeometries(parts)!, 0x4f8f3a, 0.65);
}

/** Lily pad with a notch, sometimes with a flower. */
function lilyGeometry() {
  const pad = colored(new THREE.CylinderGeometry(0.45, 0.45, 0.03, 12, 1, false, 0.35, Math.PI * 2 - 0.35), 0x4f9a3e, 0.8);
  const flower = colored(new THREE.ConeGeometry(0.11, 0.14, 6).translate(0.12, 0.08, 0.1), 0xffd6ec, 0.8);
  return mergeGeometries([pad, flower])!;
}

function swayMaterial(amount: number, flat = true) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide, flatShading: flat });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;').replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
#ifdef USE_INSTANCING
  float ph = instanceMatrix[3][0] * 0.4 + instanceMatrix[3][2] * 0.3;
  transformed.x += sin(uTime * 1.6 + ph) * ${amount.toFixed(3)} * position.y * position.y;
#endif`,
    );
  };
  mat.customProgramCacheKey = () => `sway-${mat.uuid}`;
  return mat;
}

export type DecorKind = 'fern' | 'reed' | 'mushroom' | 'pebble' | 'flower' | 'tuft' | 'leaves' | 'twig' | 'clover' | 'lily';

interface Item {
  mesh: THREE.InstancedMesh;
  i: number;
  x: number;
  z: number;
  flammable: boolean;
}

/** Small non-breakable details. They vanish in craters and burn away in fires. */
export class Decor {
  private readonly items: Item[] = [];
  private readonly zero = new THREE.Matrix4().makeScale(0, 0, 0);
  private readonly meshes: { mesh: THREE.InstancedMesh; full: number; essential: boolean }[] = [];
  private density = 1;

  constructor(private readonly scene: THREE.Object3D) {}

  /** Draw only a share (0..1) of the details (quality setting). Instances were placed in random order. */
  setDensity(d: number) {
    this.density = d;
    for (const m of this.meshes) m.mesh.count = m.essential ? m.full : Math.max(0, Math.round(m.full * d));
  }

  /** How many detail objects are drawn right now (for the dev console). */
  get drawnCount() {
    return this.meshes.reduce((n, m) => n + m.mesh.count, 0);
  }

  /** Scatter `count` copies; `place` returns a position (or null to skip) for each. */
  scatter(kind: DecorKind, count: number, place: () => { x: number; z: number } | null, rng: () => number, tint?: number) {
    const tintC = tint === undefined ? null : new THREE.Color(tint);
    const geo =
      kind === 'fern' ? fernGeometry()
      : kind === 'reed' ? reedGeometry()
      : kind === 'mushroom' ? mushroomGeometry()
      : kind === 'pebble' ? colored(new THREE.DodecahedronGeometry(0.12, 0), 0x9a94a0, 0.75)
      : kind === 'tuft' ? tuftGeometry()
      : kind === 'leaves' ? leafLitterGeometry()
      : kind === 'twig' ? twigGeometry()
      : kind === 'clover' ? cloverGeometry()
      : kind === 'lily' ? lilyGeometry()
      : colored(new THREE.IcosahedronGeometry(0.09, 0), 0xffffff);
    const mat =
      kind === 'fern' ? swayMaterial(0.08)
      : kind === 'reed' ? swayMaterial(0.06)
      : kind === 'tuft' ? swayMaterial(0.22, false)
      : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, flatShading: kind !== 'leaves', side: kind === 'leaves' ? THREE.DoubleSide : THREE.FrontSide, emissive: kind === 'flower' ? 0x221122 : 0x000000 });
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    mesh.receiveShadow = true;
    // Only the bigger plants cast shadows: thousands of tiny shadow casters are the expensive kind of detail
    mesh.castShadow = kind === 'fern' || kind === 'reed';
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), e = new THREE.Euler(), c = new THREE.Color();
    const capColors = [0xe0524f, 0xd8a24a, 0xf1e6d2, 0x5ad1ff];
    const flowerColors = [0xff9ad5, 0xffe066, 0xffffff, 0xb59bff, 0xff7a6b];
    const leafColors = [0xc98a3a, 0xa8552e, 0xd8b24a, 0x7f8f3a, 0x8a5a32];
    let n = 0;
    for (let tries = 0; tries < count * 6 && n < count; tries++) {
      const p = place();
      if (!p) continue;
      const ground = heightAt(p.x, p.z);
      if (kind === 'lily' && ground > WATER_LEVEL - 0.25) continue;
      const y = kind === 'lily' ? WATER_LEVEL + 0.035 : ground;
      const sc = kind === 'pebble' ? 0.6 + rng() * 1.6 : kind === 'flower' ? 0.8 + rng() * 0.6 : kind === 'tuft' ? 0.8 + rng() * 0.8 : 0.7 + rng() * 0.7;
      const flat = kind === 'leaves' || kind === 'lily' || kind === 'twig' || kind === 'clover';
      const tilt = kind === 'pebble' ? rng() * 3 : flat ? 0 : (rng() - 0.5) * 0.25;
      q.setFromEuler(e.set(tilt, rng() * 6.28, kind === 'pebble' ? rng() * 3 : flat ? 0 : (rng() - 0.5) * 0.25));
      const lift = kind === 'flower' ? 0.34 : kind === 'pebble' ? 0.02 : flat ? 0 : -0.02;
      mesh.setMatrixAt(n, m.compose(new THREE.Vector3(p.x, y + lift, p.z), q, s.setScalar(sc)));
      if (kind === 'mushroom') c.set(capColors[Math.floor(rng() * capColors.length)]);
      else if (kind === 'flower') c.set(flowerColors[n % flowerColors.length]);
      else if (kind === 'leaves') c.set(leafColors[Math.floor(rng() * leafColors.length)]);
      else if (kind === 'lily') c.setRGB(1, 1, 1).multiplyScalar(0.85 + rng() * 0.25);
      else c.setRGB(1, 1, 1).multiplyScalar(0.85 + rng() * 0.3);
      if (tintC) c.multiply(tintC);
      mesh.setColorAt(n, c);
      this.items.push({ mesh, i: n, x: p.x, z: p.z, flammable: kind !== 'pebble' && kind !== 'lily' });
      n++;
    }
    mesh.count = n;
    if (kind === 'lily') mesh.castShadow = false;
    // Lily pads and reeds are part of the pond's look at every quality level
    const essential = kind === 'lily' || kind === 'reed';
    this.meshes.push({ mesh, full: n, essential });
    mesh.count = essential ? n : Math.round(n * this.density);
    this.scene.add(mesh);
  }

  /** Hide everything within r of (x, z). */
  remove(x: number, z: number, r: number, onlyFlammable = false) {
    for (const it of this.items) {
      if ((onlyFlammable && !it.flammable) || Math.abs(it.x - x) > r || Math.abs(it.z - z) > r) continue;
      if (Math.hypot(it.x - x, it.z - z) < r) {
        it.mesh.setMatrixAt(it.i, this.zero);
        it.mesh.instanceMatrix.needsUpdate = true;
      }
    }
  }
}
