import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { heightAt, WATER_LEVEL } from './terrain';

/**
 * Building blocks for fancy spell effects:
 *  - Ribbon: glowing streaks that follow projectiles (and thick lightning bolts)
 *  - glow halos, shockwave rings
 *  - ground marks that hug the terrain: frost, scorch, water ripples
 *  - real-looking ice: crystal shapes and a frosty material that glows at the edges
 *  - flying ice shards (shatter debris)
 */

const rnd = (a: number, b: number) => a + Math.random() * (b - a);

// ---------------------------------------------------------------- textures
function canvas(size: number, draw: (g: CanvasRenderingContext2D, s: number) => void, color = true) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(c);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Soft round glow (for halos). */
export const glowTex = canvas(128, (g, s) => {
  const grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.18, 'rgba(255,255,255,0.75)');
  grd.addColorStop(0.45, 'rgba(255,255,255,0.18)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, s, s);
});

/** A thin bright ring that fades on both sides (shockwaves). */
const ringTex = canvas(256, (g, s) => {
  const grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  grd.addColorStop(0, 'rgba(255,255,255,0)');
  grd.addColorStop(0.72, 'rgba(255,255,255,0.05)');
  grd.addColorStop(0.9, 'rgba(255,255,255,1)');
  grd.addColorStop(0.97, 'rgba(255,255,255,0.25)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, s, s);
});

/** Feathery frost: ice crystals branching out from the middle, with a ragged edge. */
const frostTex = canvas(512, (g, s) => {
  const c = s / 2;
  g.clearRect(0, 0, s, s);
  // Hazy icy film, thicker toward the centre, ragged edge
  for (let i = 0; i < 900; i++) {
    const a = Math.random() * Math.PI * 2, d = Math.pow(Math.random(), 0.7) * c * 0.95;
    const r = rnd(6, 26) * (1 - d / c) + 3;
    const grd = g.createRadialGradient(c + Math.cos(a) * d, c + Math.sin(a) * d, 0, c + Math.cos(a) * d, c + Math.sin(a) * d, r);
    grd.addColorStop(0, `rgba(225,245,255,${0.16 * (1 - d / c) + 0.03})`);
    grd.addColorStop(1, 'rgba(225,245,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, s, s);
  }
  // Frost "ferns": a main stem with little side branches, like frost on a window
  const branch = (x: number, y: number, ang: number, len: number, w: number, depth: number) => {
    let px = x, py = y;
    const steps = Math.max(3, Math.round(len / 7));
    for (let i = 0; i < steps; i++) {
      const nx = px + Math.cos(ang) * (len / steps), ny = py + Math.sin(ang) * (len / steps);
      g.strokeStyle = `rgba(245,252,255,${0.55 - depth * 0.12})`;
      g.lineWidth = w * (1 - i / steps) + 0.4;
      g.beginPath();
      g.moveTo(px, py);
      g.lineTo(nx, ny);
      g.stroke();
      if (depth < 2 && i > 0 && Math.random() < 0.55) {
        const side = Math.random() < 0.5 ? -1 : 1;
        branch(nx, ny, ang + side * rnd(0.6, 1.1), len * rnd(0.22, 0.4) * (1 - i / steps), w * 0.6, depth + 1);
      }
      ang += rnd(-0.12, 0.12);
      px = nx;
      py = ny;
    }
  };
  for (let i = 0; i < 34; i++) {
    const a = (i / 34) * Math.PI * 2 + rnd(-0.08, 0.08);
    const start = rnd(4, 40);
    branch(c + Math.cos(a) * start, c + Math.sin(a) * start, a, rnd(c * 0.55, c * 0.92) - start, rnd(1.6, 3.2), 0);
  }
  // Glittering specks
  for (let i = 0; i < 500; i++) {
    const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * c * 0.9;
    g.fillStyle = `rgba(255,255,255,${rnd(0.3, 0.9)})`;
    g.fillRect(c + Math.cos(a) * d, c + Math.sin(a) * d, rnd(1, 2.5), rnd(1, 2.5));
  }
});

/** Burnt ground: blotchy black-brown, darker in the middle, with radial blast streaks. */
const scorchTex = canvas(256, (g, s) => {
  const c = s / 2;
  for (let i = 0; i < 260; i++) {
    const a = Math.random() * Math.PI * 2, d = Math.pow(Math.random(), 0.8) * c * 0.8;
    const r = rnd(8, 30) * (1 - d / c) + 4;
    const x = c + Math.cos(a) * d, y = c + Math.sin(a) * d;
    const grd = g.createRadialGradient(x, y, 0, x, y, r);
    const k = 1 - d / c;
    grd.addColorStop(0, `rgba(${18 + Math.random() * 20},${12 + Math.random() * 12},10,${0.22 * k + 0.05})`);
    grd.addColorStop(1, 'rgba(20,14,10,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, s, s);
  }
  g.lineCap = 'round';
  for (let i = 0; i < 40; i++) {
    const a = Math.random() * Math.PI * 2, d0 = rnd(0.2, 0.45) * c, d1 = rnd(0.65, 0.98) * c;
    g.strokeStyle = `rgba(15,10,8,${rnd(0.12, 0.3)})`;
    g.lineWidth = rnd(2, 7);
    g.beginPath();
    g.moveTo(c + Math.cos(a) * d0, c + Math.sin(a) * d0);
    g.lineTo(c + Math.cos(a) * d1, c + Math.sin(a) * d1);
    g.stroke();
  }
});

/** Glowing embers left in the scorch (used as the glow map; fades out). */
const emberTex = canvas(256, (g, s) => {
  const c = s / 2;
  g.fillStyle = '#000';
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 160; i++) {
    const a = Math.random() * Math.PI * 2, d = Math.pow(Math.random(), 0.6) * c * 0.7;
    const x = c + Math.cos(a) * d, y = c + Math.sin(a) * d, r = rnd(1.5, 6);
    const grd = g.createRadialGradient(x, y, 0, x, y, r);
    grd.addColorStop(0, 'rgba(255,170,60,1)');
    grd.addColorStop(1, 'rgba(255,60,0,0)');
    g.fillStyle = grd;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
});

/** Concentric water ripples. */
const rippleTex = canvas(256, (g, s) => {
  const c = s / 2;
  for (let i = 0; i < 5; i++) {
    const r = c * (0.35 + i * 0.15);
    g.strokeStyle = `rgba(235,248,255,${0.7 - i * 0.12})`;
    g.lineWidth = 5 - i * 0.6;
    g.beginPath();
    g.arc(c, c, r, 0, Math.PI * 2);
    g.stroke();
  }
  const grd = g.createRadialGradient(c, c, 0, c, c, c);
  grd.addColorStop(0, 'rgba(150,200,230,0.35)');
  grd.addColorStop(0.6, 'rgba(150,200,230,0.12)');
  grd.addColorStop(1, 'rgba(150,200,230,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, s, s);
});

// ---------------------------------------------------------------- ice
/** Icy material: glossy, see-through in the middle, glowing pale blue at the edges. */
export function makeIceMaterial(tint = 0xbfeaff, opacity = 0.78) {
  const m = new THREE.MeshStandardMaterial({
    color: tint, emissive: 0x0f3550, roughness: 0.05, metalness: 0.05, transparent: true, opacity,
    flatShading: true, envMapIntensity: 1.8,
  });
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      float iceRim = pow(1.0 - abs(dot(normalize(vViewPosition), normal)), 2.2);
      totalEmissiveRadiance += vec3(0.5, 0.85, 1.0) * iceRim * 1.4;
      diffuseColor.a = min(1.0, diffuseColor.a + iceRim * 0.35);`);
  };
  return m;
}
export const iceMaterial = makeIceMaterial();

/** A six-sided ice crystal standing on its base (height 1, pointy tip). */
export function crystalGeometry(r = 0.3, sides = 6) {
  const g = new THREE.LatheGeometry([
    new THREE.Vector2(0.0001, -0.08),
    new THREE.Vector2(r, 0),
    new THREE.Vector2(r * 0.86, 0.64),
    new THREE.Vector2(0.0001, 1),
  ], sides);
  return g.toNonIndexed();
}
export const crystalGeo = crystalGeometry();

/** A cluster of crystals bursting from one point (ice spikes). Height ~1, base at 0. */
export const crystalClusterGeo = (() => {
  const parts: THREE.BufferGeometry[] = [crystalGeometry(0.3)];
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.4;
    const g = crystalGeometry(0.17);
    g.scale(1, rnd(0.45, 0.65), 1);
    g.rotateZ(0.55);
    g.rotateY(a);
    g.translate(Math.cos(a) * 0.12, 0, -Math.sin(a) * 0.12);
    parts.push(g);
  }
  return mergeGeometries(parts);
})();

/** Long thin shard (ice bolt), pointing along +z. */
export const shardGeo = (() => {
  const g = crystalGeometry(0.12);
  g.scale(1, 0.95, 1);
  g.translate(0, -0.45, 0);
  const back = crystalGeometry(0.12).scale(1, 0.35, 1).rotateX(Math.PI).translate(0, -0.45, 0);
  return mergeGeometries([g, back]).rotateX(Math.PI / 2);
})();

/** A big icicle hanging tip-down (height ~3.4, base at the top). */
export const icicleGeo = (() => {
  const g = new THREE.LatheGeometry([
    new THREE.Vector2(0.0001, 0),
    new THREE.Vector2(0.14, 0.5),
    new THREE.Vector2(0.32, 1.2),
    new THREE.Vector2(0.42, 1.5),
    new THREE.Vector2(0.55, 2.3),
    new THREE.Vector2(0.7, 3.1),
    new THREE.Vector2(0.75, 3.4),
    new THREE.Vector2(0.0001, 3.5),
  ], 7).toNonIndexed();
  return g;
})();

/** Ice that encases a frozen monster: a lumpy block with crystals sticking out (size ~1). */
export const frozenCaseGeo = (() => {
  const block = new THREE.IcosahedronGeometry(0.62, 1);
  const p = block.attributes.position;
  const bump = new Map<string, number>();
  for (let i = 0; i < p.count; i++) {
    const k = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    if (!bump.has(k)) bump.set(k, rnd(0.85, 1.15));
    const s = bump.get(k)!;
    p.setXYZ(i, p.getX(i) * s, p.getY(i) * s * 1.05, p.getZ(i) * s);
  }
  const parts: THREE.BufferGeometry[] = [block];
  for (let i = 0; i < 9; i++) {
    const g = crystalGeometry(rnd(0.12, 0.2));
    g.scale(1, rnd(0.45, 0.85), 1);
    const up = new THREE.Vector3(rnd(-1, 1), rnd(-0.2, 1), rnd(-1, 1)).normalize();
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), up));
    g.translate(up.x * 0.42, up.y * 0.42, up.z * 0.42);
    parts.push(g);
  }
  return mergeGeometries(parts);
})();

// ---------------------------------------------------------------- ribbons (trails, lightning)
const ribbonVert = /* glsl */ `
  attribute vec2 aUv;
  varying vec2 vUv;
  void main() {
    vUv = aUv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;
const ribbonFrag = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uCore;
  uniform float uOpacity;
  uniform float uAlong;
  uniform float uTime;
  uniform float uStreaks;
  uniform float uNormal;
  varying vec2 vUv;
  void main() {
    float across = 1.0 - abs(vUv.y);
    float edge = smoothstep(0.0, 0.85, across);
    float core = smoothstep(0.55, 1.0, across);
    float fade = mix(1.0, pow(1.0 - vUv.x, 1.4), uAlong);
    float streak = 0.72 + 0.28 * sin(vUv.x * 46.0 - uTime * 28.0 + vUv.y * 5.0) * sin(vUv.x * 13.0 + uTime * 9.0);
    float a = edge * fade * uOpacity * mix(1.0, streak, uStreaks);
    if (a < 0.003) discard;
    vec3 col = mix(uColor, uCore, core * (1.0 - vUv.x * 0.7));
    gl_FragColor = uNormal > 0.5 ? vec4(col, a) : vec4(col * a, a);
  }`;

export interface RibbonStyle {
  color: THREE.ColorRepresentation;
  /** Colour of the bright middle line. */
  core?: THREE.ColorRepresentation;
  /** Brightness multiplier (>1 glows through bloom). */
  intensity?: number;
  opacity?: number;
  /** 1 = fades toward the tail (trails), 0 = even along the length (lightning). */
  along?: number;
  /** Flowing streaks along the ribbon (wind, water). */
  streaks?: number;
  /** Normal (not glowing) blending, for water. */
  normal?: boolean;
}

/** A camera-facing strip through a list of points. */
export class Ribbon {
  readonly mesh: THREE.Mesh;
  readonly mat: THREE.ShaderMaterial;
  private readonly geo = new THREE.BufferGeometry();
  private readonly pos: Float32Array;
  private readonly uv: Float32Array;
  private readonly max: number;

  constructor(maxPoints: number, style: RibbonStyle) {
    this.max = maxPoints;
    this.pos = new Float32Array(maxPoints * 2 * 3);
    this.uv = new Float32Array(maxPoints * 2 * 2);
    const idx: number[] = [];
    for (let i = 0; i < maxPoints - 1; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    this.geo.setIndex(idx);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aUv', new THREE.BufferAttribute(this.uv, 2).setUsage(THREE.DynamicDrawUsage));
    const k = style.intensity ?? 1;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: ribbonVert,
      fragmentShader: ribbonFrag,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: style.normal ? THREE.NormalBlending : THREE.AdditiveBlending,
      uniforms: {
        uColor: { value: new THREE.Color(style.color).multiplyScalar(k) },
        uCore: { value: new THREE.Color(style.core ?? style.color).multiplyScalar(k) },
        uOpacity: { value: style.opacity ?? 1 },
        uAlong: { value: style.along ?? 1 },
        uTime: { value: 0 },
        uStreaks: { value: style.streaks ?? 0 },
        uNormal: { value: style.normal ? 1 : 0 },
      },
    });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 12;
  }

  /** Rebuild through these points (head first). width(u) gives the half-width at 0 = head … 1 = tail. */
  set(points: THREE.Vector3[], width: (u: number) => number, eye: THREE.Vector3, time = 0) {
    const n = Math.min(points.length, this.max);
    const t = new THREE.Vector3(), side = new THREE.Vector3(), view = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const p = points[i];
      const a = points[Math.max(0, i - 1)], b = points[Math.min(n - 1, i + 1)];
      t.subVectors(a, b);
      if (t.lengthSq() < 1e-8) t.set(0, 1, 0);
      view.subVectors(eye, p);
      side.crossVectors(t, view).normalize();
      const u = n > 1 ? i / (n - 1) : 0;
      side.multiplyScalar(width(u));
      this.pos.set([p.x + side.x, p.y + side.y, p.z + side.z, p.x - side.x, p.y - side.y, p.z - side.z], i * 6);
      this.uv.set([u, 1, u, -1], i * 4);
    }
    this.geo.setDrawRange(0, Math.max(0, n - 1) * 6);
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aUv.needsUpdate = true;
    this.mat.uniforms.uTime.value = time;
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}

/** A ribbon that follows a moving point and fades out once released. */
export class Trail {
  readonly ribbon: Ribbon;
  private readonly pts: THREE.Vector3[] = [];
  released = false;
  private fadeT = 0;
  constructor(private readonly length: number, private readonly width: number, style: RibbonStyle) {
    this.ribbon = new Ribbon(40, style);
  }
  get mesh() {
    return this.ribbon.mesh;
  }
  /** Call every frame with the head position (skip once released). Returns false when fully faded. */
  update(head: THREE.Vector3 | null, eye: THREE.Vector3, time: number, dt: number): boolean {
    if (head && !this.released) {
      if (!this.pts.length || this.pts[0].distanceToSquared(head) > 0.0025) this.pts.unshift(head.clone());
      else this.pts[0].copy(head);
    } else {
      this.fadeT += dt;
      // Tail catches up with the head as it fades
      if (this.pts.length > 2) this.pts.pop();
    }
    // Trim to length
    let L = 0;
    for (let i = 1; i < this.pts.length; i++) {
      L += this.pts[i].distanceTo(this.pts[i - 1]);
      if (L > this.length || i >= 39) {
        this.pts.length = i + 1;
        break;
      }
    }
    const k = Math.max(0, 1 - this.fadeT / 0.25);
    this.ribbon.mat.uniforms.uOpacity.value = (this.ribbon.mat.userData.base ??= this.ribbon.mat.uniforms.uOpacity.value) * k;
    this.ribbon.set(this.pts, (u) => this.width * (1 - u * 0.85), eye, time);
    return k > 0;
  }
}

// ---------------------------------------------------------------- simple meshes
/** Additive glow sprite. */
export function glowSprite(color: THREE.ColorRepresentation, intensity: number, size: number) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTex, color: new THREE.Color(color).multiplyScalar(intensity), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
  }));
  s.scale.setScalar(size);
  s.renderOrder = 11;
  return s;
}

/** A flat ring that expands along the ground (or in the air). */
export function shockwaveMesh(color: THREE.ColorRepresentation, intensity: number) {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: ringTex, color: new THREE.Color(color).multiplyScalar(intensity), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide }),
  );
  m.renderOrder = 11;
  return m;
}

export type GroundMark = 'frost' | 'scorch' | 'ripple';

/** A decal that follows the shape of the ground (so it doesn't float on slopes). */
export function groundMark(kind: GroundMark, x: number, z: number, r: number) {
  const seg = r > 3 ? 18 : 10;
  const geo = new THREE.PlaneGeometry(2 * r, 2 * r, seg, seg).rotateX(-Math.PI / 2);
  geo.rotateY(Math.random() * Math.PI * 2);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const wx = x + p.getX(i), wz = z + p.getZ(i);
    p.setY(i, Math.max(heightAt(wx, wz), WATER_LEVEL) + 0.06);
  }
  geo.computeVertexNormals();
  let mat: THREE.Material;
  if (kind === 'frost') {
    mat = new THREE.MeshStandardMaterial({
      map: frostTex, color: 0xeaf8ff, emissive: 0x9fd8ff, emissiveMap: frostTex, emissiveIntensity: 0.25,
      roughness: 0.15, metalness: 0.1, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3,
    });
  } else if (kind === 'scorch') {
    mat = new THREE.MeshStandardMaterial({
      map: scorchTex, color: 0xffffff, roughness: 1, emissive: 0xff7a2a, emissiveMap: emberTex, emissiveIntensity: 2.2,
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3,
    });
  } else {
    mat = new THREE.MeshStandardMaterial({
      map: rippleTex, color: 0xffffff, roughness: 0.05, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3,
    });
  }
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, 0, z);
  m.renderOrder = 2;
  m.receiveShadow = true;
  return m;
}

// ---------------------------------------------------------------- flying ice shards
interface Shard { m: THREE.Mesh; v: THREE.Vector3; spin: THREE.Vector3; life: number; max: number; s: number }
/** Pieces of ice that fly off, tumble, bounce once and melt away. */
export class ShardBurster {
  private readonly list: Shard[] = [];
  private scene: THREE.Scene | null = null;
  init(scene: THREE.Scene) {
    this.scene = scene;
  }
  burst(at: THREE.Vector3, count: number, speed = 6, size = 0.5) {
    if (!this.scene) return;
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(crystalGeo, iceMaterial);
      const s = size * rnd(0.35, 1);
      m.scale.set(s * 0.7, s * rnd(0.8, 1.6), s * 0.7);
      m.position.copy(at).add(new THREE.Vector3(rnd(-0.3, 0.3), rnd(-0.2, 0.3), rnd(-0.3, 0.3)));
      m.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      m.castShadow = true;
      this.scene.add(m);
      const v = new THREE.Vector3(rnd(-1, 1), rnd(0.4, 1.4), rnd(-1, 1)).normalize().multiplyScalar(speed * rnd(0.5, 1.1));
      this.list.push({ m, v, spin: new THREE.Vector3(rnd(-12, 12), rnd(-12, 12), rnd(-12, 12)), life: rnd(1, 1.6), max: 1.6, s });
    }
  }
  update(dt: number) {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const sh = this.list[i];
      sh.life -= dt;
      sh.v.y -= 18 * dt;
      sh.m.position.addScaledVector(sh.v, dt);
      sh.m.rotation.x += sh.spin.x * dt;
      sh.m.rotation.y += sh.spin.y * dt;
      sh.m.rotation.z += sh.spin.z * dt;
      const g = heightAt(sh.m.position.x, sh.m.position.z);
      if (sh.m.position.y < g + 0.05) {
        sh.m.position.y = g + 0.05;
        sh.v.multiplyScalar(0.35);
        sh.v.y = Math.abs(sh.v.y) * 0.6;
        sh.spin.multiplyScalar(0.5);
      }
      if (sh.life < 0.35) sh.m.scale.multiplyScalar(Math.max(0, 1 - dt * 6));
      if (sh.life <= 0) {
        this.scene?.remove(sh.m);
        this.list.splice(i, 1);
      }
    }
  }
}
export const shards = new ShardBurster();

/** One of every effect, so their shaders can be compiled up front (no stutter the first time a spell is cast). */
export function warmupObjects(): THREE.Object3D[] {
  const ribbon = new Ribbon(4, { color: 0xffffff });
  const water = new Ribbon(4, { color: 0xffffff, normal: true });
  const objs: THREE.Object3D[] = [
    ribbon.mesh, water.mesh, glowSprite(0xffffff, 1, 1), shockwaveMesh(0xffffff, 1),
    groundMark('frost', 0, 0, 1), groundMark('scorch', 0, 0, 1), groundMark('ripple', 0, 0, 1),
    new THREE.Mesh(crystalGeo, iceMaterial),
  ];
  for (const o of objs) o.frustumCulled = false;
  return objs;
}
