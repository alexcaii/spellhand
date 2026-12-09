import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Destructibles, KindDef, AddOptions } from './destructibles';
import { heightAt } from './terrain';
import { windUniforms } from './grass';
import { getTextures, triplanar } from './textures';

/**
 * Make a low-poly shape look hand-made: nudge its vertices a little (same nudge for shared
 * corners, so no cracks) and bake a dark-to-light gradient from bottom to top into vertex colours.
 */
export function organic(geo: THREE.BufferGeometry, jitter: number, dark: number, light: number, seed = 1, keepTop = false) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const colors = new Float32Array(p.count * 3);
  const hash = (x: number, y: number, z: number) => {
    const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + seed * 19.3) * 43758.5453;
    return s - Math.floor(s);
  };
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const top = v.y > 0.49;
    if (!(keepTop && top)) {
      const k = 1 + (hash(Math.round(v.x * 1000), Math.round(v.y * 1000), Math.round(v.z * 1000)) - 0.5) * 2 * jitter;
      v.x *= k;
      v.z *= k;
      v.y += (hash(Math.round(v.z * 1000), Math.round(v.x * 1000), 3) - 0.5) * jitter * 0.5;
      p.setXYZ(i, v.x, v.y, v.z);
    }
    const t = THREE.MathUtils.clamp(v.y + 0.5, 0, 1);
    const c = dark + (light - dark) * t;
    colors.set([c, c, c], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return g;
}

/**
 * A fluffy, rounded canopy: a cluster of soft puffs whose normals point out from the middle of the
 * whole clump, so light wraps around it like a cloud (the painted-tree look). Fits in a unit box.
 */
function puffyCanopy() {
  const parts: THREE.BufferGeometry[] = [];
  // Few, low-poly puffs: there are hundreds of trees, and the smooth normals make them look round anyway
  const puffs: [number, number, number, number][] = [[0, 0, 0, 0.37], [0.21, 0.05, 0.05, 0.26], [-0.2, 0.04, -0.07, 0.26], [0.04, 0.17, -0.18, 0.24], [-0.05, 0.15, 0.19, 0.24], [0.0, 0.25, 0.0, 0.22]];
  for (const [x, y, z, r] of puffs) {
    const g = new THREE.IcosahedronGeometry(r, 1);
    g.translate(x, y, z);
    parts.push(g);
  }
  const g = mergeGeometries(parts)!;
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const n = g.getAttribute('normal') as THREE.BufferAttribute;
  const col = new Float32Array(p.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    // Cloud-like light: normals mostly point out from the clump's centre, a little of each puff's own
    const own = new THREE.Vector3().fromBufferAttribute(n, i);
    const out = v.clone().sub(new THREE.Vector3(0, -0.05, 0)).normalize();
    out.lerp(own, 0.3).normalize();
    n.setXYZ(i, out.x, out.y, out.z);
    // Darker underneath and inside, lighter on top
    const t = THREE.MathUtils.clamp((v.y + 0.45) / 0.9, 0, 1);
    const c = 0.62 + t * 0.5;
    col.set([c, c, c], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/** Foliage sways in the wind (tied to the same wind as the grass). */
function swaying(mat: THREE.MeshStandardMaterial, amount: number) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
#ifdef USE_INSTANCING
  vec3 ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
  float sw = sin(uTime * 1.3 + ip.x * 0.35 + ip.z * 0.27) + 0.4 * sin(uTime * 2.7 + ip.x);
  transformed.x += sw * ${amount.toFixed(3)} * (position.y + 0.5);
  transformed.z += sw * ${(amount * 0.6).toFixed(3)} * (position.y + 0.5);
#endif`,
      );
  };
  return mat;
}

/** Shared look for every breakable piece type. Instance colours tint them. */
export function createKinds(): Record<string, KindDef> {
  const box = new THREE.BoxGeometry(1, 1, 1);
  const cyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 8);
  const cone = new THREE.ConeGeometry(0.5, 1, 8);
  const dode = new THREE.DodecahedronGeometry(0.5, 0);
  const octa = new THREE.OctahedronGeometry(0.5, 0);
  const std = (roughness = 0.85) => new THREE.MeshStandardMaterial({ roughness, flatShading: true });
  const vstd = (roughness = 0.85) => new THREE.MeshStandardMaterial({ roughness, flatShading: true, vertexColors: true });
  // Lumpy, shaded shapes for nature
  const canopy = puffyCanopy();
  const pineGeo = organic(new THREE.ConeGeometry(0.5, 1, 10, 3), 0.12, 0.62, 1.1, 3);
  const trunkGeo = organic(new THREE.CylinderGeometry(0.38, 0.5, 1, 8, 2), 0.07, 0.72, 1.02, 4, true);
  const rockGeo = organic(new THREE.DodecahedronGeometry(0.5, 1), 0.13, 0.78, 1.08, 5);
  // A tall faceted shard (ice, obsidian): hexagonal prism with a pointed top
  const spireGeo = organic(new THREE.CylinderGeometry(0.32, 0.5, 1, 6, 1).toNonIndexed(), 0.08, 0.7, 1.15, 6, false);
  {
    const p = spireGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) if (p.getY(i) > 0.45) p.setXYZ(i, p.getX(i) * 0.08, 0.5, p.getZ(i) * 0.08);
    spireGeo.computeVertexNormals();
  }
  const boneGeo = organic(new THREE.CapsuleGeometry(0.42, 0.6, 3, 8), 0.06, 0.8, 1.05, 7);
  const capGeo = organic(new THREE.SphereGeometry(0.5, 14, 7, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, -0.25, 0), 0.05, 0.75, 1.1, 8);
  // Surface detail (stone joints, wood grain, tiles, bark, leaves) projected onto each piece
  const T = getTextures();
  return {
    stone: { geo: box, mat: triplanar(std(0.9), T.stone, 1.0), hp: 4, debrisMax: 200 },
    plaster: { geo: box, mat: triplanar(std(0.95), T.plaster, 0.7, 0.8), hp: 2, debrisMax: 200 },
    wood: { geo: box, mat: triplanar(std(0.8), T.wood, 1.3), hp: 2, debrisMax: 200 },
    roof: { geo: box, mat: triplanar(std(0.7), T.roof, 1.5), hp: 2, debrisMax: 160 },
    glow: { geo: box, mat: new THREE.MeshBasicMaterial(), hp: 1, shatter: true, castShadow: false },
    trunk: { geo: trunkGeo, mat: triplanar(vstd(0.9), T.bark, 1.4), hp: 3 },
    leaves: { geo: canopy, mat: triplanar(swaying(new THREE.MeshStandardMaterial({ roughness: 0.9, vertexColors: true }), 0.035), T.leaves, 1.1, 0.32), hp: 1.5, shatter: true },
    pine: { geo: pineGeo, mat: triplanar(swaying(vstd(0.8), 0.025), T.leaves, 1.6, 0.6), hp: 1.5, shatter: true },
    rock: { geo: rockGeo, mat: triplanar(vstd(0.95), T.rock, 0.7), hp: 6, fragments: 4, debrisMax: 160 },
    crystal: { geo: octa, mat: new THREE.MeshBasicMaterial(), hp: 1, shatter: true, castShadow: false },
    barrel: { geo: cyl, mat: triplanar(std(0.8), T.wood, 1.6), hp: 1 },
    hay: { geo: cyl, mat: triplanar(std(1), T.bark, 2.5, 0.6), hp: 1, shatter: true },
    cloth: { geo: box, mat: triplanar(std(0.9), T.plaster, 2, 0.4), hp: 1, shatter: true },
    cone: { geo: cone, mat: triplanar(std(0.7), T.roof, 1.2), hp: 3 },
    // Small house details: window frames, sills, braces, boards. Cheap: few debris at once.
    trim: { geo: box, mat: triplanar(std(0.8), T.wood, 2.2), hp: 1, debrisMax: 90 },
    // Flowers in window boxes: burst into petals
    petals: { geo: dode, mat: new THREE.MeshStandardMaterial({ roughness: 0.7, flatShading: true, emissive: 0x1a0a14 }), hp: 0.5, shatter: true, castShadow: false },
    // Outer-world pieces
    icecrystal: { geo: spireGeo, mat: new THREE.MeshStandardMaterial({ roughness: 0.08, metalness: 0.1, flatShading: true, emissive: 0x1a3a5a, envMapIntensity: 2.2 }), hp: 2, shatter: true },
    obsidian: { geo: spireGeo, mat: new THREE.MeshStandardMaterial({ roughness: 0.12, metalness: 0.35, flatShading: true, envMapIntensity: 1.6 }), hp: 5, fragments: 3, debrisMax: 120 },
    bone: { geo: boneGeo, mat: triplanar(vstd(0.75), T.plaster, 2.5, 0.5), hp: 1.5, debrisMax: 90 },
    mushcap: { geo: capGeo, mat: new THREE.MeshStandardMaterial({ roughness: 0.55, vertexColors: true, emissive: 0xffffff, emissiveIntensity: 0.0 }), hp: 1.5, shatter: true },
    // Glowing fruit / orbs (instance colour sets the glow)
    orb: { geo: new THREE.IcosahedronGeometry(0.5, 2), mat: new THREE.MeshBasicMaterial(), hp: 1, shatter: true, castShadow: false },
    // Glowing caps (the Abyss): instance colour sets the glow
    glowcap: { geo: capGeo, mat: new THREE.MeshBasicMaterial({ vertexColors: true }), hp: 1, shatter: true, castShadow: false },
  };
}

export interface Ctx {
  D: Destructibles;
  rng: () => number;
  /** Chimney tops (piece id + where smoke comes out), filled in by cottage(). */
  chimneys?: { id: number; top: THREE.Vector3 }[];
}

const UP = new THREE.Vector3(0, 1, 0);
const X_AXIS = new THREE.Vector3(1, 0, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const FLOWER_COLORS = [0xff6f91, 0xffd04a, 0xc77dff, 0xff8c42, 0xffffff, 0xe63950];
const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
export const tint = (hex: number, rng: () => number, amt = 0.06) => new THREE.Color(hex).multiplyScalar(1 + (rng() - 0.5) * 2 * amt);

/** A local coordinate frame (position + yaw) so buildings can be designed in their own space. */
class Frame {
  readonly q: THREE.Quaternion;
  constructor(readonly o: THREE.Vector3, readonly yaw: number) {
    this.q = new THREE.Quaternion().setFromAxisAngle(UP, yaw);
  }
  p(x: number, y: number, z: number) {
    return v3(x, y, z).applyQuaternion(this.q).add(this.o);
  }
  quat(local?: THREE.Quaternion) {
    return local ? this.q.clone().multiply(local) : this.q.clone();
  }
}

function groundRange(x: number, z: number, yaw: number, hw: number, hd: number) {
  const f = new Frame(v3(x, 0, z), yaw);
  let lo = Infinity, hi = -Infinity;
  for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0], [0, 1], [1, 0], [-1, 0], [0, -1]]) {
    const p = f.p(a * hw, 0, b * hd);
    const h = heightAt(p.x, p.z);
    lo = Math.min(lo, h);
    hi = Math.max(hi, h);
  }
  return { lo, hi };
}

// ---------------------------------------------------------------- cottage

export interface CottageOpts {
  w: number;
  d: number;
  floors: number;
  wall: number;
  timber: number;
  roof: number;
}

/** Half-timbered cottage. Door faces local +z. Returns its footprint radius. */
export function cottage(c: Ctx, x: number, z: number, yaw: number, o: CottageOpts): number {
  const { D, rng } = c;
  const t = 0.4;
  const rowH = 1.15;
  const { lo, hi } = groundRange(x, z, yaw, o.w / 2 + 0.3, o.d / 2 + 0.3);
  const F = new Frame(v3(x, hi + 0.3, z), yaw);
  const add = (kind: string, lx: number, ly: number, lz: number, sx: number, sy: number, sz: number, color: THREE.ColorRepresentation, extra: AddOptions = {}) =>
    D.add(kind, F.p(lx, ly, lz), v3(sx, sy, sz), { quat: extra.quat ?? F.quat(), color, ...extra });

  type Wall = { axis: 'x' | 'z'; fixed: number; from: number; to: number; side: 'front' | 'back' | 'left' | 'right'; out: number };
  const walls: Wall[] = [
    { axis: 'x', fixed: o.d / 2 - t / 2, from: -o.w / 2, to: o.w / 2, side: 'front', out: 1 },
    { axis: 'x', fixed: -o.d / 2 + t / 2, from: -o.w / 2, to: o.w / 2, side: 'back', out: -1 },
    { axis: 'z', fixed: -o.w / 2 + t / 2, from: -o.d / 2 + t, to: o.d / 2 - t, side: 'left', out: -1 },
    { axis: 'z', fixed: o.w / 2 - t / 2, from: -o.d / 2 + t, to: o.d / 2 - t, side: 'right', out: 1 },
  ];
  type Seg = { i: number; n: number; c: number; len: number };
  const segs = (w: Wall): Seg[] => {
    const len = w.to - w.from;
    const n = Math.max(1, Math.round(len / 1.3));
    return Array.from({ length: n }, (_, i) => ({ i, n, c: w.from + (len / n) * (i + 0.5), len: len / n }));
  };
  const place = (w: Wall, s: Seg, y: number, h: number, kind: string, color: THREE.ColorRepresentation, thick = t, extra: AddOptions = {}, outOffset = 0) =>
    w.axis === 'x'
      ? add(kind, s.c, y, w.fixed + outOffset * w.out, s.len, h, thick, color, extra)
      : add(kind, w.fixed + outOffset * w.out, y, s.c, thick, h, s.len, color, extra);

  // Stone foundation, deep enough to cover sloped ground
  const fh = F.o.y - lo + 0.3;
  for (const w of walls) for (const s of segs(w)) place(w, s, -fh / 2, fh, 'stone', tint(0x9a938c, rng, 0.08), t + 0.12);

  const doorSeg = Math.floor(segs(walls[0]).length / 2);
  const windowColor = new THREE.Color(1.5, 1.0, 0.45);
  const topPlate: Record<string, { id: number; c: number; len: number }[]> = { front: [], back: [] };
  let y = 0; // bottom of the current wall row (each row is rowH tall)
  for (let fl = 0; fl < o.floors; fl++) {
    for (let r = 0; r < 2; r++) {
      for (const w of walls) {
        for (const s of segs(w)) {
          const isDoor = fl === 0 && w.side === 'front' && s.i === doorSeg;
          if (isDoor) {
            if (r === 0) {
              const door = place(w, s, y + rowH, rowH * 2, 'wood', tint(0x5c3b26, rng), 0.2);
              // Door frame, lintel and a stone step
              for (const side of [-1, 1]) {
                const post = place(w, { ...s, c: s.c + side * (s.len / 2 - 0.02), len: 0.16 }, y + rowH, rowH * 2 + 0.05, 'trim', tint(o.timber, rng), t + 0.12, { supports: [door] });
                // Lantern hung on the right-hand door post
                if (side === 1) place(w, { ...s, c: s.c + s.len / 2 - 0.02, len: 0.2 }, y + rowH * 1.7, 0.3, 'glow', new THREE.Color(1.7, 1.25, 0.6), 0.2, { supports: [post] }, t / 2 + 0.2);
              }
              place(w, { ...s, len: s.len + 0.3 }, y + rowH * 2 + 0.08, 0.16, 'trim', tint(o.timber, rng), t + 0.14, { supports: [door] });
              const stepH = F.o.y - lo + 0.05;
              place(w, { ...s, len: s.len + 0.5 }, -0.12 - stepH / 2, stepH, 'stone', tint(0x8c857d, rng, 0.08), 0.55, { grounded: true }, t / 2 + 0.3);
            }
            continue;
          }
          const id = place(w, s, y + rowH * 0.5, rowH, 'plaster', tint(o.wall, rng, 0.04));
          const isWindow = r === 1 && (w.side === 'front' ? Math.abs(s.i - doorSeg) === 1 : s.n >= 3 ? s.i % 2 === 1 : s.i === 0);
          const out = t / 2;
          if (isWindow) {
            const wy = y + rowH * 0.5 + 0.05;
            const win = { ...s, len: 0.62 };
            place(w, win, wy, 0.72, 'glow', windowColor, t + 0.08, { supports: [id] });
            for (const side of [-1, 1]) {
              const sh = { ...s, c: s.c + side * 0.5, len: 0.3 };
              place(w, sh, wy, 0.8, 'wood', tint(o.timber, rng), 0.06, { supports: [id] }, out + 0.03);
            }
            // Window cross (mullions) and a frame top
            place(w, { ...s, len: 0.05 }, wy, 0.72, 'trim', tint(o.timber, rng), 0.05, { supports: [id] }, out + 0.05);
            place(w, { ...s, len: 0.62 }, wy + 0.04, 0.05, 'trim', tint(o.timber, rng), 0.05, { supports: [id] }, out + 0.05);
            place(w, { ...s, len: 0.86 }, wy + 0.42, 0.08, 'trim', tint(o.timber, rng), 0.12, { supports: [id] }, out + 0.05);
            // Sill, and often a box of flowers on it
            const sill = place(w, { ...s, len: 0.86 }, wy - 0.4, 0.07, 'trim', tint(0x8a7a66, rng), 0.2, { supports: [id] }, out + 0.08);
            if (rng() < 0.65) {
              const box = place(w, { ...s, len: 0.72 }, wy - 0.54, 0.2, 'trim', tint(o.timber, rng), 0.22, { supports: [sill] }, out + 0.14);
              const fc = FLOWER_COLORS[Math.floor(rng() * FLOWER_COLORS.length)];
              for (let f = 0; f < 4; f++) {
                const leaf = f % 2 === 1 && rng() < 0.5;
                place(w, { ...s, c: s.c + (f - 1.5) * 0.17, len: 0.16 + rng() * 0.05 }, wy - 0.4 + rng() * 0.04, 0.14, 'petals', leaf ? tint(0x4f8f3a, rng, 0.1) : tint(fc, rng, 0.1), 0.16, { supports: [box] }, out + 0.14);
              }
            }
          } else if (!(r === 0 && fl === 0)) {
            // Half-timbering: a diagonal brace across plain wall panels (alternating direction)
            const len = Math.hypot(s.len, rowH) * 0.92;
            const ang = Math.atan2(rowH, s.len) * ((s.i + fl + r) % 2 ? 1 : -1);
            const q = new THREE.Quaternion().setFromAxisAngle(w.axis === 'x' ? Z_AXIS : X_AXIS, w.axis === 'x' ? ang : -ang);
            place(w, { ...s, len }, y + rowH * 0.5, 0.12, 'trim', tint(o.timber, rng), 0.05, { supports: [id], quat: F.quat(q) }, out + 0.03);
          }
        }
      }
      y += rowH;
    }
    // Timber band on top of each floor
    for (const w of walls) {
      for (const s of segs(w)) {
        const id = place(w, s, y + 0.15, 0.3, 'wood', tint(o.timber, rng), t + 0.1);
        if (fl === o.floors - 1 && (w.side === 'front' || w.side === 'back')) topPlate[w.side].push({ id, c: s.c, len: s.len });
      }
    }
    y += 0.3;
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      add('wood', sx * (o.w / 2 - t / 2), y - (rowH * 2 + 0.3) / 2, sz * (o.d / 2 - t / 2), t + 0.14, rowH * 2 + 0.3, t + 0.14, tint(o.timber, rng));
    }
  }

  // Pitched roof: two slopes of tiles, each column held up by the timber band under it
  const H = y;
  const a = THREE.MathUtils.degToRad(34);
  const ov = 0.5, ovEnd = 0.4;
  const span = o.d / 2 + ov;
  const rise = span * Math.tan(a);
  const L = span / Math.cos(a);
  const eaveY = H - ov * Math.tan(a);
  const roofLen = o.w + ovEnd * 2;
  const nCols = Math.max(2, Math.round(roofLen / 1.5));
  const colLen = roofLen / nCols;
  const th = 0.24;
  const upper: number[][] = [[], []];
  const lower: number[][] = [[], []];
  [1, -1].forEach((sg, si) => {
    const plate = sg > 0 ? topPlate.front : topPlate.back;
    const lq = new THREE.Quaternion().setFromAxisAngle(X_AXIS, sg * a);
    for (let ci = 0; ci < nCols; ci++) {
      const cx = -roofLen / 2 + colLen * (ci + 0.5);
      let prev = -1;
      for (let k = 0; k < 2; k++) {
        const f = (k + 0.5) / 2;
        const sup = k === 0 ? plate.filter((pp) => Math.abs(pp.c - cx) < (pp.len + colLen) / 2).map((pp) => pp.id) : [prev];
        prev = add('roof', cx, eaveY + rise * f + (th / 2) * Math.cos(a), sg * span * (1 - f), colLen + 0.02, th, L / 2 + 0.04, tint(o.roof, rng, 0.08), {
          quat: F.quat(lq),
          supports: sup.length ? sup : undefined,
        });
        if (k === 0) lower[si][ci] = prev;
      }
      upper[si][ci] = prev;
      // Fascia board along the eave
      add('trim', cx, eaveY - 0.06, sg * (span + 0.02), colLen + 0.02, 0.2, 0.06, tint(o.timber, rng), { supports: [lower[si][ci]] });
    }
  });
  for (let ci = 0; ci < nCols; ci++) {
    const cx = -roofLen / 2 + colLen * (ci + 0.5);
    add('wood', cx, eaveY + rise + 0.18, 0, colLen, 0.24, 0.4, tint(o.timber, rng), { supports: [upper[0][ci], upper[1][ci]] });
  }
  // Barge boards trimming the roof edge at each gable end
  [1, -1].forEach((sg, si) => {
    const lq = new THREE.Quaternion().setFromAxisAngle(X_AXIS, sg * a);
    for (const [end, ci] of [[-1, 0], [1, nCols - 1]]) {
      for (let k = 0; k < 2; k++) {
        const f = (k + 0.5) / 2;
        add('trim', end * (roofLen / 2 + 0.04), eaveY + rise * f + 0.02, sg * span * (1 - f), 0.07, 0.3, L / 2 + 0.06, tint(o.timber, rng), {
          quat: F.quat(lq),
          supports: [k === 0 ? lower[si][ci] : upper[si][ci]],
        });
      }
    }
  });
  // Gable infill on the short walls
  for (const sx of [-1, 1]) {
    for (let k = 0; ; k++) {
      const hw = o.d / 2 - ((k + 1) * 0.5) / Math.tan(a);
      if (hw < 0.3) break;
      add('plaster', sx * (o.w / 2 - t / 2), H + 0.25 + k * 0.5, 0, t, 0.5, hw * 2, tint(o.wall, rng, 0.04));
    }
  }
  // Chimney on the right wall, with a cap (and smoke, see world.ts)
  const chimneyRows = Math.ceil(rise + 1.2);
  let chimneyTop = -1;
  for (let k = 0; k < chimneyRows; k++) {
    chimneyTop = add('stone', o.w / 2 - t / 2, H + 0.5 + k, -o.d / 4, 0.8, 1, 0.8, tint(0x8f8780, rng, 0.08));
  }
  const capY = H + chimneyRows + 0.09;
  const cap = add('stone', o.w / 2 - t / 2, capY, -o.d / 4, 1.0, 0.18, 1.0, tint(0x7d766f, rng, 0.06), { supports: [chimneyTop] });
  c.chimneys?.push({ id: cap, top: F.p(o.w / 2 - t / 2, capY + 0.3, -o.d / 4) });
  return Math.hypot(o.w, o.d) / 2 + 1;
}

// ---------------------------------------------------------------- round tower

export function tower(c: Ctx, x: number, z: number, doorAngle: number) {
  const { D, rng } = c;
  const r = 2.6, n = 12, rows = 8, bh = 1;
  const { lo, hi } = groundRange(x, z, 0, r + 0.5, r + 0.5);
  const base = hi + 0.2;
  const arc = (2 * Math.PI * r) / n;
  const ring = (y: number, h: number, offset: number, skip: (i: number) => boolean, kind = 'stone', thick = 0.7, rad = r) => {
    for (let i = 0; i < n; i++) {
      if (skip(i)) continue;
      const a = doorAngle + offset + (i * 2 * Math.PI) / n;
      D.add(kind, v3(x + Math.cos(a) * rad, y + h / 2, z + Math.sin(a) * rad), v3(arc + 0.06, h, thick), {
        yaw: Math.PI / 2 - a,
        color: tint(0x9b948d, rng, 0.09),
      });
    }
  };
  ring(lo - 0.3, base - lo + 0.3, 0, () => false);
  for (let k = 0; k < rows; k++) {
    const off = k % 2 ? Math.PI / n : 0;
    ring(base + k * bh, bh, off, (i) => (k < 2 && i === 0) || ((k === 4 || k === 6) && i % 4 === 2));
  }
  const top = base + rows * bh;
  for (let k = -2; k <= 2; k++) {
    D.add('wood', v3(x + k * 1.05, top + 0.1, z), v3(1.0, 0.2, r * 2 + 0.5), { color: tint(0x7a5638, rng) });
  }
  ring(top + 0.2, 0.8, 0, (i) => i % 2 === 1);
  const posts: number[] = [];
  for (const [px, pz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    posts.push(D.add('wood', v3(x + px * r * 0.55, top + 0.2 + 1.1, z + pz * r * 0.55), v3(0.3, 2.2, 0.3), { color: tint(0x6b4630, rng) }));
  }
  D.add('cone', v3(x, top + 2.4 + 1.6, z), v3(r * 2 + 1.4, 3.2, r * 2 + 1.4), { color: 0x3f6fa8, supports: posts });
  return r + 1.5;
}

// ---------------------------------------------------------------- windmill

export function windmill(c: Ctx, x: number, z: number, faceYaw: number): THREE.Group {
  const { D, rng } = c;
  const n = 8, rows = 7, rh = 1.1;
  const { lo, hi } = groundRange(x, z, 0, 3.2, 3.2);
  const base = hi + 0.2;
  let topRow: number[] = [];
  const radiusAt = (k: number) => 2.9 - (k / rows) * 1.0;
  const ring = (y: number, h: number, rad: number, off: number, kind: string, color: number, skip: (i: number) => boolean) => {
    const ids: number[] = [];
    const arc = 2 * rad * Math.tan(Math.PI / n);
    for (let i = 0; i < n; i++) {
      if (skip(i)) continue;
      const a = faceYaw + off + (i * 2 * Math.PI) / n;
      ids.push(D.add(kind, v3(x + Math.cos(a) * rad, y + h / 2, z + Math.sin(a) * rad), v3(arc + 0.12, h, 0.55), { yaw: Math.PI / 2 - a, color: tint(color, rng, 0.05) }));
    }
    return ids;
  };
  ring(lo - 0.3, base - lo + 0.3, radiusAt(0), 0, 'stone', 0x9b948d, () => false);
  for (let k = 0; k < rows; k++) {
    topRow = ring(base + k * rh, rh, radiusAt(k), k % 2 ? Math.PI / n : 0, k < 2 ? 'stone' : 'plaster', k < 2 ? 0x9b948d : 0xf1ead8, (i) => k < 2 && i === 0);
  }
  const top = base + rows * rh;
  const capR = radiusAt(rows) + 0.6;
  D.add('cone', v3(x, top + 1.3, z), v3(capR * 2, 2.6, capR * 2), { color: 0x7a4a33 });

  // Blades: a normal (non-instanced) object that spins, and falls when the top of the tower goes
  const blades = new THREE.Group();
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x6b4a33, flatShading: true });
  const sailMat = new THREE.MeshStandardMaterial({ color: 0xf3ead6, flatShading: true, side: THREE.DoubleSide });
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.6, 8), woodMat);
  hub.rotation.x = Math.PI / 2;
  blades.add(hub);
  for (let i = 0; i < 4; i++) {
    const arm = new THREE.Group();
    const spar = new THREE.Mesh(new THREE.BoxGeometry(0.18, 6.5, 0.18), woodMat);
    spar.position.y = 3.25;
    const sail = new THREE.Mesh(new THREE.BoxGeometry(1.4, 5, 0.06), sailMat);
    sail.position.set(0.8, 3.6, 0);
    arm.add(spar, sail);
    arm.rotation.z = (i * Math.PI) / 2;
    blades.add(arm);
  }
  blades.traverse((o) => (o.castShadow = true));
  const dir = v3(Math.cos(faceYaw), 0, Math.sin(faceYaw));
  blades.position.set(x, top - 0.2, z).addScaledVector(dir, capR + 0.2);
  blades.lookAt(blades.position.clone().add(dir));
  D.attachLoose(blades, topRow);
  return blades;
}

// ---------------------------------------------------------------- small props

export function well(c: Ctx, x: number, z: number) {
  const { D, rng } = c;
  const g = heightAt(x, z);
  for (let k = 0; k < 2; k++) {
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4 + (k ? Math.PI / 8 : 0);
      D.add('stone', v3(x + Math.cos(a) * 1.1, g + 0.3 + k * 0.5, z + Math.sin(a) * 1.1), v3(0.95, 0.5, 0.4), { yaw: Math.PI / 2 - a, color: tint(0x9b948d, rng, 0.1) });
    }
  }
  const posts = [-1, 1].map((s) => D.add('wood', v3(x + s * 1.15, g + 1.4, z), v3(0.22, 2.4, 0.22), { color: 0x6b4630 }));
  for (const s of [-1, 1]) {
    const q = new THREE.Quaternion().setFromAxisAngle(X_AXIS, s * 0.6);
    D.add('roof', v3(x, g + 2.75, z + s * 0.6), v3(2.9, 0.15, 1.5), { quat: q, color: 0xc2553d, supports: posts });
  }
  return 2.2;
}

export function stall(c: Ctx, x: number, z: number, yaw: number, cloth: number) {
  const { D, rng } = c;
  const F = new Frame(v3(x, heightAt(x, z), z), yaw);
  const posts: number[] = [];
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    posts.push(D.add('wood', F.p(sx * 1.2, 1.2, sz * 0.8), v3(0.15, 2.4, 0.15), { quat: F.quat(), color: 0x6b4630 }));
  }
  const q = new THREE.Quaternion().setFromAxisAngle(X_AXIS, 0.25);
  for (let i = 0; i < 4; i++) {
    D.add('cloth', F.p(-0.9 + i * 0.6, 2.5, 0), v3(0.6, 0.08, 2.0), { quat: F.quat(q), color: i % 2 ? 0xffffff : cloth, supports: posts });
  }
  D.add('wood', F.p(0, 0.45, 0.4), v3(2.2, 0.9, 0.6), { quat: F.quat(), color: tint(0x8a5f3c, rng) });
  crate(c, F.p(0.5, 0, 0.4).x, F.p(0.5, 0, 0.4).z, yaw, 1, 0.5, 0.9);
  return 2;
}

export function crate(c: Ctx, x: number, z: number, yaw: number, stack = 1, s = 0.85, yOffset = 0) {
  const g = heightAt(x, z) + yOffset;
  for (let k = 0; k < stack; k++) {
    c.D.add('wood', v3(x, g + s / 2 + k * s, z), v3(s, s, s), { yaw: yaw + (c.rng() - 0.5) * 0.4, color: tint(0xa87b4f, c.rng, 0.1), hp: 1 });
  }
}

export function barrel(c: Ctx, x: number, z: number) {
  c.D.add('barrel', v3(x, heightAt(x, z) + 0.5, z), v3(0.7, 1, 0.7), { color: tint(0x7a5134, c.rng), grounded: true });
}

export function hayBale(c: Ctx, x: number, z: number, yaw: number) {
  const q = new THREE.Quaternion().setFromAxisAngle(UP, yaw).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2));
  c.D.add('hay', v3(x, heightAt(x, z) + 0.6, z), v3(1.2, 1.5, 1.2), { quat: q, color: tint(0xe2c25a, c.rng), grounded: true });
}

/** Fence along a polyline: posts every ~2 m, two rails held up by the posts. */
export function fence(c: Ctx, pts: [number, number][]) {
  const { D, rng } = c;
  let prev: { id: number; x: number; z: number; g: number } | null = null;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.round(len / 2.2));
    for (let k = i === 0 ? 0 : 1; k <= n; k++) {
      const x = ax + ((bx - ax) * k) / n, z = az + ((bz - az) * k) / n;
      const g = heightAt(x, z);
      const id = D.add('wood', v3(x, g + 0.45, z), v3(0.18, 1.1, 0.18), { color: tint(0x7a5638, rng), grounded: true, hp: 1 });
      if (prev) {
        const dx = x - prev.x, dz = z - prev.z;
        const yaw = Math.atan2(-dz, dx);
        const mid = v3((x + prev.x) / 2, (g + prev.g) / 2, (z + prev.z) / 2);
        for (const h of [0.45, 0.85]) {
          D.add('wood', mid.clone().setY(mid.y + h), v3(Math.hypot(dx, dz), 0.1, 0.08), { yaw, color: tint(0x8a6440, rng), supports: [prev.id, id], hp: 1 });
        }
      }
      prev = { id, x, z, g };
    }
  }
}

export function lampPost(c: Ctx, x: number, z: number) {
  const g = heightAt(x, z);
  const post = c.D.add('wood', v3(x, g + 1.3, z), v3(0.2, 2.6, 0.2), { color: 0x4a3426, grounded: true, hp: 1 });
  c.D.add('glow', v3(x, g + 2.8, z), v3(0.32, 0.42, 0.32), { color: new THREE.Color(1.7, 1.25, 0.6), supports: [post] });
}

// ---------------------------------------------------------------- nature

const OAK = [0x4f9e4a, 0x5fb055, 0x3f8a46, 0x7ec25a, 0x6aa84f];
const AUTUMN = [0xe0a243, 0xd86f3a, 0xe8c547];
const BLOSSOM = [0xf4a9c8, 0xffc4dc, 0xf7d0e6];
const PINE = [0x3f8a5a, 0x4a9662, 0x387a52];

export function fallenLog(c: Ctx, x: number, z: number, yaw: number, s: number) {
  const q = new THREE.Quaternion().setFromAxisAngle(UP, yaw).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2));
  c.D.add('trunk', v3(x, heightAt(x, z) + 0.28 * s, z), v3(0.6 * s, 3.2 * s, 0.6 * s), { quat: q, color: tint(0x6b5040, c.rng), grounded: true });
}

export function tree(c: Ctx, x: number, z: number, s: number, type: 'oak' | 'blossom' | 'pine' | 'birch') {
  if (type === 'birch') {
    const { D, rng } = c;
    const g = heightAt(x, z) - 0.15;
    const t0 = D.add('trunk', v3(x, g + 1.1 * s, z), v3(0.32 * s, 2.2 * s, 0.32 * s), { color: tint(0xe9e4d8, rng, 0.04), grounded: true });
    const t1 = D.add('trunk', v3(x, g + 3.2 * s, z), v3(0.26 * s, 2.0 * s, 0.26 * s), { color: tint(0xe9e4d8, rng, 0.04), supports: [t0] });
    const leaf = [0xa8d45a, 0xc9dc63, 0x93c552][Math.floor(rng() * 3)];
    for (let k = 0; k < 4; k++) {
      const ang = rng() * Math.PI * 2, off = k === 0 ? 0 : 0.55 * s;
      const sc = (1.5 + rng() * 0.6) * s;
      D.add('leaves', v3(x + Math.cos(ang) * off, g + (3.6 + k * 0.6) * s, z + Math.sin(ang) * off), v3(sc, sc * 1.25, sc), {
        color: tint(leaf, rng, 0.1),
        supports: [t1],
        quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(rng() * 3, rng() * 3, rng() * 3)),
      });
    }
    return;
  }
  const { D, rng } = c;
  const g = heightAt(x, z) - 0.15;
  const pick = (arr: number[]) => arr[Math.floor(rng() * arr.length)];
  if (type === 'pine') {
    const trunk = D.add('trunk', v3(x, g + 0.8 * s, z), v3(0.45 * s, 1.6 * s, 0.45 * s), { color: tint(0x5e4030, rng), grounded: true });
    let prev = trunk;
    const col = pick(PINE);
    for (let k = 0; k < 3; k++) {
      const w = (3.4 - k * 0.85) * s;
      prev = D.add('pine', v3(x, g + (1.6 + k * 1.15 + 1.1) * s, z), v3(w, 2.3 * s, w), { color: tint(col, rng, 0.08), supports: [prev], yaw: rng() * 6 });
    }
    return;
  }
  const t0 = D.add('trunk', v3(x, g + 0.75 * s, z), v3(0.5 * s, 1.5 * s, 0.5 * s), { color: tint(0x6b4a3a, rng), grounded: true });
  const t1 = D.add('trunk', v3(x, g + 2.25 * s, z), v3(0.42 * s, 1.5 * s, 0.42 * s), { color: tint(0x6b4a3a, rng), supports: [t0] });
  const palette = type === 'blossom' ? BLOSSOM : rng() < 0.12 ? AUTUMN : OAK;
  const base = pick(palette);
  const n = 3 + Math.floor(rng() * 2);
  for (let k = 0; k < n; k++) {
    const ang = rng() * Math.PI * 2;
    const off = k === 0 ? 0 : 0.8 * s;
    const sc = (2.3 + rng() * 0.9) * s * (k === 0 ? 1.15 : 0.85);
    D.add('leaves', v3(x + Math.cos(ang) * off, g + (3.3 + rng() * 0.8) * s, z + Math.sin(ang) * off), v3(sc, sc * 0.85, sc), {
      color: tint(base, rng, 0.1),
      supports: [t1],
      quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(rng() * 3, rng() * 3, rng() * 3)),
    });
  }
}

export function bush(c: Ctx, x: number, z: number, s: number) {
  const sc = (1.2 + c.rng() * 0.8) * s;
  c.D.add('leaves', v3(x, heightAt(x, z) + sc * 0.3, z), v3(sc * 1.3, sc, sc * 1.3), {
    color: tint(OAK[Math.floor(c.rng() * OAK.length)], c.rng, 0.12),
    grounded: true,
    hp: 1,
    quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(c.rng() * 3, c.rng() * 3, c.rng() * 3)),
  });
}

export function rock(c: Ctx, x: number, z: number, s: number) {
  const mossy = c.rng() < 0.35;
  c.D.add('rock', v3(x, heightAt(x, z) + s * 0.25, z), v3(s * (1 + c.rng() * 0.5), s * (0.7 + c.rng() * 0.4), s * (1 + c.rng() * 0.4)), {
    color: tint(mossy ? 0x7f9a6a : 0x948b9c, c.rng, 0.1),
    grounded: true,
    hp: 3 + s * 2,
    quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(c.rng() * 3, c.rng() * 3, c.rng() * 3)),
  });
}

const CRYSTAL_COLORS = [new THREE.Color(0.6, 3, 3.4), new THREE.Color(3.4, 0.8, 2.6), new THREE.Color(1.8, 1, 3.6)];
export function crystals(c: Ctx, x: number, z: number, s: number) {
  const g = heightAt(x, z);
  const col = CRYSTAL_COLORS[Math.floor(c.rng() * CRYSTAL_COLORS.length)];
  const n = 3 + Math.floor(c.rng() * 3);
  for (let k = 0; k < n; k++) {
    const h = (1.2 + c.rng() * 1.2) * s;
    c.D.add('crystal', v3(x + (c.rng() - 0.5) * s, g + h * 0.4, z + (c.rng() - 0.5) * s), v3(0.45 * s, h, 0.45 * s), {
      color: col,
      grounded: true,
      quat: new THREE.Quaternion().setFromEuler(new THREE.Euler((c.rng() - 0.5) * 0.8, c.rng() * 3, (c.rng() - 0.5) * 0.8)),
    });
  }
}

/** Crumbling stone columns and wall stubs. */
export function ruins(c: Ctx, x: number, z: number, yaw: number) {
  const { D, rng } = c;
  const F = new Frame(v3(x, 0, z), yaw);
  for (let i = 0; i < 6; i++) {
    const lx = -7.5 + i * 3;
    const p = F.p(lx, 0, 0);
    const g = heightAt(p.x, p.z) - 0.2;
    const h = 1 + Math.floor(rng() * 5);
    for (let k = 0; k < h; k++) {
      D.add('stone', v3(p.x, g + 0.5 + k * 0.95, p.z), v3(0.95, 0.95, 0.95), { yaw: yaw + (rng() - 0.5) * 0.15, color: tint(0xa9a29a, rng, 0.1) });
    }
  }
  for (let i = 0; i < 7; i++) {
    const p = F.p(-6 + i * 1.6, 0, -3.5);
    const g = heightAt(p.x, p.z) - 0.2;
    const h = Math.floor(rng() * 3) + (i % 3 === 0 ? 0 : 1);
    for (let k = 0; k < h; k++) D.add('stone', v3(p.x, g + 0.4 + k * 0.8, p.z), v3(1.55, 0.8, 0.7), { yaw, color: tint(0x9b948d, rng, 0.1) });
  }
}

/** A wooden dock reaching into the pond. */
export function dock(c: Ctx, x: number, z: number, yaw: number, deckY: number) {
  const { D, rng } = c;
  const F = new Frame(v3(x, deckY, z), yaw);
  for (let i = 0; i < 6; i++) {
    const posts = [-1, 1].map((s) => {
      const p = F.p(s * 0.9, 0, i * 1.2);
      const g = heightAt(p.x, p.z);
      const h = Math.max(0.3, deckY - g + 0.1);
      return D.add('wood', v3(p.x, g + h / 2 - 0.1, p.z), v3(0.22, h, 0.22), { color: 0x5a3e2a, grounded: true });
    });
    D.add('wood', F.p(0, 0.08, i * 1.2), v3(2.2, 0.16, 1.15), { quat: F.quat(), color: tint(0x9a7048, rng, 0.08), supports: posts, hp: 1 });
  }
}

// ---------------------------------------------------------------- outer-world pieces

/** Pine heavy with snow: dark needles with white caps on every tier. */
export function snowPine(c: Ctx, x: number, z: number, s: number) {
  const { D, rng } = c;
  const g = heightAt(x, z) - 0.15;
  const trunk = D.add('trunk', v3(x, g + 0.8 * s, z), v3(0.45 * s, 1.6 * s, 0.45 * s), { color: tint(0x4a3a30, rng), grounded: true });
  let prev = trunk;
  const col = [0x24493e, 0x2c5546, 0x1f4038][Math.floor(rng() * 3)];
  for (let k = 0; k < 4; k++) {
    const w = (3.3 - k * 0.7) * s;
    const y = g + (1.5 + k * 1.0 + 1.0) * s;
    prev = D.add('pine', v3(x, y, z), v3(w, 2.0 * s, w), { color: tint(col, rng, 0.08), supports: [prev], yaw: rng() * 6 });
    D.add('pine', v3(x, y + 0.42 * s, z), v3(w * 0.72, 1.25 * s, w * 0.72), { color: tint(0xeef4ff, rng, 0.04), supports: [prev], yaw: rng() * 6 });
  }
}

/** Leafless tree: a trunk and a few crooked branches (charred, frozen or twisted). */
export function deadTree(c: Ctx, x: number, z: number, s: number, color: number, glowTips?: THREE.Color) {
  const { D, rng } = c;
  const g = heightAt(x, z) - 0.15;
  const lean = new THREE.Quaternion().setFromEuler(new THREE.Euler((rng() - 0.5) * 0.25, rng() * 6, (rng() - 0.5) * 0.25));
  const t0 = D.add('trunk', v3(x, g + 1.1 * s, z), v3(0.5 * s, 2.2 * s, 0.5 * s), { color: tint(color, rng), grounded: true, quat: lean });
  const t1 = D.add('trunk', v3(x, g + 3.0 * s, z), v3(0.36 * s, 1.9 * s, 0.36 * s), { color: tint(color, rng), supports: [t0], quat: lean });
  const n = 3 + Math.floor(rng() * 3);
  for (let k = 0; k < n; k++) {
    const a = rng() * Math.PI * 2, tilt = 0.6 + rng() * 0.6, len = (1.2 + rng() * 1.1) * s;
    const q = new THREE.Quaternion().setFromAxisAngle(UP, a).multiply(new THREE.Quaternion().setFromAxisAngle(Z_AXIS, tilt));
    const dir = v3(0, 1, 0).applyQuaternion(q);
    const base = v3(x, g + (2.2 + rng() * 1.6) * s, z);
    const mid = base.clone().addScaledVector(dir, len / 2);
    const b = D.add('trunk', mid, v3(0.16 * s, len, 0.16 * s), { color: tint(color, rng), supports: [k % 2 ? t1 : t0], quat: q });
    if (glowTips && rng() < 0.7) {
      const tip = base.clone().addScaledVector(dir, len + 0.15 * s);
      D.add('orb', tip, v3(0.3 * s, 0.38 * s, 0.3 * s), { color: glowTips, supports: [b] });
    }
  }
}

/** A cluster of shards: ice (frost), obsidian (ember) or glowing crystal (abyss). */
export function spires(c: Ctx, x: number, z: number, s: number, kind: 'icecrystal' | 'obsidian' | 'crystal', color: THREE.ColorRepresentation) {
  const { D, rng } = c;
  const g = heightAt(x, z);
  const n = 3 + Math.floor(rng() * 4);
  for (let k = 0; k < n; k++) {
    const h = (k === 0 ? 3.2 : 1.2 + rng() * 2) * s;
    const w = (k === 0 ? 0.9 : 0.4 + rng() * 0.4) * s;
    const a = rng() * Math.PI * 2, off = k === 0 ? 0 : (0.6 + rng() * 0.8) * s;
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.cos(a) * (k === 0 ? 0.08 : 0.45), rng() * 3, Math.sin(a) * (k === 0 ? 0.08 : 0.45)));
    const col = new THREE.Color(color).multiplyScalar(0.85 + rng() * 0.3);
    D.add(kind, v3(x + Math.cos(a) * off, g + h * 0.42, z + Math.sin(a) * off), v3(w, h, w), { color: col, grounded: true, quat: q });
  }
}

/** Bleached ribcage of something huge. */
export function bones(c: Ctx, x: number, z: number, yaw: number, s: number, color = 0xd8ccb4) {
  const { D, rng } = c;
  const F = new Frame(v3(x, heightAt(x, z), z), yaw);
  const spineQ = F.quat(new THREE.Quaternion().setFromAxisAngle(X_AXIS, Math.PI / 2));
  const spine = D.add('bone', F.p(0, 0.35 * s, 0), v3(0.35 * s, 3.4 * s, 0.35 * s), { quat: spineQ, color: tint(color, rng), grounded: true });
  for (let i = 0; i < 5; i++) {
    for (const side of [-1, 1]) {
      const lz = -1.4 * s + i * 0.7 * s;
      const q = F.quat(new THREE.Quaternion().setFromAxisAngle(Z_AXIS, side * (0.5 + i * 0.04)));
      D.add('bone', F.p(side * 0.75 * s, 1.0 * s, lz), v3(0.16 * s, 1.9 * s, 0.16 * s), { quat: q, color: tint(color, rng), supports: [spine] });
    }
  }
  D.add('bone', F.p(0, 0.5 * s, 2.0 * s), v3(0.9 * s, 0.75 * s, 1.1 * s), { quat: F.quat(), color: tint(color, rng), grounded: true });
}

/** Tall dark monolith with glowing runes. */
export function obelisk(c: Ctx, x: number, z: number, s: number, stone: number, rune: THREE.Color) {
  const { D, rng } = c;
  const g = heightAt(x, z) - 0.3;
  const yaw = rng() * Math.PI;
  let prev = -1;
  for (let k = 0; k < 4; k++) {
    const w = (1.4 - k * 0.22) * s;
    const id = D.add('stone', v3(x, g + (0.9 + k * 1.75) * s, z), v3(w, 1.75 * s, w * 0.8), { yaw, color: tint(stone, rng, 0.05), supports: prev >= 0 ? [prev] : undefined, grounded: k === 0 });
    const F = new Frame(v3(x, g + (0.9 + k * 1.75) * s, z), yaw);
    D.add('glow', F.p(0, 0, (w * 0.8) / 2 + 0.02), v3(0.14 * s, 1.2 * s, 0.05), { quat: F.quat(), color: rune, supports: [id] });
    prev = id;
  }
  D.add('cone', v3(x, g + (0.9 + 4 * 1.75) * s, z), v3(0.9 * s, 1.2 * s, 0.9 * s), { yaw, color: tint(stone, rng), supports: [prev] });
}

/** A mushroom the size of a tree. */
export function giantMushroom(c: Ctx, x: number, z: number, s: number, cap: THREE.ColorRepresentation, glowing = false) {
  const { D, rng } = c;
  const g = heightAt(x, z) - 0.1;
  const h = (2.4 + rng() * 1.6) * s;
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler((rng() - 0.5) * 0.3, 0, (rng() - 0.5) * 0.3));
  const stem = D.add('trunk', v3(x, g + h / 2, z), v3(0.5 * s, h, 0.5 * s), { color: tint(0xe8dcc8, rng, 0.05), grounded: true, quat: q });
  const top = v3(0, h / 2, 0).applyQuaternion(q).add(v3(x, g + h / 2, z));
  const w = (2.6 + rng() * 1.4) * s;
  D.add(glowing ? 'glowcap' : 'mushcap', top.clone().setY(top.y + 0.35 * s), v3(w, w * 0.55, w), { color: cap, supports: [stem], quat: q });
}

/** A ring of standing stones (some fallen), some topped by lintels. */
export function standingStones(c: Ctx, x: number, z: number, r: number, color: number) {
  const { D, rng } = c;
  const n = 9;
  const ids: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
    const g = heightAt(px, pz) - 0.3;
    if (rng() < 0.18) {
      D.add('stone', v3(px, g + 0.6, pz), v3(1.1, 1.0, 2.8), { yaw: rng() * 3, color: tint(color, rng, 0.08), grounded: true });
      ids.push(-1);
      continue;
    }
    const h = 3.2 + rng() * 1.2;
    ids.push(D.add('stone', v3(px, g + h / 2, pz), v3(1.2, h, 0.8), { yaw: Math.PI / 2 - a, color: tint(color, rng, 0.08), grounded: true }));
  }
  for (let i = 0; i < n; i += 2) {
    const a = ids[i], b = ids[(i + 1) % n];
    if (a < 0 || b < 0) continue;
    const pa = D.pieces[a], pb = D.pieces[b];
    const top = Math.min(pa.max.y, pb.max.y);
    const mid = pa.pos.clone().add(pb.pos).multiplyScalar(0.5);
    D.add('stone', v3(mid.x, top + 0.35, mid.z), v3(pa.pos.distanceTo(pb.pos) + 1.2, 0.7, 0.9), {
      yaw: Math.atan2(-(pb.pos.z - pa.pos.z), pb.pos.x - pa.pos.x), color: tint(color, rng, 0.08), supports: [a, b],
    });
  }
}

/** Crumbling stretch of wall with a ragged top. */
export function brokenWall(c: Ctx, x: number, z: number, yaw: number, len: number, color: number, maxRows = 5) {
  const { D, rng } = c;
  const F = new Frame(v3(x, 0, z), yaw);
  const n = Math.max(2, Math.round(len / 1.3));
  for (let i = 0; i < n; i++) {
    const lx = -len / 2 + (i + 0.5) * (len / n);
    const p = F.p(lx, 0, 0);
    const g = heightAt(p.x, p.z) - 0.3;
    const rows = 1 + Math.floor(rng() * maxRows * (0.5 + 0.5 * Math.sin((i / n) * Math.PI)));
    for (let k = 0; k < rows; k++) {
      D.add('stone', v3(p.x, g + 0.45 + k * 0.85, p.z), v3(len / n + 0.04, 0.85, 0.9), { yaw: yaw + (rng() - 0.5) * 0.06, color: tint(color, rng, 0.1) });
    }
  }
}

/** Unbreakable post/block: gives the shop and portal gates a solid body you can't walk through. */
export const SOLID_HP = 1e9;
