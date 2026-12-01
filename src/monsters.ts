import * as THREE from 'three';
import type { SkinId } from './biomes';
import type { DamageType, EnemyKind } from './enemies';

/**
 * How each monster looks and what it resists. Every outer world dresses the three monster
 * archetypes (walker / floater / brute) in its own skins.
 */
export interface SkinInfo {
  name: string;
  /** Damage taken multiplier per damage type (0.5 = half damage, 1.6 = weak to it). */
  resist: Partial<Record<DamageType, number>>;
  noFreeze?: boolean;
  noBurn?: boolean;
  /** Colour of the death burst and spawn swirl. */
  burst: number;
  spawn: number;
}

export const SKINS: Record<SkinId, SkinInfo> = {
  gloomling: { name: 'Gloomling', resist: {}, burst: 0xc26bff, spawn: 0xb04dff },
  wisp: { name: 'Wisp', resist: {}, burst: 0x6ff7d0, spawn: 0x6ff7d0 },
  brute: { name: 'Brute', resist: {}, burst: 0xff5bd6, spawn: 0xb04dff },
  frostling: { name: 'Frostling', resist: { ice: 0.35, fire: 1.6 }, noFreeze: true, burst: 0xbff0ff, spawn: 0x9fe6ff },
  icewraith: { name: 'Ice Wraith', resist: { ice: 0.3, fire: 1.6, lightning: 1.3 }, noFreeze: true, burst: 0x9fe6ff, spawn: 0x9fe6ff },
  yeti: { name: 'Yeti', resist: { ice: 0.4, fire: 1.5 }, noFreeze: true, burst: 0xe6f8ff, spawn: 0x9fe6ff },
  magmaslime: { name: 'Magma Slime', resist: { fire: 0.2, water: 1.7, ice: 1.5 }, noBurn: true, burst: 0xff8a2a, spawn: 0xff6a1a },
  emberwisp: { name: 'Ember Wisp', resist: { fire: 0.1, water: 1.8, wind: 0.7 }, noBurn: true, burst: 0xffb03a, spawn: 0xff6a1a },
  golem: { name: 'Obsidian Golem', resist: { fire: 0.3, physical: 0.7, water: 1.5, ice: 1.4 }, noBurn: true, burst: 0xff6a1a, spawn: 0xff4a0a },
  shade: { name: 'Shade', resist: { wind: 0.6, lightning: 1.4 }, burst: 0x9a6aff, spawn: 0x6a2aff },
  watcher: { name: 'Watcher', resist: { physical: 0.6, fire: 1.2 }, burst: 0xd08bff, spawn: 0x8a3aff },
  demon: { name: 'Abyssal Demon', resist: { fire: 0.5, lightning: 1.3, ice: 1.2 }, noBurn: true, burst: 0xff3a5a, spawn: 0xff2a4a },
};

export interface Look {
  /** Moves/squashes as one; the main material tints for status effects. */
  body: THREE.Object3D;
  mat: THREE.MeshStandardMaterial;
  /** Height of the body's centre above the feet. */
  bodyY: number;
  /** Extra animation (limbs, tentacles, wings…). `move` is 0..1 walking strength. */
  animate(t: number, move: number): void;
  dispose(): void;
}

// ---------------------------------------------------------------- shape helpers
function hash3(x: number, y: number, z: number) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}
function vnoise(x: number, y: number, z: number) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  const c = (dx: number, dy: number, dz: number) => hash3(xi + dx, yi + dy, zi + dz);
  return l(
    l(l(c(0, 0, 0), c(1, 0, 0), u), l(c(0, 1, 0), c(1, 1, 0), u), v),
    l(l(c(0, 0, 1), c(1, 0, 1), u), l(c(0, 1, 1), c(1, 1, 1), u), v),
    w,
  ) * 2 - 1;
}
/** A smooth lumpy sphere (organic body), optional furry/spiky roughness. */
function blobGeo(r: number, lump: number, freq: number, seed: number, segs = 40, spike = 0, squash = 1) {
  const g = new THREE.SphereGeometry(r, segs, Math.round(segs * 0.75));
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = v.clone().normalize();
    let d = vnoise(n.x * freq + seed, n.y * freq, n.z * freq) * lump + vnoise(n.x * freq * 3 + seed, n.y * freq * 3, n.z * freq * 3) * lump * 0.3;
    if (spike) d += Math.pow(Math.max(0, vnoise(n.x * 14 + seed, n.y * 14, n.z * 14)), 2) * spike;
    v.addScaledVector(n, d);
    v.y *= squash;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}
const cache = new Map<string, THREE.BufferGeometry>();
function geo(key: string, make: () => THREE.BufferGeometry) {
  let g = cache.get(key);
  if (!g) cache.set(key, (g = make()));
  return g;
}
const hdr = (r: number, g: number, b: number) => new THREE.Color(r, g, b);

/**
 * Patterned skin: dark cracks/veins glowing (`glow`), mottled spots, or fur streaks,
 * computed in the shader from the body's own position so every monster is detailed up close.
 */
function skinMaterial(o: { color: number; emissive?: number; roughness?: number; metalness?: number; glow?: THREE.Color; glowScale?: number; spots?: number; fur?: number; transparent?: boolean; opacity?: number; flat?: boolean }) {
  const mat = new THREE.MeshStandardMaterial({
    color: o.color, emissive: o.emissive ?? 0x000000, roughness: o.roughness ?? 0.6, metalness: o.metalness ?? 0,
    transparent: o.transparent, opacity: o.opacity ?? 1, flatShading: o.flat,
  });
  const glow = o.glow ?? new THREE.Color(0, 0, 0);
  const uniforms = { uTime: { value: Math.random() * 10 }, uGlow: { value: glow } };
  mat.userData.uniforms = uniforms;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSkinPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSkinPos = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uTime;
        uniform vec3 uGlow;
        varying vec3 vSkinPos;
        float mHash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
        float mNoise(vec3 p) {
          vec3 i = floor(p), f = fract(p);
          vec3 u = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(mHash(i), mHash(i + vec3(1,0,0)), u.x), mix(mHash(i + vec3(0,1,0)), mHash(i + vec3(1,1,0)), u.x), u.y),
                     mix(mix(mHash(i + vec3(0,0,1)), mHash(i + vec3(1,0,1)), u.x), mix(mHash(i + vec3(0,1,1)), mHash(i + vec3(1,1,1)), u.x), u.y), u.z);
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float sk1 = mNoise(vSkinPos * ${(o.glowScale ?? 4).toFixed(2)});
        float sk2 = mNoise(vSkinPos * ${((o.glowScale ?? 4) * 2.3).toFixed(2)} + 7.0);
        float crack = smoothstep(0.06, 0.0, abs(sk1 - 0.5)) + smoothstep(0.05, 0.0, abs(sk2 - 0.5)) * 0.6;
        ${o.spots ? `diffuseColor.rgb *= 1.0 - smoothstep(0.55, 0.7, mNoise(vSkinPos * 6.0 + 3.0)) * ${o.spots.toFixed(2)};` : ''}
        ${o.fur ? `float furN = mNoise(vec3(vSkinPos.x * 40.0, vSkinPos.y * 6.0, vSkinPos.z * 40.0));
        diffuseColor.rgb *= 1.0 - ${o.fur.toFixed(2)} + ${o.fur.toFixed(2)} * (0.55 + furN * 0.7);` : ''}
        diffuseColor.rgb *= 1.0 - min(crack, 1.0) * ${o.glow ? '0.8' : '0.0'};`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += uGlow * min(crack, 1.2) * (0.75 + 0.25 * sin(uTime * 3.0 + vSkinPos.y * 4.0));`);
  };
  mat.customProgramCacheKey = () => `skin-${o.spots ?? 0}-${o.fur ?? 0}-${o.glow ? 1 : 0}-${o.glowScale ?? 4}`;
  return mat;
}

const eyeMats = new Map<string, THREE.MeshBasicMaterial>();
const eyeMat = (c: THREE.ColorRepresentation) => {
  const k = new THREE.Color(c).toArray().join(',');
  let m = eyeMats.get(k);
  if (!m) eyeMats.set(k, (m = new THREE.MeshBasicMaterial({ color: c })));
  return m;
};
function eyes(parent: THREE.Object3D, color: THREE.Color, positions: [number, number, number][], size: number, pupil = true) {
  const white = eyeMat(color);
  const dark = eyeMat(0x0a0208);
  const eg = geo(`eye${size}`, () => new THREE.SphereGeometry(size, 14, 10));
  const pg = geo(`pupil${size}`, () => new THREE.SphereGeometry(size * 0.45, 10, 8));
  for (const [x, y, z] of positions) {
    const e = new THREE.Mesh(eg, white);
    e.position.set(x, y, z);
    parent.add(e);
    if (pupil) {
      const p = new THREE.Mesh(pg, dark);
      p.position.set(x * 1.02, y, z + size * 0.7);
      parent.add(p);
    }
  }
}

function horns(parent: THREE.Object3D, mat: THREE.Material, at: [number, number, number], len: number, curl: number) {
  for (const sx of [-1, 1]) {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(sx * len * 0.35, len * 0.45, -len * 0.05),
      new THREE.Vector3(sx * len * (0.55 + curl * 0.2), len * 0.75, -len * 0.25 * curl),
      new THREE.Vector3(sx * len * (0.45 + curl * 0.4), len * (0.95 - curl * 0.25), -len * 0.5 * curl),
    ]);
    const g = geo(`horn${len}-${curl}-${sx}`, () => {
      const g = new THREE.TubeGeometry(curve, 16, len * 0.13, 10, false);
      // Taper to a point
      const p = g.getAttribute('position') as THREE.BufferAttribute;
      const tube = curve.getSpacedPoints(16);
      for (let i = 0; i < p.count; i++) {
        const seg = Math.floor(i / 11);
        const k = 1 - Math.min(1, seg / 16) * 0.92;
        const c = tube[Math.min(16, seg)];
        p.setXYZ(i, c.x + (p.getX(i) - c.x) * k, c.y + (p.getY(i) - c.y) * k, c.z + (p.getZ(i) - c.z) * k);
      }
      g.computeVertexNormals();
      return g;
    });
    const m = new THREE.Mesh(g, mat);
    m.position.set(sx * at[0], at[1], at[2]);
    m.castShadow = true;
    parent.add(m);
  }
}

function limb(mat: THREE.Material, len: number, r0: number, r1: number) {
  // A muscular arm: bulging upper arm, narrower elbow, thick forearm, hanging down from the shoulder
  const g = geo(`limb${len}-${r0}-${r1}`, () => {
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i <= 16; i++) {
      const t = i / 16;
      const bulge = Math.sin(t * Math.PI) * 0.35 + Math.sin(t * Math.PI * 2.2 + 0.3) * 0.12;
      const r = (r1 + (r0 - r1) * t) * (0.85 + bulge) * (t < 0.04 || t > 0.96 ? 0.6 : 1);
      pts.push(new THREE.Vector2(Math.max(0.01, r), -t * len));
    }
    const lg = new THREE.LatheGeometry(pts, 14);
    lg.computeVertexNormals();
    return lg;
  });
  const m = new THREE.Mesh(g, mat);
  m.castShadow = true;
  return m;
}

// ---------------------------------------------------------------- the looks
export function buildLook(skin: SkinId, kind: EnemyKind): Look {
  const body = new THREE.Group();
  const extra: THREE.Material[] = [];
  const own: THREE.BufferGeometry[] = [];
  let mat: THREE.MeshStandardMaterial;
  let bodyY = 0.72;
  let animate: (t: number, move: number) => void = () => {};
  const M = <T extends THREE.Material>(m: T) => (extra.push(m), m);
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material, shadow = true) => {
    const x = new THREE.Mesh(g, m);
    x.castShadow = shadow;
    return x;
  };

  switch (skin) {
    case 'gloomling': {
      mat = skinMaterial({ color: 0x51307a, emissive: 0x1a0830, roughness: 0.35, spots: 0.35, glow: hdr(0.7, 0.2, 1.2), glowScale: 3 });
      body.add(mesh(geo('gloom', () => blobGeo(0.75, 0.1, 1.6, 1, 40, 0, 0.92)), mat));
      eyes(body, hdr(4, 0.9, 2.8), [[-0.25, 0.15, 0.6], [0.25, 0.15, 0.6]], 0.11);
      const mouth = mesh(geo('mouth', () => new THREE.TorusGeometry(0.18, 0.035, 6, 16, Math.PI)), M(new THREE.MeshBasicMaterial({ color: 0x14041e })), false);
      mouth.position.set(0, -0.12, 0.66);
      mouth.rotation.z = Math.PI;
      body.add(mouth);
      horns(body, M(new THREE.MeshStandardMaterial({ color: 0xe8dcc8, roughness: 0.5 })), [0.28, 0.52, 0.0], 0.38, 0.3);
      break;
    }
    case 'brute': {
      mat = skinMaterial({ color: 0x35204f, emissive: 0x140622, roughness: 0.45, spots: 0.4, glow: hdr(1.2, 0.2, 0.9), glowScale: 2.5 });
      body.add(mesh(geo('brute', () => blobGeo(0.78, 0.13, 1.3, 2, 44, 0, 0.95)), mat));
      eyes(body, hdr(4, 0.6, 1.6), [[-0.24, 0.2, 0.62], [0.24, 0.2, 0.62]], 0.1);
      const bone = M(new THREE.MeshStandardMaterial({ color: 0xe8dcc8, roughness: 0.45 }));
      horns(body, bone, [0.35, 0.55, 0.05], 0.7, 0.9);
      // Teeth
      for (let i = 0; i < 4; i++) {
        const t = mesh(geo('tooth', () => new THREE.ConeGeometry(0.05, 0.16, 6)), bone, false);
        t.position.set(-0.18 + i * 0.12, -0.18, 0.7);
        t.rotation.x = Math.PI;
        body.add(t);
      }
      const arms = [-1, 1].map((sx) => {
        const a = limb(mat, 0.75, 0.13, 0.2);
        a.position.set(sx * 0.72, 0.15, 0.1);
        const fist = mesh(geo('fist', () => blobGeo(0.24, 0.05, 2, 9, 16)), mat);
        fist.position.y = -0.8;
        a.add(fist);
        body.add(a);
        return a;
      });
      animate = (t, mv) => arms.forEach((a, i) => (a.rotation.x = Math.sin(t * 6 + i * Math.PI) * 0.7 * mv - 0.2));
      break;
    }
    case 'wisp': {
      mat = new THREE.MeshStandardMaterial({ color: 0x1f3f52, emissive: 0x0a2a2a, roughness: 0.2, metalness: 0.2, flatShading: true, transparent: true, opacity: 0.55 });
      body.add(mesh(geo('wispShell', () => new THREE.IcosahedronGeometry(0.55, 1)), mat, false));
      body.add(mesh(geo('wispCore', () => new THREE.IcosahedronGeometry(0.26, 2)), M(new THREE.MeshBasicMaterial({ color: hdr(0.5, 3.2, 2.2) })), false));
      const ring = mesh(geo('wispRing', () => new THREE.TorusGeometry(0.72, 0.02, 6, 40)), M(new THREE.MeshBasicMaterial({ color: hdr(0.4, 2.4, 1.8) })), false);
      body.add(ring);
      bodyY = 0;
      animate = (t) => ring.rotation.set(t * 1.3, t * 0.9, 0);
      break;
    }
    case 'frostling': {
      mat = skinMaterial({ color: 0xdfeefa, emissive: 0x0a1a2a, roughness: 0.85, fur: 0.45 });
      body.add(mesh(geo('frostBody', () => blobGeo(0.75, 0.07, 1.6, 4, 44, 0.12, 0.95)), mat));
      const ice = M(new THREE.MeshStandardMaterial({ color: 0x9fdcff, roughness: 0.08, metalness: 0.1, flatShading: true, emissive: 0x0a3a5a, envMapIntensity: 2 }));
      // Icicle spikes along the back
      for (let i = 0; i < 7; i++) {
        const a = -0.9 + i * 0.3;
        const sp = mesh(geo('icicle', () => new THREE.ConeGeometry(0.09, 0.5, 6)), ice);
        sp.position.set(Math.sin(a) * 0.3, 0.55 + Math.cos(a) * 0.12, -0.3 - Math.cos(a) * 0.25);
        sp.rotation.set(-0.7, 0, -a * 0.6);
        sp.scale.setScalar(0.8 + Math.abs(Math.sin(i * 7.1)) * 0.6);
        body.add(sp);
      }
      const face = mesh(geo('frostFace', () => new THREE.SphereGeometry(0.34, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.6)), M(new THREE.MeshStandardMaterial({ color: 0x3a5a8a, roughness: 0.6 })));
      face.position.set(0, 0.0, 0.5);
      face.rotation.x = Math.PI / 2;
      body.add(face);
      eyes(body, hdr(0.6, 2.6, 3.6), [[-0.13, 0.08, 0.78], [0.13, 0.08, 0.78]], 0.07, false);
      break;
    }
    case 'icewraith': {
      mat = new THREE.MeshStandardMaterial({ color: 0xbfe8ff, emissive: 0x1a4a6a, roughness: 0.05, metalness: 0.15, flatShading: true, transparent: true, opacity: 0.75, envMapIntensity: 2.4 });
      const shards: THREE.Mesh[] = [];
      const sg = geo('wraithShard', () => new THREE.OctahedronGeometry(0.18, 0).scale(0.6, 2.2, 0.6));
      for (let i = 0; i < 9; i++) {
        const s = mesh(sg, mat, false);
        const a = (i / 9) * Math.PI * 2;
        s.position.set(Math.cos(a) * 0.45, Math.sin(i * 2.3) * 0.2, Math.sin(a) * 0.45);
        s.lookAt(0, 0, 0);
        s.rotateX(Math.PI / 2);
        body.add(s);
        shards.push(s);
      }
      body.add(mesh(geo('wraithCore', () => new THREE.IcosahedronGeometry(0.24, 2)), M(new THREE.MeshBasicMaterial({ color: hdr(1.6, 2.8, 3.6) })), false));
      // A ghostly hood above the core
      const hood = mesh(geo('wraithHood', () => new THREE.ConeGeometry(0.42, 0.9, 16, 3, true).translate(0, 0.35, 0)), M(new THREE.MeshStandardMaterial({ color: 0xdff4ff, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false, emissive: 0x1a3a5a })), false);
      body.add(hood);
      bodyY = 0;
      animate = (t) => shards.forEach((s, i) => (s.position.y = Math.sin(t * 2 + i * 1.7) * 0.22));
      break;
    }
    case 'yeti': {
      mat = skinMaterial({ color: 0xeef2f6, emissive: 0x0a1018, roughness: 0.95, fur: 0.55 });
      body.add(mesh(geo('yetiBody', () => blobGeo(0.8, 0.06, 1.4, 5, 48, 0.16, 1.05)), mat));
      const face = mesh(geo('yetiFace', () => blobGeo(0.36, 0.03, 2, 6, 24, 0, 0.85)), M(new THREE.MeshStandardMaterial({ color: 0x4a6a9a, roughness: 0.7 })));
      face.position.set(0, 0.2, 0.55);
      body.add(face);
      eyes(body, hdr(0.6, 2.4, 3.8), [[-0.13, 0.28, 0.86], [0.13, 0.28, 0.86]], 0.06, false);
      horns(body, M(new THREE.MeshStandardMaterial({ color: 0x8a8070, roughness: 0.6 })), [0.42, 0.55, -0.05], 0.75, 1.1);
      const arms = [-1, 1].map((sx) => {
        const a = limb(mat, 0.95, 0.16, 0.24);
        a.position.set(sx * 0.75, 0.25, 0.05);
        const hand = mesh(geo('yetiHand', () => blobGeo(0.25, 0.04, 2, 10, 16)), M(new THREE.MeshStandardMaterial({ color: 0x4a6a9a, roughness: 0.7 })));
        hand.position.y = -1.0;
        a.add(hand);
        body.add(a);
        return a;
      });
      animate = (t, mv) => arms.forEach((a, i) => (a.rotation.x = Math.sin(t * 5 + i * Math.PI) * 0.8 * mv - 0.15));
      break;
    }
    case 'magmaslime': {
      mat = skinMaterial({ color: 0x2a1a16, emissive: 0x000000, roughness: 0.75, glow: hdr(3.2, 0.9, 0.12), glowScale: 3.6, flat: false });
      body.add(mesh(geo('magma', () => blobGeo(0.76, 0.14, 1.8, 7, 40, 0.05, 0.85)), mat));
      eyes(body, hdr(4, 2.6, 0.5), [[-0.22, 0.12, 0.6], [0.22, 0.12, 0.6]], 0.09, false);
      // A molten core shows through a gash of a mouth
      const mouth = mesh(geo('magmaMouth', () => new THREE.SphereGeometry(0.2, 16, 8).scale(1.6, 0.35, 0.6)), M(new THREE.MeshBasicMaterial({ color: hdr(3.8, 1.3, 0.2) })), false);
      mouth.position.set(0, -0.18, 0.6);
      body.add(mouth);
      break;
    }
    case 'emberwisp': {
      mat = new THREE.MeshStandardMaterial({ color: 0x3a1a10, emissive: 0x5a1a04, roughness: 0.8, flatShading: true });
      body.add(mesh(geo('emberCore', () => new THREE.IcosahedronGeometry(0.3, 2)), M(new THREE.MeshBasicMaterial({ color: hdr(4, 1.8, 0.4) })), false));
      const rocks: THREE.Mesh[] = [];
      for (let i = 0; i < 6; i++) {
        const r = mesh(geo('emberRock', () => new THREE.DodecahedronGeometry(0.13, 0)), mat, false);
        body.add(r);
        rocks.push(r);
      }
      bodyY = 0;
      animate = (t) => rocks.forEach((r, i) => {
        const a = t * 2.2 + (i / 6) * Math.PI * 2;
        r.position.set(Math.cos(a) * 0.6, Math.sin(t * 3 + i) * 0.25, Math.sin(a) * 0.6);
        r.rotation.set(t * 2 + i, t * 3, 0);
      });
      break;
    }
    case 'golem': {
      mat = skinMaterial({ color: 0x1e1a1e, emissive: 0x000000, roughness: 0.35, metalness: 0.3, glow: hdr(3.4, 1.0, 0.15), glowScale: 2.2, flat: true });
      const rockG = geo('golemRock', () => blobGeo(0.5, 0.12, 1.2, 8, 10, 0, 1));
      const torso = mesh(rockG, mat);
      torso.scale.set(1.55, 1.4, 1.25);
      const head = mesh(rockG, mat);
      head.scale.setScalar(0.62);
      head.position.set(0, 0.82, 0.18);
      body.add(torso, head);
      eyes(body, hdr(4, 1.6, 0.2), [[-0.12, 0.88, 0.48], [0.12, 0.88, 0.48]], 0.06, false);
      const arms = [-1, 1].map((sx) => {
        const a = new THREE.Group();
        a.position.set(sx * 0.82, 0.35, 0);
        for (let k = 0; k < 3; k++) {
          const seg = mesh(rockG, mat);
          seg.scale.setScalar(0.42 - k * 0.04);
          seg.position.y = -0.3 - k * 0.36;
          a.add(seg);
        }
        body.add(a);
        return a;
      });
      animate = (t, mv) => arms.forEach((a, i) => (a.rotation.x = Math.sin(t * 4.5 + i * Math.PI) * 0.6 * mv - 0.1));
      break;
    }
    case 'shade': {
      mat = new THREE.MeshStandardMaterial({ color: 0x0c0814, emissive: 0x0a0418, roughness: 0.9, transparent: true, opacity: 0.88 });
      body.add(mesh(geo('shadeBody', () => blobGeo(0.75, 0.18, 2.2, 11, 40, 0.2, 1.05)), mat));
      const ring: [number, number, number][] = [];
      for (let i = 0; i < 7; i++) {
        const a = -0.7 + (i / 6) * 1.4;
        ring.push([Math.sin(a) * 0.5, 0.05 + Math.sin(i * 2.7) * 0.18, Math.cos(a) * 0.55]);
      }
      eyes(body, hdr(3.2, 1.0, 4.0), ring, 0.055, false);
      break;
    }
    case 'watcher': {
      mat = skinMaterial({ color: 0xe8e0e6, emissive: 0x1a0a14, roughness: 0.25, spots: 0.25, glow: hdr(1.2, 0.1, 0.4), glowScale: 5 });
      body.add(mesh(geo('eyeball', () => new THREE.SphereGeometry(0.55, 40, 30)), mat, false));
      // Iris and pupil are caps lying on the eyeball's surface
      const iris = mesh(geo('iris', () => new THREE.SphereGeometry(0.556, 40, 10, 0, Math.PI * 2, 0, 0.52)), M(new THREE.MeshBasicMaterial({ color: hdr(1.1, 0.3, 2.2) })), false);
      iris.rotation.x = Math.PI / 2;
      const ring = mesh(geo('irisRing', () => new THREE.SphereGeometry(0.5575, 40, 4, 0, Math.PI * 2, 0.47, 0.06)), M(new THREE.MeshBasicMaterial({ color: 0x1a0420 })), false);
      ring.rotation.x = Math.PI / 2;
      const pupil = mesh(geo('pupilW', () => new THREE.SphereGeometry(0.559, 32, 6, 0, Math.PI * 2, 0, 0.24)), M(new THREE.MeshBasicMaterial({ color: 0x020004 })), false);
      pupil.rotation.x = Math.PI / 2;
      body.add(ring);
      body.add(iris, pupil);
      const tentMat = M(new THREE.MeshStandardMaterial({ color: 0x3a1a4a, roughness: 0.5, emissive: 0x14041e }));
      const tents: THREE.Mesh[] = [];
      for (let i = 0; i < 8; i++) {
        const t = mesh(geo('tentacle', () => new THREE.ConeGeometry(0.08, 0.9, 8, 6).translate(0, -0.45, 0)), tentMat, false);
        const a = (i / 8) * Math.PI * 2;
        t.position.set(Math.cos(a) * 0.38, -0.25, Math.sin(a) * 0.38 - 0.1);
        body.add(t);
        tents.push(t);
      }
      bodyY = 0;
      animate = (t) => tents.forEach((x, i) => x.rotation.set(Math.sin(t * 3 + i) * 0.5 + 0.3, 0, Math.cos(t * 2.4 + i * 1.3) * 0.5));
      break;
    }
    case 'demon': {
      mat = skinMaterial({ color: 0x3a0c10, emissive: 0x100204, roughness: 0.4, glow: hdr(3.6, 0.5, 0.25), glowScale: 2.8 });
      body.add(mesh(geo('demonBody', () => blobGeo(0.8, 0.1, 1.5, 12, 48, 0.04, 1.05)), mat));
      const black = M(new THREE.MeshStandardMaterial({ color: 0x0c0808, roughness: 0.25, metalness: 0.4 }));
      horns(body, black, [0.38, 0.6, 0.0], 0.95, 0.7);
      eyes(body, hdr(4, 2.4, 0.4), [[-0.24, 0.22, 0.66], [0.24, 0.22, 0.66]], 0.085, false);
      // Leathery wings
      const wingMat = M(new THREE.MeshStandardMaterial({ color: 0x1e0a0e, roughness: 0.7, side: THREE.DoubleSide, emissive: 0x200406 }));
      const wg = geo('wing', () => {
        const s = new THREE.Shape();
        s.moveTo(0, 0);
        s.lineTo(1.4, 0.7);
        s.lineTo(1.25, 0.1);
        s.lineTo(1.0, -0.15);
        s.lineTo(0.7, -0.05);
        s.lineTo(0.45, -0.3);
        s.lineTo(0.2, -0.15);
        s.lineTo(0, 0);
        return new THREE.ShapeGeometry(s);
      });
      const wings = [-1, 1].map((sx) => {
        const w = mesh(wg, wingMat);
        w.position.set(sx * 0.35, 0.35, -0.45);
        w.scale.set(sx, 1, 1);
        body.add(w);
        return w;
      });
      const arms = [-1, 1].map((sx) => {
        const a = limb(mat, 0.85, 0.12, 0.2);
        a.position.set(sx * 0.74, 0.2, 0.1);
        const claw = mesh(geo('claw', () => new THREE.ConeGeometry(0.15, 0.4, 6).rotateX(Math.PI)), black);
        claw.position.y = -0.95;
        a.add(claw);
        body.add(a);
        return a;
      });
      animate = (t, mv) => {
        wings.forEach((w, i) => (w.rotation.y = (i ? -1 : 1) * (0.5 + Math.sin(t * 3) * 0.35)));
        arms.forEach((a, i) => (a.rotation.x = Math.sin(t * 5.5 + i * Math.PI) * 0.7 * mv - 0.25));
      };
      break;
    }
  }
  body.traverse((o) => {
    if ((o as THREE.Mesh).isMesh && skin !== 'wisp' && skin !== 'icewraith' && skin !== 'emberwisp' && skin !== 'watcher') o.castShadow = true;
  });
  return {
    body,
    mat: mat!,
    bodyY,
    animate,
    dispose() {
      mat.dispose();
      for (const m of extra) m.dispose();
      for (const g of own) g.dispose();
    },
  };
}

/** Compile every monster's shaders up front (no hitch when a new kind first appears). */
export function monsterWarmup(skins: SkinId[]): THREE.Object3D[] {
  const out: THREE.Object3D[] = [];
  for (const s of skins) {
    const look = buildLook(s, 'blob');
    look.body.traverse((o) => (o.frustumCulled = false));
    out.push(look.body);
  }
  return out;
}

