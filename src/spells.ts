import * as THREE from 'three';
import type { Enemy, EnemySystem } from './enemies';
import type { ParticleSystem } from './particles';
import type { Destructibles, Piece } from './destructibles';
import { heightAt, WATER_LEVEL, WORLD_R, type Terrain } from './terrain';
import type { Element, RuneSpell } from './elements';
import { sfx } from './sfx';
import {
  Trail, Ribbon, glowSprite, shockwaveMesh, groundMark, shards, iceMaterial, shardGeo, icicleGeo, crystalClusterGeo,
  type GroundMark, type RibbonStyle,
} from './fxkit';

/** Tweak these to rebalance spells. */
export const SPELLS = {
  // Bolt speeds are in m/s: slower = easier to see (homing still steers them onto targets)
  bolt: { speed: 21, damage: 1, cooldown: 0.55 },
  iceShard: { speed: 24, damage: 1 },
  waterJet: { speed: 18, damage: 0.9, push: 3, soak: 6 },
  windBlade: { speed: 19, damage: 0.7, push: 9, lift: 2.5 },
  lightning: { damage: 3, chainDamage: 2, chainCount: 2, chainRange: 7, wetChainRange: 14, cooldown: 1.0 },
  orb: { speed: 15, minDamage: 2, maxBonus: 6, minRadius: 2, maxBonusRadius: 3.5, chargeTime: 1.2, cooldown: 0.5 },
  frost: { freezeMin: 3, freezeBonus: 3 },
  tidal: { push: 8, pushBonus: 8, lift: 3, soak: 8 },
  tornado: { lifeMin: 4, lifeBonus: 4, radiusMin: 2.5, radiusBonus: 2, speed: 3 },
  beam: { damage: 6, length: 75, width: 1.4, cooldown: 2.0 },
  meteor: { damage: 10, radius: 6.5, craterRadius: 5.5, craterDepth: 1.8, fallTime: 1.1, cooldown: 4.0 },
  // Element strikes (peace sign, lands on the target circle)
  flamePillar: { damage: 3, radius: 2.2 },
  icicle: { damage: 3, radius: 2.2, freeze: 2.5 },
  geyser: { damage: 1, radius: 2.6, lift: 12, soak: 8 },
  // Element runes
  glacier: { damage: 2, freeze: 2.5, length: 26, width: 1.8, speed: 32 },
  blizzard: { radius: 7, life: 6, chillPerSec: 1.4, dps: 0.4 },
  tidalWave: { length: 28, width: 11, speed: 14, push: 15, damage: 1, soak: 8 },
  rain: { radius: 8, life: 8 },
  gale: { length: 28, halfAngle: 0.45, speed: 45, push: 18, lift: 3.5, damage: 0.5 },
  storm: { radius: 8, life: 6.5, interval: 0.5, damage: 2 },
  // Picked from your nose and flicked: big damage, sticky (slows)
  booger: { speed: 17, gravity: 7, damage: 4, slow: 5 },
  // ꩜ spiral runes (Demon Hand)
  inferno: { meteors: 9, radius: 9, spacing: 0.32 },
  absoluteZero: { radius: 15, damage: 4, freeze: 7 },
  tsunami: { width: 30, length: 48, speed: 15, power: 3 },
  tempest: { radius: 13, life: 8 },
};

interface Projectile {
  kind: 'bolt' | 'orb' | 'meteor' | 'icicle' | 'booger';
  element: Element;
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  speed: number;
  damage: number;
  aoe: number;
  radius: number;
  life: number;
  charge: number;
  gravity: number;
  target: Enemy | null;
  marker?: THREE.Mesh;
  pierced?: Set<Enemy>;
  fanT?: number;
  trail?: Trail;
}

interface Bolt { ribbons: { r: Ribbon; w: number }[]; a: THREE.Vector3; b: THREE.Vector3; amp: number; segs: number }
interface Strike { bolts: Bolt[]; life: number; maxLife: number; rejag: number }
interface Beam { core: THREE.Mesh; glow: THREE.Mesh; life: number; maxLife: number }
interface Decal { mesh: THREE.Object3D; life: number; maxLife: number; grow?: number; onEnd?: () => void; growIn?: number; ember?: boolean }
interface Zone { kind: 'blizzard' | 'rain' | 'storm'; pos: THREE.Vector3; r: number; life: number; max: number; tick: number; strike: number }
interface Sweep { kind: 'tidal' | 'gale' | 'glacier'; origin: THREE.Vector3; dir: THREE.Vector3; dist: number; max: number; speed: number; width: number; hit: Set<Enemy>; mesh?: THREE.Mesh; next: number; tick: number; power: number }
interface Anim { obj: THREE.Object3D; life: number; max: number; tick: (k: number) => void; end?: () => void }
interface Tornado { pos: THREE.Vector3; vel: THREE.Vector3; life: number; max: number; r: number; fiery: boolean; group: THREE.Group; funnels: THREE.Mesh[]; tick: number }

const UP = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const hdr = (r: number, g: number, b: number) => new THREE.Color(r, g, b);

// ---- Shared looks
const boltGeo = new THREE.SphereGeometry(0.12, 10, 8);
const boltMat = new THREE.MeshBasicMaterial({ color: hdr(5, 3.6, 1.6) }); // white-hot core
const iceMat = iceMaterial;
const dropGeo = new THREE.SphereGeometry(0.13, 10, 8);
const boogerGeo = (() => {
  const g = new THREE.SphereGeometry(0.16, 16, 12);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 1 + Math.sin(x * 40) * 0.14 + Math.cos(y * 33 + z * 21) * 0.12;
    p.setXYZ(i, x * k * 1.25, y * k * 0.8, z * k);
  }
  g.computeVertexNormals();
  return g;
})();
const boogerMat = new THREE.MeshPhysicalMaterial({ color: 0x9cc23a, emissive: 0x1a2a04, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.05 });
const waterMat = new THREE.MeshStandardMaterial({ color: 0x3f9fe0, emissive: 0x0a2640, roughness: 0.04, metalness: 0.05, transparent: true, opacity: 0.85 });
const bladeGeo = new THREE.TorusGeometry(0.6, 0.05, 6, 24, Math.PI).translate(0, -0.3, 0);
const bladeMat = new THREE.MeshBasicMaterial({ color: hdr(1.6, 2.2, 1.8), transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
const orbGeo = new THREE.IcosahedronGeometry(1, 2);
const ORB_MATS: Record<Element, THREE.Material> = {
  fire: new THREE.MeshBasicMaterial({ color: hdr(4, 1.5, 0.35) }),
  ice: iceMat,
  water: waterMat,
  wind: new THREE.MeshBasicMaterial({ color: hdr(1.2, 1.6, 1.3), transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false }),
};
const ORB_LIGHT: Record<Element, number> = { fire: 0xff8a3a, ice: 0x9fe6ff, water: 0x4fb3ff, wind: 0xd8ffe8 };
const meteorGeo = new THREE.DodecahedronGeometry(1.6, 0);
const meteorMat = new THREE.MeshStandardMaterial({ color: 0x3a2a2a, emissive: 0xff5a1a, emissiveIntensity: 2.4, flatShading: true });
const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 16, 1, true);
const markerGeo = new THREE.RingGeometry(0.85, 1, 48).rotateX(-Math.PI / 2);
const spikeGeo = crystalClusterGeo;
const discGeo = new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2);
/** Trail looks for each element's bolt. */
const TRAILS: Record<Element, { len: number; w: number; style: RibbonStyle }> = {
  fire: { len: 3.4, w: 0.2, style: { color: 0xff4a0a, core: 0xffd890, intensity: 2.4 } },
  ice: { len: 3, w: 0.12, style: { color: 0x6fcfff, core: 0xffffff, intensity: 1.7 } },
  water: { len: 3.2, w: 0.2, style: { color: 0x4f9fd6, core: 0xf2fbff, normal: true, opacity: 0.85, streaks: 1 } },
  wind: { len: 4.5, w: 0.55, style: { color: 0xdfffee, intensity: 0.8, opacity: 0.55, streaks: 1 } },
};
const HALO: Record<Element, [number, number]> = { fire: [0xff7a2a, 2.4], ice: [0x8fdcff, 1.6], water: [0x7fc4ff, 0.8], wind: [0xe0fff0, 0.7] };
const columnGeo = new THREE.CylinderGeometry(0.9, 1.4, 1, 18, 1, true).translate(0, 0.5, 0);
/** A curling wave crest, extruded sideways. Moves along local +x. */
function waveGeometry(width: number) {
  const sh = new THREE.Shape();
  sh.moveTo(-2.6, 0);
  sh.lineTo(-1.8, 1.4);
  sh.quadraticCurveTo(-0.6, 3.6, 0.9, 3.3);
  sh.quadraticCurveTo(1.5, 2.9, 0.8, 2.4);
  sh.quadraticCurveTo(0.5, 1.0, 1.8, 0);
  sh.lineTo(-2.6, 0);
  const g = new THREE.ExtrudeGeometry(sh, { depth: width, bevelEnabled: false, curveSegments: 10 });
  g.translate(0, 0, -width / 2);
  return g;
}

/** Streaky texture for the tornado funnel. */
function streakTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  for (let i = 0; i < 60; i++) {
    const x = Math.random() * 128, w = 2 + Math.random() * 10;
    const grd = g.createLinearGradient(x, 0, x + w, 0);
    grd.addColorStop(0, 'rgba(255,255,255,0)');
    grd.addColorStop(0.5, `rgba(255,255,255,${0.2 + Math.random() * 0.5})`);
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.save();
    g.translate(x, 0);
    g.transform(1, 0, -0.35, 1, 0, 0);
    g.fillRect(-w / 2, 0, w, 128);
    g.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function jagged(a: THREE.Vector3, b: THREE.Vector3, segs: number, amp: number): THREE.Vector3[] {
  const pts = [a.clone()];
  for (let i = 1; i < segs; i++) {
    const t = i / segs;
    const k = amp * Math.sin(Math.PI * t);
    const p = a.clone().lerp(b, t);
    p.x += (Math.random() - 0.5) * 2 * k;
    p.y += (Math.random() - 0.5) * k;
    p.z += (Math.random() - 0.5) * 2 * k;
    pts.push(p);
  }
  pts.push(b.clone());
  return pts;
}

export class SpellSystem {
  onShake: (amount: number) => void = () => {};
  /** Something hot landed here: set things on fire within r. */
  onIgnite: (at: THREE.Vector3, r: number) => void = () => {};
  /** Water / ice landed here: put fires out within r. */
  onExtinguish: (at: THREE.Vector3, r: number) => void = () => {};
  /** Wind passed here: fan flames in this direction. */
  onFan: (at: THREE.Vector3, dir: THREE.Vector3, r: number) => void = () => {};
  /** Is the ground burning here? (tornadoes become fire tornadoes) */
  isBurning: (x: number, z: number) => boolean = () => false;
  /** An explosion happened (used to flatten grass with a shockwave). */
  onImpact: (at: THREE.Vector3, r: number) => void = () => {};

  private projectiles: Projectile[] = [];
  private strikes: Strike[] = [];
  private beams: Beam[] = [];
  private decals: Decal[] = [];
  private tornadoes: Tornado[] = [];
  private zones: Zone[] = [];
  private sweeps: Sweep[] = [];
  private anims: Anim[] = [];
  private fading: Trail[] = [];
  /** Things to do a moment later (meteor showers, waves of ice…). */
  private later: { t: number; fn: () => void }[] = [];
  /** Camera position (ribbons face it). Set every frame. */
  readonly eye = new THREE.Vector3();
  private time = 0;
  /** Strongest moving gust (tidal wave / gale front) for bending the grass. */
  gust: { pos: THREE.Vector3; dir: THREE.Vector3; strength: number; r: number } | null = null;
  private readonly streak = streakTexture();
  // Lights stay in the scene permanently (intensity 0 when idle): adding/removing
  // lights at runtime forces three.js to recompile every shader and causes stutter.
  private readonly flash = new THREE.PointLight(0xbcd4ff, 0, 35, 1.5);
  private readonly orbLight = new THREE.PointLight(0xb070ff, 0, 12, 1.5);
  private readonly meteorLight = new THREE.PointLight(0xff7a2a, 0, 30, 1.5);

  constructor(
    private readonly scene: THREE.Scene,
    private readonly fx: ParticleSystem,
    private readonly mist: ParticleSystem,
    private readonly enemies: EnemySystem,
    private terrain: Terrain,
    private D: Destructibles,
  ) {
    scene.add(this.flash, this.orbLight, this.meteorLight);
  }

  /** A new world: aim at its ground and buildings. */
  setWorld(terrain: Terrain, D: Destructibles) {
    this.clear();
    this.terrain = terrain;
    this.D = D;
  }

  /** Strongest active tornado (for bending the grass around it). */
  tornadoInfo(): { pos: THREE.Vector3; strength: number } | null {
    let best: { pos: THREE.Vector3; strength: number } | null = null;
    for (const t of this.tornadoes) {
      const s = Math.min(1, t.life, (t.max - t.life) * 3);
      if (!best || s > best.strength) best = { pos: t.pos, strength: s };
    }
    return best;
  }

  /** Explosion: hurts enemies, breaks pieces, and digs a crater if it's near the ground. */
  impact(c: THREE.Vector3, radius: number, damage: number, force: number, crater?: { r: number; depth: number }, push?: THREE.Vector3, type: 'fire' | 'physical' = 'physical') {
    for (const e of [...this.enemies.list]) {
      const d = e.center.distanceTo(c);
      if (d < radius + e.radius) this.enemies.damage(e, d < radius * 0.5 ? damage : Math.max(1, Math.round(damage * 0.6)), type);
    }
    this.D.damageSphere(c, radius, damage, force, push);
    this.onImpact(c, radius);
    if (crater) {
      const above = c.y - heightAt(c.x, c.z);
      const k = 1 - THREE.MathUtils.clamp(above / (crater.r + 1), 0, 1);
      if (k > 0.05) {
        this.terrain.crater(c.x, c.z, crater.r, crater.depth * k);
        this.D.recheckGround(c.x, c.z, crater.r + 1);
      }
    }
  }

  // ------------------------------------------------------------------ casting
  castBolt(origin: THREE.Vector3, target: THREE.Vector3, homing: Enemy | null, element: Element = 'fire') {
    const dir = target.clone().sub(origin).normalize();
    const base = { kind: 'bolt' as const, element, aoe: 0, charge: 0, target: homing };
    if (element === 'fire') {
      const s = SPELLS.bolt;
      this.addProjectile({ ...base, mesh: this.withHalo(new THREE.Mesh(boltGeo, boltMat), 'fire', 1.5), speed: s.speed, damage: s.damage, radius: 0.3, life: 3.5, gravity: 0 }, origin, dir);
      this.fx.emit(origin, { count: 10, color: 0xffd27a, color2: 0xff6a1a, intensity: 3, speed: 2.5, life: 0.25, size: 0.15 });
      this.fx.emit(origin, { flame: true, count: 3, color: 0xffb03a, intensity: 1.4, speed: 1, life: 0.3, size: 0.8 });
      sfx.bolt();
    } else if (element === 'ice') {
      const s = SPELLS.iceShard;
      const m = new THREE.Mesh(shardGeo, iceMat);
      m.scale.setScalar(1.3);
      this.addProjectile({ ...base, mesh: this.withHalo(m, 'ice', 0.9), speed: s.speed, damage: s.damage, radius: 0.3, life: 3.5, gravity: 0 }, origin, dir);
      this.fx.emit(origin, { count: 10, color: 0xe6f8ff, color2: 0x8fd8ff, intensity: 1.8, speed: 2.5, life: 0.35, size: 0.1 });
      this.mist.emit(origin, { count: 2, color: 0xeaf8ff, alpha: 0.4, speed: 0.6, life: 0.6, size: 0.4, grow: 1.2 });
      sfx.shard();
    } else if (element === 'water') {
      const s = SPELLS.waterJet;
      // Aim high enough that the arc lands on the target
      const d = dir.clone();
      const dist = origin.distanceTo(target);
      d.y += Math.min(0.6, (9 * dist) / (2 * s.speed * s.speed));
      this.addProjectile({ ...base, target: null, mesh: new THREE.Mesh(dropGeo, waterMat), speed: s.speed, damage: s.damage, radius: 0.3, life: 3, gravity: 9 }, origin, d.normalize());
      if (Math.random() < 0.35) sfx.drip();
    } else {
      const s = SPELLS.windBlade;
      this.addProjectile({ ...base, target: null, mesh: new THREE.Mesh(bladeGeo, bladeMat), speed: s.speed, damage: s.damage, radius: 0.7, life: 2.2, gravity: 0, pierced: new Set(), fanT: 0 }, origin, dir);
      sfx.whoosh(0.5);
    }
  }

  castOrb(origin: THREE.Vector3, target: THREE.Vector3, homing: Enemy | null, charge: number, element: Element = 'fire') {
    const s = SPELLS.orb;
    const mesh = new THREE.Mesh(orbGeo, ORB_MATS[element]);
    mesh.scale.setScalar(0.25 + 0.45 * charge);
    this.withHalo(mesh, element, 3.2);
    this.addProjectile(
      {
        kind: 'orb', element, mesh, speed: s.speed, charge, target: element === 'wind' ? null : homing, life: 4, gravity: 0,
        damage: s.minDamage + Math.round(s.maxBonus * charge),
        aoe: s.minRadius + s.maxBonusRadius * charge,
        radius: 0.3 + 0.45 * charge,
      },
      origin,
      target.clone().sub(origin).normalize(),
    );
    this.orbLight.color.set(ORB_LIGHT[element]);
    sfx.orb();
  }

  private addProjectile(p: Omit<Projectile, 'vel'>, origin: THREE.Vector3, dir: THREE.Vector3) {
    p.mesh.position.copy(origin);
    this.scene.add(p.mesh);
    // A glowing streak follows every bolt and big spell
    const look = TRAILS[p.element];
    const big = p.kind === 'orb' ? 1 + p.charge * 3 : 1;
    const trail = new Trail(look.len * (p.kind === 'orb' ? 1.4 : 1), look.w * big, look.style);
    this.scene.add(trail.mesh);
    this.projectiles.push({ ...p, trail, vel: dir.clone().multiplyScalar(p.speed) });
  }

  /** Add a soft glow around a projectile (scale is relative to the mesh). */
  private withHalo(mesh: THREE.Mesh, element: Element, size: number) {
    const [c, k] = HALO[element];
    mesh.add(glowSprite(c, k, size));
    return mesh;
  }

  /** An expanding ring of light. */
  private shockwave(at: THREE.Vector3, color: THREE.ColorRepresentation, intensity: number, r: number, life = 0.45) {
    const m = shockwaveMesh(color, intensity);
    m.position.copy(at);
    m.position.y = Math.max(at.y, heightAt(at.x, at.z) + 0.2);
    this.scene.add(m);
    const mat = m.material as THREE.MeshBasicMaterial;
    this.anims.push({
      obj: m, life, max: life,
      tick: (k) => {
        const e = 1 - Math.pow(1 - k, 3);
        m.scale.setScalar(0.2 + r * e);
        mat.opacity = 1 - k;
      },
      end: () => {
        m.geometry.dispose();
        mat.dispose();
      },
    });
  }

  /** Frost / scorch / ripples on the ground, if the point is near the ground. */
  private mark(kind: GroundMark, at: THREE.Vector3, r: number, life: number, growIn = 0) {
    const g = heightAt(at.x, at.z);
    if (at.y - Math.max(g, WATER_LEVEL) > r + 1) return;
    const m = groundMark(kind, at.x, at.z, r);
    m.userData.ripple = kind === 'ripple';
    this.scene.add(m);
    this.decals.push({ mesh: m, life, maxLife: life, growIn, ember: kind === 'scorch' });
  }

  /** A quick bright flash of glow (impacts). */
  private glowFlash(at: THREE.Vector3, color: number, intensity: number, size: number, life = 0.25) {
    const s = glowSprite(color, intensity, size);
    s.position.copy(at);
    this.scene.add(s);
    const mat = s.material as THREE.SpriteMaterial;
    this.anims.push({ obj: s, life, max: life, tick: (k) => { mat.opacity = 1 - k; s.scale.setScalar(size * (1 + k * 0.6)); }, end: () => mat.dispose() });
  }

  castLightning(point: THREE.Vector3, target: Enemy | null) {
    const s = SPELLS.lightning;
    const hitPoint = target ? target.center.clone() : point.clone();
    const sky = hitPoint.clone().add(new THREE.Vector3((Math.random() - 0.5) * 6, 24, (Math.random() - 0.5) * 6));
    this.addStrike(sky, hitPoint, 2.2, 0.35, true);
    this.flashAt(hitPoint, 0xbcd4ff, 90);
    this.glowFlash(hitPoint, 0x9fc8ff, 3, 5, 0.3);
    this.shockwave(hitPoint, 0x9fc8ff, 2, 4, 0.35);
    this.mark('scorch', hitPoint, 1.3, 8);
    this.fx.emit(hitPoint, { count: 45, color: 0xffffff, color2: 0x6fb6ff, intensity: 3, speed: 9, life: 0.45, size: 0.22, gravity: 8 });
    this.fx.emit(hitPoint, { count: 30, color: 0x9fd0ff, intensity: 2, speed: 6, life: 0.5, size: 0.3, flat: true });
    this.mist.emit(hitPoint, { count: 6, color: 0x5a5560, alpha: 0.5, speed: 1.5, life: 1.6, size: 1, grow: 1.6, gravity: -0.6 });
    sfx.zap();
    this.onShake(0.25);

    const hit = new Set<Enemy>();
    if (target) {
      hit.add(target);
      this.enemies.damage(target, s.damage, 'lightning');
    }
    for (const e of [...this.enemies.list]) {
      if (!hit.has(e) && e.center.distanceTo(hitPoint) < 1.8 + e.radius) {
        hit.add(e);
        this.enemies.damage(e, s.damage, 'lightning');
      }
    }
    this.impact(hitPoint, 1.8, 1, 6, { r: 1.5, depth: 0.35 });
    this.onIgnite(hitPoint, 2.6);
    // Chains to the nearest monsters — and to EVERY wet monster nearby (water conducts!)
    const near = this.enemies.list
      .filter((e) => !hit.has(e) && (e.center.distanceTo(hitPoint) < s.chainRange || (e.wet > 0 && e.center.distanceTo(hitPoint) < s.wetChainRange)))
      .sort((a, b) => Number(b.wet > 0) - Number(a.wet > 0) || a.center.distanceTo(hitPoint) - b.center.distanceTo(hitPoint));
    let chained = 0;
    for (const e of near) {
      if (e.wet <= 0 && chained >= s.chainCount) continue;
      this.addStrike(hitPoint, e.center.clone(), 0.6, 0.3);
      this.enemies.damage(e, s.chainDamage, 'lightning');
      chained++;
    }
  }

  /** Drawn ⚡ rune: a piercing beam of light that cuts through everything in its path. */
  castBeam(origin: THREE.Vector3, target: THREE.Vector3) {
    const s = SPELLS.beam;
    const dir = target.clone().sub(origin).normalize();
    const len = this.terrain.rayMarch(origin, dir, s.length) ?? s.length;
    const end = origin.clone().addScaledVector(dir, len);
    const mid = origin.clone().add(end).multiplyScalar(0.5);
    const q = new THREE.Quaternion().setFromUnitVectors(UP, dir);
    const mk = (color: THREE.Color, opacity: number, r: number) => {
      const m = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false }));
      m.position.copy(mid);
      m.quaternion.copy(q);
      m.scale.set(r, len, r);
      m.userData.r = r;
      this.scene.add(m);
      return m;
    };
    this.beams.push({ core: mk(hdr(4, 2.6, 1.1), 1, 0.26), glow: mk(hdr(2.8, 1.0, 0.15), 0.45, 0.85), life: 0.6, maxLife: 0.6 });

    const push = dir.clone().multiplyScalar(8);
    for (let t = 2; t < len; t += 1) {
      const p = origin.clone().addScaledVector(dir, t);
      this.D.damageSphere(p, s.width, s.damage, 6, push);
      if (t % 3 < 1) this.fx.emit(p, { count: 4, color: 0xffe2a0, color2: 0xff6a1a, intensity: 3, speed: 3, life: 0.6, size: 0.15 });
      if (t % 2 < 1) this.fx.emit(p, { flame: true, count: 2, color: 0xffb03a, intensity: 1.4, speed: 1.5, life: 0.7, size: 1.6, gravity: -4, drag: 2, posJitter: 0.6 });
      if (t % 5 < 1) this.onIgnite(p, 1.2);
    }
    const seg = new THREE.Line3(origin, end);
    const closest = new THREE.Vector3();
    for (const e of [...this.enemies.list]) {
      seg.closestPointToPoint(e.center, true, closest);
      if (closest.distanceTo(e.center) < s.width + e.radius) this.enemies.damage(e, s.damage, 'fire');
    }
    this.impact(end, 2.8, 4, 10, { r: 2.4, depth: 0.7 });
    this.onIgnite(end, 2.4);
    this.shockwave(end, 0xffb060, 2.2, 6);
    this.mark('scorch', end, 2.6, 12);
    this.fx.emit(end, { count: 80, color: 0xffffff, color2: 0xffc46b, intensity: 3, speed: 10, life: 0.7, size: 0.35, gravity: 6 });
    this.mist.emit(end, { count: 10, color: 0x4a4440, alpha: 0.55, speed: 2, life: 2.2, size: 1.4, grow: 1.8, gravity: -0.6 });
    this.flashAt(end, 0xffe2a0, 160);
    sfx.beam();
    this.onShake(0.5);
  }

  /** A booger flicked off your fingertip: arcs toward the target and splats. */
  castBooger(origin: THREE.Vector3, target: THREE.Vector3, homing: Enemy | null) {
    const s = SPELLS.booger;
    const d = target.clone().sub(origin);
    const dist = d.length();
    d.normalize();
    d.y += Math.min(0.6, (s.gravity * dist) / (2 * s.speed * s.speed));
    const mesh = new THREE.Mesh(boogerGeo, boogerMat);
    mesh.castShadow = true;
    this.addProjectile({ kind: 'booger', element: 'water', mesh, speed: s.speed, damage: s.damage, aoe: 0, radius: 0.35, life: 4, charge: 0, gravity: s.gravity, target: homing }, origin, d.normalize());
    this.mist.emit(origin, { count: 6, color: 0xa8d04a, alpha: 0.8, speed: 2, life: 0.4, size: 0.08, gravity: 6 });
    sfx.flick();
  }

  /** Drawn ◯ rune: a burning meteor falls onto the target. */
  castMeteor(target: THREE.Vector3) {
    const s = SPELLS.meteor;
    const ground = target.clone().setY(heightAt(target.x, target.z));
    const start = ground.clone().add(new THREE.Vector3(10, 46, 8));
    const mesh = new THREE.Mesh(meteorGeo, meteorMat);
    mesh.position.copy(start);
    mesh.castShadow = true;
    const marker = new THREE.Mesh(markerGeo, new THREE.MeshBasicMaterial({ color: hdr(3, 0.7, 0.25), transparent: true, opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending }));
    marker.position.copy(ground).setY(ground.y + 0.25);
    marker.scale.setScalar(s.radius);
    this.scene.add(mesh, marker);
    this.projectiles.push({
      kind: 'meteor', element: 'fire', mesh, marker, speed: 0, damage: s.damage, aoe: s.radius, radius: 1.6, life: s.fallTime + 1, charge: 1, target: null, gravity: 0,
      vel: ground.clone().sub(start).divideScalar(s.fallTime),
    });
    sfx.meteor();
  }

  // ------------------------------------------------------------------ element big spells
  private frostNova(pos: THREE.Vector3, r: number, charge: number) {
    const s = SPELLS.frost;
    for (const e of [...this.enemies.list]) {
      if (e.center.distanceTo(pos) < r + e.radius + 0.5) {
        this.enemies.damage(e, 1, 'ice');
        this.enemies.freeze(e, s.freezeMin + s.freezeBonus * charge);
      }
    }
    this.onExtinguish(pos, r + 1.5);
    this.D.damageSphere(pos, r * 0.6, 0.6, 2);
    // Ice spikes burst out of the ground
    this.spawnSpikes(pos, r, Math.round(10 + charge * 14), 1.6);
    this.mark('frost', pos, r * 1.25, 9, 0.35);
    this.shockwave(pos, 0x8fdcff, 2.2, r * 1.5, 0.5);
    this.glowFlash(pos.clone().setY(pos.y + 0.6), 0x9fe6ff, 2, r * 1.2, 0.35);
    shards.burst(pos.clone().setY(pos.y + 0.5), Math.round(6 + charge * 8), 7, 0.45);
    this.fx.emit(pos, { count: 70, color: 0xffffff, color2: 0x9fe6ff, intensity: 1.8, speed: 8, life: 0.8, size: 0.2, flat: true, drag: 2 });
    this.mist.emit(pos, { count: 24, color: 0xeaf8ff, alpha: 0.55, speed: 4, life: 1.8, size: 1.4, grow: 1.4, flat: true, drag: 2 });
    this.flashAt(pos, 0x9fe6ff, 60);
    sfx.freeze();
    this.onShake(0.25);
  }

  private tidal(pos: THREE.Vector3, r: number, charge: number) {
    const s = SPELLS.tidal;
    for (const e of [...this.enemies.list]) {
      const d = new THREE.Vector3(e.center.x - pos.x, 0, e.center.z - pos.z);
      const dist = d.length();
      if (dist > r + 2 + e.radius) continue;
      d.normalize().multiplyScalar(s.push + s.pushBonus * charge);
      d.y = s.lift * (0.5 + charge);
      this.enemies.soak(e, s.soak);
      this.enemies.push(e, d);
      this.enemies.damage(e, 1, 'water');
    }
    this.onExtinguish(pos, r + 3);
    this.D.damageSphere(pos, r * 0.7, 1, 10);
    this.onImpact(pos, r);
    this.addDisc(pos, r * 1.2, 0x3a6a88, 0.55, 0.06, 12); // puddle
    this.mark('ripple', pos, r * 1.4, 1.6, 0.9);
    this.shockwave(pos, 0xcfeaff, 1.3, r * 1.6, 0.6);
    this.mist.emit(pos, { count: 80 + charge * 80, color: 0xd9f0ff, color2: 0x5fb0f0, alpha: 0.85, speed: 9 + charge * 4, dir: UP, spread: 1.4, life: 1.1, size: 0.25, gravity: 14, grow: 0.3, drag: 0.6 });
    this.mist.emit(pos, { count: 40, color: 0xeaf6ff, alpha: 0.6, speed: 7, life: 1, size: 0.9, flat: true, grow: 1.5, drag: 2.5 });
    sfx.splash(1);
    this.onShake(0.35);
  }

  private spawnTornado(pos: THREE.Vector3, dir: THREE.Vector3, charge: number) {
    const s = SPELLS.tornado;
    const r = s.radiusMin + s.radiusBonus * charge;
    const group = new THREE.Group();
    const funnels = [0, 1].map((k) => {
      const m = new THREE.Mesh(
        new THREE.CylinderGeometry(r * (k ? 0.75 : 1), 0.35, 9, 28, 6, true).translate(0, 4.5, 0),
        new THREE.MeshBasicMaterial({ map: this.streak, transparent: true, opacity: k ? 0.45 : 0.6, depthWrite: false, side: THREE.DoubleSide, color: 0xb9c4bd }),
      );
      m.renderOrder = 8;
      group.add(m);
      return m;
    });
    group.position.copy(pos);
    this.scene.add(group);
    const life = s.lifeMin + s.lifeBonus * charge;
    const flat = new THREE.Vector3(dir.x, 0, dir.z).normalize().multiplyScalar(s.speed);
    this.tornadoes.push({ pos: pos.clone(), vel: flat, life, max: life, r, fiery: false, group, funnels, tick: 0 });
    sfx.whoosh(1.4);
  }

  /** A fading disc on the ground: puddle, frost, or ice on the pond. */
  private addDisc(pos: THREE.Vector3, r: number, color: number, opacity: number, roughness: number, life: number) {
    const m = new THREE.Mesh(discGeo.clone(), new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.1, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
    m.position.set(pos.x, Math.max(heightAt(pos.x, pos.z), WATER_LEVEL) + 0.08, pos.z);
    m.scale.setScalar(r);
    m.renderOrder = 2;
    this.scene.add(m);
    this.decals.push({ mesh: m, life, maxLife: life });
  }

  /** A lightning bolt: a white-hot core inside a wide blue glow, with forks branching off. */
  private addStrike(a: THREE.Vector3, b: THREE.Vector3, amp: number, life: number, branches = false) {
    const mk = (from: THREE.Vector3, to: THREE.Vector3, amp: number, segs: number, scale: number): Bolt => {
      const ribbons = [
        { r: new Ribbon(segs + 1, { color: 0x6f9fff, core: 0xb8d0ff, intensity: 1.6, opacity: 0.45, along: 0 }), w: 0.55 * scale },
        { r: new Ribbon(segs + 1, { color: 0xc8dcff, core: 0xffffff, intensity: 4, along: 0 }), w: 0.09 * scale },
      ];
      for (const r of ribbons) this.scene.add(r.r.mesh);
      return { ribbons, a: from, b: to, amp, segs };
    };
    const bolts = [mk(a, b, amp, 16, 1)];
    if (branches) {
      for (let i = 0; i < 3; i++) {
        const t = 0.25 + Math.random() * 0.5;
        const from = a.clone().lerp(b, t);
        const to = from.clone().add(new THREE.Vector3((Math.random() - 0.5) * 7, -(2 + Math.random() * 4), (Math.random() - 0.5) * 7));
        bolts.push(mk(from, to, amp * 0.4, 7, 0.45));
      }
    }
    this.strikes.push({ bolts, life, maxLife: life, rejag: 0 });
  }

  private flashAt(p: THREE.Vector3, color: number, intensity: number) {
    this.flash.position.copy(p).add(UP);
    this.flash.color.set(color);
    this.flash.intensity = intensity;
  }

  // ================================================================== element strikes (✌️)
  /** Peace sign: each element's strike lands on the ground target circle. */
  castStrike(element: Element, point: THREE.Vector3, enemy: Enemy | null) {
    const ground = enemy ? new THREE.Vector3(enemy.center.x, heightAt(enemy.center.x, enemy.center.z), enemy.center.z) : point.clone();
    switch (element) {
      case 'wind':
        return this.castLightning(point, enemy);
      case 'fire':
        return this.flamePillar(ground);
      case 'water':
        return this.geyser(ground);
      case 'ice': {
        // A giant icicle drops out of the sky
        const mesh = new THREE.Mesh(icicleGeo, iceMat);
        mesh.castShadow = true;
        mesh.position.copy(ground).setY(ground.y + 18);
        this.scene.add(mesh);
        this.projectiles.push({ kind: 'icicle', element: 'ice', mesh, vel: new THREE.Vector3(0, -40, 0), speed: 40, damage: SPELLS.icicle.damage, aoe: SPELLS.icicle.radius, radius: 0.5, life: 1.2, charge: 0, gravity: 0, target: null });
        sfx.whoosh(0.4);
      }
    }
  }

  private flamePillar(g: THREE.Vector3) {
    const s = SPELLS.flamePillar;
    this.impact(g.clone().setY(g.y + 1), s.radius, s.damage, 6, undefined, UP.clone().multiplyScalar(6), 'fire');
    this.onIgnite(g, s.radius + 1);
    this.addBeam(g.clone().setY(g.y - 0.2), g.clone().setY(g.y + 10), hdr(2.6, 1.1, 0.3), hdr(1.4, 0.35, 0.05), 0.45, 1.5, 0.7);
    this.mark('scorch', g, 2.8, 12);
    this.shockwave(g, 0xff8a3a, 2.2, 5.5, 0.45);
    // A swirling spiral of flame climbing the pillar
    const spin = new THREE.Object3D();
    this.anims.push({
      obj: spin, life: 0.9, max: 0.9,
      tick: (k) => {
        for (let j = 0; j < 3; j++) {
          const a = k * 22 + (j * Math.PI * 2) / 3, h = k * 9 + Math.random() * 1.5, rr = 1.3 * (1 - k * 0.5);
          this.fx.emit(new THREE.Vector3(g.x + Math.cos(a) * rr, g.y + h, g.z + Math.sin(a) * rr), { flame: true, count: 1, color: 0xffb03a, intensity: 1.5, speed: 2, dir: UP, spread: 0.3, life: 0.6, size: 1.5, gravity: -4 });
        }
      },
    });
    this.fx.emit(g, { flame: true, count: 90, color: 0xffb03a, intensity: 1.5, speed: 14, dir: UP, spread: 0.22, life: 1.0, size: 2.6, gravity: 2, drag: 1.2, posJitter: 1.4 });
    this.fx.emit(g, { count: 60, color: 0xffd27a, color2: 0xff3000, intensity: 2.6, speed: 15, dir: UP, spread: 0.35, life: 1.1, size: 0.12, gravity: 4, posJitter: 1.2 });
    this.fx.emit(g, { count: 40, color: 0xffb03a, intensity: 2, speed: 7, life: 0.5, size: 0.4, flat: true, drag: 2.5 });
    this.mist.emit(g.clone().setY(g.y + 4), { count: 14, color: 0x2e2a27, color2: 0x5a524a, alpha: 0.55, speed: 2, life: 2.6, size: 1.6, grow: 1.6, gravity: -1.2, posJitter: 2 });
    this.flashAt(g, 0xff8a3a, 140);
    sfx.flame();
    this.onShake(0.3);
  }

  private icicleImpact(pos: THREE.Vector3) {
    const s = SPELLS.icicle;
    for (const e of [...this.enemies.list]) {
      if (e.center.distanceTo(pos) < s.radius + e.radius) {
        this.enemies.damage(e, s.damage, 'ice');
        this.enemies.freeze(e, s.freeze);
      }
    }
    this.D.damageSphere(pos, 1.6, 3, 6);
    this.onImpact(pos, s.radius);
    this.onExtinguish(pos, s.radius + 1);
    this.terrain.crater(pos.x, pos.z, 1.3, 0.3);
    this.spawnSpikes(pos, 1.8, 8, 1.2);
    this.mark('frost', pos, 3, 7, 0.25);
    this.shockwave(pos, 0x8fdcff, 2, 4.5, 0.4);
    shards.burst(pos.clone().setY(pos.y + 0.6), 12, 8, 0.5);
    this.fx.emit(pos, { count: 60, color: 0xffffff, color2: 0x9fe6ff, intensity: 1.7, speed: 9, life: 0.7, size: 0.12, gravity: 10 });
    this.mist.emit(pos, { count: 14, color: 0xeaf8ff, alpha: 0.6, speed: 3, life: 1.4, size: 1, grow: 1.4, flat: true, drag: 2 });
    sfx.freeze();
    this.onShake(0.35);
  }

  private geyser(g: THREE.Vector3) {
    const s = SPELLS.geyser;
    for (const e of [...this.enemies.list]) {
      const d = Math.hypot(e.center.x - g.x, e.center.z - g.z);
      if (d > s.radius + e.radius) continue;
      this.enemies.soak(e, s.soak);
      this.enemies.push(e, new THREE.Vector3((e.center.x - g.x) * 0.6, s.lift, (e.center.z - g.z) * 0.6));
      this.enemies.damage(e, s.damage, 'water');
    }
    this.onExtinguish(g, s.radius + 2);
    this.D.damageSphere(g.clone().setY(g.y + 1), 1.6, 1, 4, UP.clone().multiplyScalar(10));
    this.addDisc(g, 2.6, 0x3a6a88, 0.55, 0.06, 10);
    this.mark('ripple', g, 3.4, 1.4, 1);
    this.shockwave(g, 0xd8f0ff, 1.2, 5, 0.6);
    const col = new THREE.Mesh(columnGeo, new THREE.MeshStandardMaterial({ color: 0x4aa6e0, emissive: 0x0a2a44, transparent: true, opacity: 0.7, roughness: 0.05, side: THREE.DoubleSide, depthWrite: false }));
    col.position.copy(g);
    this.scene.add(col);
    this.anims.push({
      obj: col, life: 1.3, max: 1.3,
      tick: (k) => {
        const h = 9 * Math.sin(Math.min(1, k * 1.6) * Math.PI * 0.5) * (1 - Math.max(0, k - 0.6) / 0.4);
        col.scale.set(1 + Math.sin(k * 40) * 0.05, Math.max(0.01, h), 1 + Math.cos(k * 37) * 0.05);
        if (k < 0.7) this.mist.emit(g.clone().setY(g.y + h), { count: 6, color: 0xeaf6ff, color2: 0x7ec0ee, alpha: 0.8, speed: 5, life: 0.9, size: 0.3, gravity: 12, grow: 0.5, posJitter: 1 });
      },
    });
    this.mist.emit(g, { count: 40, color: 0xd9f0ff, alpha: 0.7, speed: 6, life: 0.8, size: 0.5, flat: true, grow: 1.4, drag: 2.5 });
    sfx.splash(1.2);
    this.onShake(0.25);
  }

  // ================================================================== element runes (🤏)
  /** A recognised rune. `from` = player's feet, `hand` = where spells leave the hand. */
  castRune(spell: RuneSpell, from: THREE.Vector3, hand: THREE.Vector3, target: THREE.Vector3, strikePoint: THREE.Vector3, enemy: Enemy | null) {
    const flat = new THREE.Vector3(target.x - from.x, 0, target.z - from.z);
    if (flat.lengthSq() < 0.01) flat.set(0, 0, -1);
    flat.normalize();
    switch (spell) {
      case 'sunbeam':
        return this.castBeam(hand.clone(), enemy ? strikePoint.clone() : strikePoint.clone().setY(strikePoint.y + 1));
      case 'meteor':
        return this.castMeteor(target);
      case 'glacier':
        sfx.freeze();
        return this.startSweep('glacier', from.clone().addScaledVector(flat, 1.5), flat, SPELLS.glacier.length, SPELLS.glacier.speed, SPELLS.glacier.width);
      case 'tidalwave': {
        sfx.splash(1.6);
        const s = SPELLS.tidalWave;
        const mesh = new THREE.Mesh(waveGeometry(s.width), new THREE.MeshStandardMaterial({
          color: 0x2f86b8, emissive: 0x08253a, transparent: true, opacity: 0.78, roughness: 0.05, metalness: 0, side: THREE.DoubleSide, depthWrite: false,
        }));
        mesh.rotation.y = Math.atan2(-flat.z, flat.x);
        mesh.renderOrder = 7;
        this.scene.add(mesh);
        return this.startSweep('tidal', from.clone().addScaledVector(flat, 2), flat, s.length, s.speed, s.width, mesh);
      }
      case 'gale':
        sfx.whoosh(1.8);
        return this.startSweep('gale', from.clone().addScaledVector(flat, 1), flat, SPELLS.gale.length, SPELLS.gale.speed, 0);
      case 'blizzard':
        sfx.whoosh(1.2);
        this.mark('frost', target, SPELLS.blizzard.radius * 1.1, SPELLS.blizzard.life + 3, 2);
        return this.startZone('blizzard', target, SPELLS.blizzard.radius, SPELLS.blizzard.life);
      case 'rain':
        sfx.rain();
        this.addDisc(target, SPELLS.rain.radius * 0.8, 0x34586f, 0.5, 0.05, SPELLS.rain.life + 6);
        return this.startZone('rain', target, SPELLS.rain.radius, SPELLS.rain.life);
      case 'thunderstorm':
        sfx.thunder();
        return this.startZone('storm', target, SPELLS.storm.radius, SPELLS.storm.life);
      case 'inferno':
        return this.inferno(target);
      case 'absolutezero':
        return this.absoluteZero(target);
      case 'tsunami':
        return this.tsunami(from, flat, target);
      case 'tempest':
        return this.tempest(from, flat, target);
    }
  }

  // ================================================================== ꩜ spiral runes: the big ones
  private at(t: number, fn: () => void) {
    this.later.push({ t, fn });
  }

  /** Fire: a rain of meteors over a wide area. */
  private inferno(target: THREE.Vector3) {
    const s = SPELLS.inferno;
    this.mark('scorch', target.clone().setY(heightAt(target.x, target.z)), s.radius * 1.3, 18, 2.5);
    this.glowFlash(target.clone().setY(target.y + 18), 0xff6a2a, 3, 26, 1.2);
    for (let i = 0; i < s.meteors; i++) {
      const a = Math.random() * Math.PI * 2, r = i === 0 ? 0 : Math.sqrt(Math.random()) * s.radius;
      const p = target.clone().add(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r));
      this.at(i * s.spacing, () => this.castMeteor(p));
    }
    this.onShake(0.4);
  }

  /** Ice: everything around the target freezes solid, ice erupts in a star of glaciers. */
  private absoluteZero(target: THREE.Vector3) {
    const s = SPELLS.absoluteZero;
    const pos = target.clone().setY(heightAt(target.x, target.z));
    for (const e of [...this.enemies.list]) {
      if (e.center.distanceTo(pos) < s.radius + e.radius) {
        this.enemies.damage(e, s.damage, 'ice');
        this.enemies.freeze(e, s.freeze);
      }
    }
    this.frostNova(pos, 6, 1);
    this.mark('frost', pos, s.radius * 1.2, 16, 1.2);
    this.shockwave(pos, 0xbfeaff, 2.6, s.radius * 1.6, 0.9);
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      this.at(0.15 + k * 0.04, () => this.startSweep('glacier', pos.clone().addScaledVector(dir, 2), dir, s.radius, 26, SPELLS.glacier.width, undefined, 1.5));
    }
    this.at(0.4, () => this.startZone('blizzard', pos, s.radius * 0.8, 5));
    this.mist.emit(pos, { count: 60, color: 0xf2fbff, alpha: 0.6, speed: 9, life: 2.2, size: 2, grow: 1.6, flat: true, drag: 1.8 });
    this.onShake(0.6);
  }

  /** Water: a towering wave rolls out from you, then the sky opens. */
  private tsunami(from: THREE.Vector3, dir: THREE.Vector3, target: THREE.Vector3) {
    const s = SPELLS.tsunami;
    sfx.splash(2);
    const mesh = new THREE.Mesh(waveGeometry(s.width), new THREE.MeshStandardMaterial({
      color: 0x2a7ab0, emissive: 0x08253a, transparent: true, opacity: 0.82, roughness: 0.05, metalness: 0, side: THREE.DoubleSide, depthWrite: false,
    }));
    mesh.scale.set(1, 1.8, 1);
    mesh.rotation.y = Math.atan2(-dir.z, dir.x);
    mesh.renderOrder = 7;
    this.scene.add(mesh);
    this.startSweep('tidal', from.clone().addScaledVector(dir, 1), dir, s.length, s.speed, s.width, mesh, s.power);
    this.at(1.2, () => {
      sfx.rain();
      this.startZone('rain', target, 11, 9);
    });
    this.onShake(0.5);
  }

  /** Wind: three tornadoes and a thunderstorm at once. */
  private tempest(from: THREE.Vector3, dir: THREE.Vector3, target: THREE.Vector3) {
    sfx.thunder();
    this.startSweep('gale', from.clone().addScaledVector(dir, 1), dir, SPELLS.gale.length, SPELLS.gale.speed, 0, undefined, 2);
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2;
      const p = target.clone().add(new THREE.Vector3(Math.cos(a) * 5, 0, Math.sin(a) * 5));
      p.y = heightAt(p.x, p.z);
      const swirl = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
      this.at(0.3 + k * 0.25, () => this.spawnTornado(p, swirl, 1));
    }
    this.at(0.6, () => this.startZone('storm', target, SPELLS.tempest.radius, SPELLS.tempest.life));
    this.onShake(0.4);
  }

  private startSweep(kind: Sweep['kind'], origin: THREE.Vector3, dir: THREE.Vector3, max: number, speed: number, width: number, mesh?: THREE.Mesh, power = 1) {
    this.sweeps.push({ kind, origin, dir, dist: 0, max, speed, width, hit: new Set(), mesh, next: 0, tick: 0, power });
  }
  private startZone(kind: Zone['kind'], pos: THREE.Vector3, r: number, life: number) {
    this.zones.push({ kind, pos: pos.clone(), r, life, max: life, tick: 0, strike: 0.3 });
  }

  /** Ice spikes erupting from the ground around a point. */
  private spawnSpikes(pos: THREE.Vector3, r: number, n: number, maxH: number) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * r;
      const x = pos.x + Math.cos(a) * d, z = pos.z + Math.sin(a) * d;
      const spike = new THREE.Mesh(spikeGeo, iceMat);
      spike.position.set(x, Math.max(heightAt(x, z), WATER_LEVEL) - 0.1, z);
      spike.rotation.set((Math.random() - 0.5) * 0.7, Math.random() * 6, (Math.random() - 0.5) * 0.7);
      const h = 0.5 + Math.random() * maxH * (1 - d / (r + 1));
      spike.scale.set(0.01, 0.01, 0.01);
      spike.castShadow = true;
      this.scene.add(spike);
      this.decals.push({
        mesh: spike, life: 3.5 + Math.random(), maxLife: 4.5, grow: h,
        onEnd: () => this.fx.emit(spike.position.clone().setY(spike.position.y + h * 0.5), { count: 8, color: 0xe6f8ff, intensity: 1.4, speed: 3, life: 0.6, size: 0.15, gravity: 9 }),
      });
    }
  }

  private addBeam(a: THREE.Vector3, b: THREE.Vector3, core: THREE.Color, glow: THREE.Color, coreR: number, glowR: number, life: number) {
    const dir = b.clone().sub(a);
    const len = dir.length();
    const q = new THREE.Quaternion().setFromUnitVectors(UP, dir.normalize());
    const mk = (color: THREE.Color, opacity: number, r: number) => {
      const m = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false }));
      m.position.copy(a).add(b).multiplyScalar(0.5);
      m.quaternion.copy(q);
      m.scale.set(r, len, r);
      m.userData.r = r;
      this.scene.add(m);
      return m;
    };
    this.beams.push({ core: mk(core, 1, coreR), glow: mk(glow, 0.4, glowR), life, maxLife: life });
  }

  private updateSweeps(dt: number) {
    this.gust = null;
    for (let i = this.sweeps.length - 1; i >= 0; i--) {
      const sw = this.sweeps[i];
      sw.dist += sw.speed * dt;
      sw.tick -= dt;
      const front = sw.origin.clone().addScaledVector(sw.dir, sw.dist);
      front.y = heightAt(front.x, front.z);
      const side = new THREE.Vector3(-sw.dir.z, 0, sw.dir.x);
      const fade = Math.min(1, (sw.max - sw.dist) / 4, sw.dist / 2);

      if (sw.kind === 'glacier') {
        const s = SPELLS.glacier;
        while (sw.next <= Math.min(sw.dist, sw.max)) {
          const pt = sw.origin.clone().addScaledVector(sw.dir, sw.next);
          pt.y = heightAt(pt.x, pt.z);
          if (pt.y < -50) break;
          this.spawnSpikes(pt, 0.9, 3, 2.4);
          if (Math.round(sw.next / 1.1) % 3 === 0) this.mark('frost', pt, 2.2, 7, 0.2);
          for (const e of [...this.enemies.list]) {
            if (Math.hypot(e.center.x - pt.x, e.center.z - pt.z) < s.width + e.radius && !sw.hit.has(e)) {
              sw.hit.add(e);
              this.enemies.push(e, new THREE.Vector3(0, 5, 0));
              this.enemies.damage(e, s.damage * sw.power, 'ice');
              this.enemies.freeze(e, s.freeze);
            }
          }
          this.D.damageSphere(pt.clone().setY(pt.y + 0.8), 1.3, 2.5, 4, UP.clone().multiplyScalar(5));
          this.onExtinguish(pt, 1.5);
          this.mist.emit(pt, { count: 3, color: 0xeaf8ff, alpha: 0.5, speed: 1.5, life: 1, size: 0.8, grow: 1.2 });
          sw.next += 1.1;
        }
      } else if (sw.kind === 'tidal') {
        const s = SPELLS.tidalWave;
        const m = sw.mesh!;
        m.position.copy(front);
        m.scale.set(1, Math.max(0.05, fade), 1);
        for (const e of [...this.enemies.list]) {
          const rel = e.center.clone().sub(sw.origin);
          const along = rel.dot(sw.dir), lat = Math.abs(rel.dot(side));
          if (lat > sw.width / 2 + e.radius || along < sw.dist - 3 || along > sw.dist + 1.5) continue;
          // Caught in the wave: carried along with it
          e.knock.x = sw.dir.x * s.speed * 1.1;
          e.knock.z = sw.dir.z * s.speed * 1.1;
          if (!sw.hit.has(e)) {
            sw.hit.add(e);
            this.enemies.soak(e, s.soak);
            this.enemies.push(e, new THREE.Vector3(0, 3, 0));
            this.enemies.damage(e, s.damage * sw.power, 'water');
          }
        }
        if (sw.tick <= 0) {
          sw.tick = 0.15;
          this.D.damageSphere(front.clone().setY(front.y + 1), sw.width * 0.45, 0.8, 4, sw.dir.clone().multiplyScalar(10));
          this.onExtinguish(front, sw.width / 2);
        }
        for (let k = 0; k < 8; k++) {
          const p = front.clone().addScaledVector(side, (Math.random() - 0.5) * sw.width).add(new THREE.Vector3(0, 2.8 * fade + Math.random(), 0)).addScaledVector(sw.dir, 0.8);
          this.mist.emit(p, { count: 1, color: 0xf2fbff, color2: 0x9fd2f0, alpha: 0.75, speed: 3, dir: sw.dir.clone().setY(0.8), spread: 0.6, life: 0.6, size: 0.4, gravity: 8, grow: 0.8 });
        }
        this.gust = { pos: front, dir: sw.dir, strength: fade, r: sw.width * 0.6 };
      } else {
        // Gale: a widening cone of wind
        const s = SPELLS.gale;
        const halfW = Math.tan(s.halfAngle) * sw.dist + 1.5;
        for (const e of [...this.enemies.list]) {
          if (sw.hit.has(e)) continue;
          const rel = e.center.clone().sub(sw.origin);
          const along = rel.dot(sw.dir), lat = Math.abs(rel.dot(side));
          if (along < 0 || along > sw.dist || lat > halfW + e.radius) continue;
          sw.hit.add(e);
          this.enemies.push(e, sw.dir.clone().multiplyScalar(s.push).setY(s.lift));
          this.enemies.damage(e, s.damage * sw.power, 'wind');
        }
        if (sw.tick <= 0) {
          sw.tick = 0.08;
          for (const o of [-0.6, 0, 0.6]) this.D.damageSphere(front.clone().addScaledVector(side, o * halfW).setY(front.y + 1), 1.6, 0.5, 4, sw.dir.clone().multiplyScalar(12));
          this.onFan(front, sw.dir, halfW);
        }
        for (let k = 0; k < 14; k++) {
          const p = sw.origin.clone().addScaledVector(sw.dir, Math.random() * sw.dist).addScaledVector(side, (Math.random() - 0.5) * 2 * halfW);
          p.y = heightAt(p.x, p.z) + 0.3 + Math.random() * 2.5;
          const leaf = k % 4 === 0;
          this.mist.emit(p, { count: 1, color: leaf ? 0x6f9a4a : 0xf0f6f2, alpha: leaf ? 0.9 : 0.28, speed: 16, dir: sw.dir, spread: 0.1, life: 0.35, size: leaf ? 0.12 : 0.6, grow: 0.5, drag: 0.5 });
        }
        this.gust = { pos: front, dir: sw.dir, strength: fade, r: halfW + 3 };
      }

      if (sw.dist >= sw.max || front.y < -50) {
        if (sw.mesh) {
          this.scene.remove(sw.mesh);
          sw.mesh.geometry.dispose();
          (sw.mesh.material as THREE.Material).dispose();
        }
        this.sweeps.splice(i, 1);
      }
    }
  }

  private updateZones(dt: number) {
    for (let i = this.zones.length - 1; i >= 0; i--) {
      const z = this.zones[i];
      z.life -= dt;
      z.tick -= dt;
      const k = Math.max(0, Math.min(1, z.life, (z.max - z.life) * 2));
      const rnd = (h: number) => {
        const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * z.r;
        const x = z.pos.x + Math.cos(a) * d, zz = z.pos.z + Math.sin(a) * d;
        return new THREE.Vector3(x, heightAt(x, zz) + h, zz);
      };
      const inside = (e: Enemy) => Math.hypot(e.center.x - z.pos.x, e.center.z - z.pos.z) < z.r + e.radius;

      if (z.kind === 'blizzard') {
        const s = SPELLS.blizzard;
        const wind = new THREE.Vector3(1, -0.35, 0.4).normalize();
        for (let n = 0; n < 14 * k; n++) this.mist.emit(rnd(2 + Math.random() * 6), { count: 1, color: 0xffffff, alpha: 0.9, speed: 5, dir: wind, spread: 0.4, life: 1.4, size: 0.1, grow: 0, drag: 0.2, gravity: 1 });
        if (Math.random() < 0.4 * k) this.mist.emit(rnd(1), { count: 1, color: 0xeef8ff, alpha: 0.22, speed: 1.5, dir: wind, life: 2.5, size: 4, grow: 0.6 });
        for (const e of this.enemies.list) {
          if (!inside(e)) continue;
          this.enemies.chill(e, s.chillPerSec * dt);
          this.enemies.damage(e, s.dps * dt, 'ice', true);
        }
        if (z.tick <= 0) {
          z.tick = 0.5;
          this.onExtinguish(z.pos, z.r);
        }
      } else {
        // Rain cloud / storm cloud
        const storm = z.kind === 'storm';
        if (Math.random() < 0.7) this.mist.emit(rnd(11 + Math.random() * 2), { count: 1, color: storm ? 0x22252d : 0x4a5160, color2: storm ? 0x3a3d48 : 0x6a7282, alpha: 0.55 * k, speed: 0.6, life: 2.4, size: 4 + Math.random() * 3, grow: 0.5, drag: 0.5 });
        const drops = (storm ? 10 : 28) * k;
        for (let n = 0; n < drops; n++) this.mist.emit(rnd(9 + Math.random() * 2), { count: 1, color: 0xaec8e0, alpha: 0.7, speed: 20, dir: new THREE.Vector3(0.1, -1, 0.05), spread: 0.02, life: 0.5, size: 0.06, grow: 0, drag: 0, gravity: 10 });
        if (Math.random() < 0.6 * k) this.mist.emit(rnd(0.1), { count: 2, color: 0xd9ecff, alpha: 0.6, speed: 1.2, dir: UP, spread: 1, life: 0.3, size: 0.12, grow: 0, gravity: 6 });
        for (const e of this.enemies.list) if (inside(e)) this.enemies.soak(e, storm ? 4 : 8);
        if (z.tick <= 0) {
          z.tick = 0.5;
          this.onExtinguish(z.pos, z.r);
        }
        if (storm) {
          z.strike -= dt;
          if (z.strike <= 0 && k > 0.3) {
            z.strike = SPELLS.storm.interval * (0.6 + Math.random() * 0.8);
            const targets = this.enemies.list.filter(inside).sort((a, b) => Number(b.wet > 0) - Number(a.wet > 0));
            const e = targets.length ? targets[Math.floor(Math.random() * Math.min(2, targets.length))] : null;
            const hit = e ? e.center.clone() : rnd(0);
            const cloud = hit.clone().add(new THREE.Vector3((Math.random() - 0.5) * 4, 12, (Math.random() - 0.5) * 4));
            this.addStrike(cloud, hit, 1.6, 0.3, true);
            this.flashAt(hit, 0xbcd4ff, 70);
            this.glowFlash(hit, 0x9fc8ff, 2.5, 3.5, 0.25);
            this.fx.emit(hit, { count: 30, color: 0xffffff, color2: 0x6fb6ff, intensity: 2.6, speed: 7, life: 0.4, size: 0.2, gravity: 8 });
            if (e) this.enemies.damage(e, SPELLS.storm.damage, 'lightning');
            this.D.damageSphere(hit, 1.2, 1.5, 4);
            this.onIgnite(hit, 1);
            sfx.zap();
            this.onShake(0.12);
          }
        }
      }

      if (z.life <= 0) this.zones.splice(i, 1);
    }
  }

  private updateAnims(dt: number) {
    for (let i = this.anims.length - 1; i >= 0; i--) {
      const a = this.anims[i];
      a.life -= dt;
      a.tick(1 - Math.max(0, a.life) / a.max);
      if (a.life <= 0) {
        a.end?.();
        this.scene.remove(a.obj);
        this.anims.splice(i, 1);
      }
    }
  }

  // ------------------------------------------------------------------ update
  update(dt: number) {
    for (let i = this.later.length - 1; i >= 0; i--) {
      const l = this.later[i];
      l.t -= dt;
      if (l.t <= 0) {
        this.later.splice(i, 1);
        l.fn();
      }
    }
    this.updateProjectiles(dt);
    this.updateTornadoes(dt);
    this.updateSweeps(dt);
    this.updateZones(dt);
    this.updateAnims(dt);

    this.time += dt;
    for (let i = this.strikes.length - 1; i >= 0; i--) {
      const s = this.strikes[i];
      s.life -= dt;
      s.rejag -= dt;
      // Flickers: bright, dim, bright again, then fades
      const k = Math.max(0, s.life / s.maxLife);
      const flick = k * (0.6 + 0.4 * Math.abs(Math.sin(s.life * 70)));
      for (const b of s.bolts) {
        const pts = s.rejag <= 0 || !b.ribbons[0].r.mesh.userData.done ? jagged(b.a, b.b, b.segs, b.amp) : null;
        for (const rb of b.ribbons) {
          rb.r.mat.uniforms.uOpacity.value = (rb.r.mat.userData.base ??= rb.r.mat.uniforms.uOpacity.value) * flick;
          if (pts) {
            rb.r.set(pts, (u) => rb.w * (1 - u * 0.35), this.eye);
            rb.r.mesh.userData.done = true;
          }
        }
      }
      if (s.rejag <= 0) s.rejag = 0.05;
      if (s.life <= 0) {
        for (const b of s.bolts) for (const rb of b.ribbons) {
          this.scene.remove(rb.r.mesh);
          rb.r.dispose();
        }
        this.strikes.splice(i, 1);
      }
    }
    for (let i = this.fading.length - 1; i >= 0; i--) {
      const t = this.fading[i];
      if (!t.update(null, this.eye, this.time, dt)) {
        this.scene.remove(t.mesh);
        t.ribbon.dispose();
        this.fading.splice(i, 1);
      }
    }

    for (let i = this.beams.length - 1; i >= 0; i--) {
      const b = this.beams[i];
      b.life -= dt;
      const k = Math.max(0, b.life / b.maxLife);
      for (const m of [b.core, b.glow]) {
        const r = (m.userData.r as number) ?? 0.5;
        m.scale.x = m.scale.z = r * (0.3 + 0.7 * k) * (1 + Math.sin(b.life * 60) * 0.08);
        (m.material as THREE.MeshBasicMaterial).opacity = (m === b.core ? 1 : 0.4) * k;
      }
      if (b.life <= 0) {
        for (const m of [b.core, b.glow]) {
          this.scene.remove(m);
          (m.material as THREE.Material).dispose();
        }
        this.beams.splice(i, 1);
      }
    }

    for (let i = this.decals.length - 1; i >= 0; i--) {
      const d = this.decals[i];
      d.life -= dt;
      if (d.grow !== undefined) {
        // Ice spike: shoots up fast, then sinks/shrinks at the end
        const age = d.maxLife - d.life;
        const k = Math.min(1, age / 0.15) * Math.min(1, d.life / 0.3);
        d.mesh.scale.set(Math.max(0.01, k), Math.max(0.01, d.grow * k), Math.max(0.01, k));
      } else {
        const mat = (d.mesh as THREE.Mesh).material as THREE.MeshStandardMaterial;
        if (mat.userData.base === undefined) mat.userData.base = mat.opacity;
        const age = d.maxLife - d.life;
        mat.opacity = mat.userData.base * Math.min(1, d.life / 2) * (d.growIn ? Math.min(1, age / (d.growIn * 0.5)) : 1);
        // Frost spreads out from the middle; ripples keep spreading as they fade
        if (d.growIn) {
          const g = d.mesh.userData.ripple ? 0.3 + age / d.growIn : 0.25 + 0.75 * Math.min(1, age / d.growIn);
          d.mesh.scale.set(g, 1, g);
        }
        // Embers in a scorch mark glow, then cool down
        if (d.ember) mat.emissiveIntensity = 2.2 * Math.max(0, 1 - age / 2.5);
      }
      if (d.life <= 0) {
        d.onEnd?.();
        this.scene.remove(d.mesh);
        if (d.grow === undefined) {
          ((d.mesh as THREE.Mesh).material as THREE.Material).dispose();
          (d.mesh as THREE.Mesh).geometry.dispose();
        }
        this.decals.splice(i, 1);
      }
    }

    this.flash.intensity *= Math.exp(-dt * 12);
    const orb = this.projectiles.find((p) => p.kind === 'orb');
    if (orb) this.orbLight.position.copy(orb.mesh.position);
    this.orbLight.intensity = orb ? 25 + 50 * orb.charge : 0;
    const met = this.projectiles.find((p) => p.kind === 'meteor');
    if (met) this.meteorLight.position.copy(met.mesh.position);
    this.meteorLight.intensity = met ? 120 : this.meteorLight.intensity * Math.exp(-dt * 6);
  }

  private updateProjectiles(dt: number) {
    const tmp = new THREE.Vector3();
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life -= dt;
      if (p.target?.alive) {
        tmp.copy(p.target.center).sub(p.mesh.position).setLength(p.speed);
        p.vel.lerp(tmp, Math.min(1, dt * (p.kind === 'bolt' ? 7 : 3))).setLength(p.speed);
      }
      p.vel.y -= p.gravity * dt;

      // Two sub-steps so fast bolts don't tunnel through thin walls
      let hitEnemy: Enemy | null = null;
      let hitPiece: Piece | null = null;
      let hitGround = false;
      for (let step = 0; step < 2 && !hitEnemy && !hitPiece && !hitGround; step++) {
        p.mesh.position.addScaledVector(p.vel, dt / 2);
        const pos = p.mesh.position;
        if (p.kind !== 'meteor' && p.kind !== 'icicle') {
          for (const e of this.enemies.list) {
            if (e.center.distanceTo(pos) >= e.radius + p.radius) continue;
            if (p.pierced) {
              // Wind blade: shove everything it passes through, keep flying
              if (!p.pierced.has(e)) {
                p.pierced.add(e);
                const s = SPELLS.windBlade;
                this.enemies.push(e, p.vel.clone().setY(0).setLength(s.push).setY(s.lift));
                this.enemies.damage(e, s.damage, 'wind');
                this.mist.emit(e.center, { count: 8, color: 0xe8f2ea, alpha: 0.45, speed: 4, dir: p.vel.clone().normalize(), spread: 0.6, life: 0.6, size: 0.5 });
              }
            } else {
              hitEnemy = e;
              break;
            }
          }
        }
        hitPiece = this.D.pointHit(pos, p.radius * (p.pierced ? 0.4 : 1));
        hitGround = pos.y < heightAt(pos.x, pos.z) || (p.element === 'water' && pos.y < WATER_LEVEL && Math.hypot(pos.x, pos.z) < WORLD_R);
      }
      const pos = p.mesh.position;
      this.trail(p, dt);
      p.trail?.update(pos, this.eye, this.time, dt);

      if (hitEnemy || hitPiece || hitGround || p.life <= 0) {
        this.explode(p, hitEnemy, hitPiece);
        this.scene.remove(p.mesh);
        if (p.trail) {
          p.trail.released = true;
          this.fading.push(p.trail);
        }
        if (p.marker) this.scene.remove(p.marker);
        this.projectiles.splice(i, 1);
      } else if (p.pierced) {
        p.fanT = (p.fanT ?? 0) - dt;
        if (p.fanT <= 0) {
          p.fanT = 0.1;
          this.onFan(pos, p.vel.clone().normalize(), 2.5);
        }
      }
    }
  }

  private trail(p: Projectile, dt: number) {
    const pos = p.mesh.position;
    if (p.kind === 'icicle') {
      this.mist.emit(pos.clone().setY(pos.y + 2), { count: 2, color: 0xeaf8ff, alpha: 0.4, speed: 0.5, life: 0.6, size: 0.6, grow: 1 });
      return;
    }
    if (p.kind === 'booger') {
      p.mesh.rotation.x += dt * 9;
      p.mesh.rotation.y += dt * 6;
      const w = 1 + Math.sin(p.life * 40) * 0.12;
      p.mesh.scale.set(w, 1 / w, w);
      if (Math.random() < 0.5) this.mist.emit(pos, { count: 1, color: 0x9cc23a, color2: 0x6a8a1a, alpha: 0.85, speed: 0.3, life: 0.6, size: 0.07, gravity: 8, grow: 0 });
      return;
    }
    if (p.kind === 'meteor') {
      p.mesh.rotation.x += dt * 2;
      p.mesh.rotation.z += dt * 1.4;
      this.fx.emit(pos, { flame: true, count: 8, color: 0xffb03a, intensity: 1.5, speed: 2, life: 0.7, size: 2.4, gravity: -2, posJitter: 1.6 });
      this.fx.emit(pos, { count: 4, color: 0xffd27a, color2: 0xff3a00, intensity: 3, speed: 3, life: 0.8, size: 0.12, posJitter: 2 });
      this.mist.emit(pos, { count: 2, color: 0x3a3330, alpha: 0.5, speed: 1, life: 2, size: 1.6, grow: 1.5, posJitter: 1.5 });
      (p.marker!.material as THREE.MeshBasicMaterial).opacity = 0.5 + Math.sin(p.life * 30) * 0.3;
      return;
    }
    const big = p.kind === 'orb';
    switch (p.element) {
      case 'fire':
        if (big) {
          p.mesh.rotation.y += dt * 4;
          this.fx.emit(pos, { flame: true, count: 4, color: 0xffb03a, intensity: 1.4, speed: 1, life: 0.5, size: 1.1 + p.charge * 1.0, gravity: -3, posJitter: p.radius });
          this.mist.emit(pos, { count: 1, color: 0x3a3330, alpha: 0.4, speed: 0.4, life: 1.2, size: 0.6, grow: 1.4 });
        } else {
          this.fx.emit(pos, { flame: true, count: 2, color: 0xffb03a, intensity: 1.5, speed: 0.5, life: 0.3, size: 0.7, gravity: -3, posJitter: 0.12 });
          this.fx.emit(pos, { count: 1, color: 0xffd27a, color2: 0xff4a10, intensity: 3, speed: 0.6, life: 0.35, size: 0.1, posJitter: 0.1 });
        }
        break;
      case 'ice':
        if (!big) {
          p.mesh.quaternion.setFromUnitVectors(Z, tmpDir.copy(p.vel).normalize());
          p.mesh.rotateZ(p.life * 14);
        }
        else { p.mesh.rotation.x += dt * 2; p.mesh.rotation.y += dt * 3; }
        this.fx.emit(pos, { count: big ? 3 : 1, color: 0xeaf9ff, color2: 0x8fd8ff, intensity: 1.5, speed: 0.4, life: 0.5, size: big ? 0.2 : 0.1, posJitter: p.radius });
        if (big) this.mist.emit(pos, { count: 1, color: 0xeaf8ff, alpha: 0.35, speed: 0.3, life: 1, size: 0.7, grow: 1 });
        break;
      case 'water': {
        const t = performance.now() / 1000;
        if (big) p.mesh.scale.set(1 + Math.sin(t * 14) * 0.08, 1 + Math.cos(t * 11) * 0.08, 1 + Math.sin(t * 9) * 0.08).multiplyScalar(0.25 + 0.45 * p.charge);
        if (!big) {
          p.mesh.quaternion.setFromUnitVectors(Z, tmpDir.copy(p.vel).normalize());
          p.mesh.scale.set(1.3, 1.3, 2.6);
        }
        if (Math.random() < (big ? 1 : 0.4)) this.mist.emit(pos, { count: big ? 2 : 1, color: 0xcfe9ff, color2: 0x5fb0f0, alpha: 0.8, speed: 0.5, life: 0.4, size: big ? 0.2 : 0.09, gravity: 9, grow: 0, posJitter: p.radius });
        break;
      }
      case 'wind':
        if (!big) {
          p.mesh.lookAt(tmpDir.copy(pos).add(p.vel));
          p.mesh.rotateZ(Math.sin(p.life * 20) * 0.1);
        } else p.mesh.rotation.y += dt * 10;
        this.mist.emit(pos, { count: big ? 3 : 1, color: 0xe9f3ec, alpha: 0.35, speed: big ? 3 : 1, life: 0.5, size: big ? 0.5 : 0.35, posJitter: p.radius });
        break;
    }
  }

  private explode(p: Projectile, hit: Enemy | null, piece: Piece | null) {
    const pos = p.mesh.position;
    if (p.kind === 'icicle') return this.icicleImpact(pos.clone().setY(Math.max(pos.y, heightAt(pos.x, pos.z))));
    if (p.kind === 'booger') {
      const s = SPELLS.booger;
      if (hit) {
        this.enemies.damage(hit, s.damage, 'physical');
        hit.wet = Math.max(hit.wet, s.slow); // sticky: slows it down
        this.enemies.push(hit, p.vel.clone().setY(0).setLength(3));
      }
      if (piece) this.D.damagePiece(piece, 1, p.vel.clone().setLength(2));
      this.mist.emit(pos, { count: 40, color: 0xb0d84a, color2: 0x6a8a1a, alpha: 0.9, speed: 5, life: 0.7, size: 0.14, gravity: 12, grow: 0 });
      this.mist.emit(pos, { count: 12, color: 0x9cc23a, alpha: 0.7, speed: 2.5, life: 0.5, size: 0.4, flat: true, grow: 1.2, drag: 3 });
      sfx.splat();
      return;
    }
    if (p.kind === 'meteor') {
      const s = SPELLS.meteor;
      this.impact(pos, s.radius, s.damage, 16, { r: s.craterRadius, depth: s.craterDepth }, undefined, 'fire');
      this.onIgnite(pos, s.radius + 1);
      this.fx.emit(pos, { flame: true, count: 110, color: 0xffb03a, intensity: 1.6, speed: 13, life: 1.3, size: 3.2, gravity: -3, drag: 2.6, posJitter: 2 });
      this.fx.emit(pos, { count: 160, color: 0xffd27a, color2: 0xff3a00, intensity: 3.5, speed: 18, life: 1.2, size: 0.18, gravity: 9 });
      this.fx.emit(pos, { count: 160, color: 0xffffff, color2: 0xffa36b, intensity: 2.5, speed: 16, life: 0.8, size: 0.5, flat: true, drag: 2 });
      this.mist.emit(pos, { count: 60, color: 0x4a4038, color2: 0x8a7a6a, alpha: 0.7, speed: 6, life: 3.5, size: 2.6, grow: 1.6, gravity: -0.8, posJitter: 3, drag: 1.2 });
      this.flashAt(pos, 0xffa050, 400);
      this.glowFlash(pos, 0xffa050, 3, 16, 0.4);
      this.shockwave(pos, 0xffa050, 2.6, 16, 0.7);
      this.mark('scorch', pos, 6.5, 20);
      sfx.boom(1.6);
      this.onShake(1.2);
      return;
    }

    if (p.kind === 'bolt') {
      switch (p.element) {
        case 'fire':
          if (hit) this.enemies.damage(hit, p.damage, 'fire');
          if (piece) this.D.damagePiece(piece, p.damage, p.vel.clone().setLength(4));
          this.D.damageSphere(pos, 0.6, 0.5, 3);
          if (Math.random() < 0.4) this.onIgnite(pos, 0.7);
          this.fx.emit(pos, { flame: true, count: 10, color: 0xffb03a, intensity: 1.5, speed: 3.5, life: 0.5, size: 1.1, gravity: -3, drag: 3 });
          this.glowFlash(pos, 0xff8a3a, 2.4, 2.2, 0.2);
          this.shockwave(pos, 0xff9a50, 1.8, 1.8, 0.3);
          if (!hit) this.mark('scorch', pos, 0.9, 6);
          this.fx.emit(pos, { count: 14, color: 0xffd27a, color2: 0xff3a00, intensity: 3, speed: 5, life: 0.45, size: 0.1, gravity: 5 });
          this.mist.emit(pos, { count: 2, color: 0x3a3330, alpha: 0.4, speed: 1, life: 1.2, size: 0.6, grow: 1.5, gravity: -0.5 });
          return;
        case 'ice':
          if (hit) {
            this.enemies.damage(hit, p.damage, 'ice');
            this.enemies.chill(hit, 1);
          }
          if (piece) this.D.damagePiece(piece, 0.7, p.vel.clone().setLength(2));
          this.onExtinguish(pos, 1.3);
          this.fx.emit(pos, { count: 18, color: 0xffffff, color2: 0x9fe6ff, intensity: 1.6, speed: 5, life: 0.5, size: 0.1, gravity: 9 });
          shards.burst(pos, 5, 4, 0.22);
          this.glowFlash(pos, 0x9fe6ff, 1.6, 1.6, 0.2);
          if (!hit) this.mark('frost', pos, 1, 5, 0.15);
          this.mist.emit(pos, { count: 3, color: 0xeaf8ff, alpha: 0.5, speed: 1, life: 0.9, size: 0.5, grow: 1.2 });
          return;
        case 'water': {
          const s = SPELLS.waterJet;
          if (hit) {
            this.enemies.soak(hit, s.soak);
            this.enemies.push(hit, p.vel.clone().setY(0).setLength(s.push));
            this.enemies.damage(hit, s.damage, 'water', true);
          }
          this.onExtinguish(pos, 1.3);
          this.mist.emit(pos, { count: 14, color: 0xd9f0ff, color2: 0x5fb0f0, alpha: 0.85, speed: 3.5, dir: UP, spread: 1.2, life: 0.5, size: 0.12, gravity: 12, grow: 0 });
          if (!hit) this.mark('ripple', pos, 1, 0.8, 0.6);
          return;
        }
        case 'wind':
          if (piece) this.D.damageSphere(pos, 0.9, 0.6, 5, p.vel.clone().setLength(6));
          this.mist.emit(pos, { count: 8, color: 0xe9f3ec, alpha: 0.4, speed: 3, life: 0.6, size: 0.6, grow: 1.4 });
          this.shockwave(pos, 0xe0fff0, 0.9, 2.2, 0.3);
          return;
      }
    }

    // Big spells (fist → open)
    switch (p.element) {
      case 'fire':
        this.impact(pos, p.aoe, p.damage, 8 + p.charge * 8, { r: p.aoe * 0.7, depth: 0.3 + 0.9 * p.charge }, undefined, 'fire');
        this.onIgnite(pos, p.aoe * 0.9);
        this.fx.emit(pos, { flame: true, count: 40 + p.charge * 60, color: 0xffb03a, intensity: 1.6, speed: 5 + p.aoe * 2, life: 1.1, size: 2 + p.aoe * 0.3, gravity: -3, drag: 2.8, posJitter: p.aoe * 0.3 });
        this.fx.emit(pos, { count: 50 + p.charge * 70, color: 0xffd27a, color2: 0xff3a00, intensity: 3, speed: 6 + p.aoe * 2, life: 0.9, size: 0.14, gravity: 4 });
        this.fx.emit(pos, { count: 40 + p.charge * 60, color: 0xffffff, color2: 0xffa36b, intensity: 2.2, speed: 5 + p.aoe * 3, life: 0.6, size: 0.3, flat: true, drag: 3 });
        this.mist.emit(pos, { count: 14 + p.charge * 20, color: 0x3a3330, color2: 0x6a5e52, alpha: 0.65, speed: 3, life: 2.4, size: 1.6, grow: 1.6, gravity: -0.8, posJitter: p.aoe * 0.6 });
        this.flashAt(pos, 0xff9a50, 60 + 120 * p.charge);
        this.glowFlash(pos, 0xff8a3a, 2.6, p.aoe * 2.4, 0.3);
        this.shockwave(pos, 0xff9a50, 2.4, p.aoe * 1.8, 0.45);
        this.mark('scorch', pos, p.aoe * 0.9, 14);
        sfx.boom(p.charge);
        this.onShake(0.2 + p.charge * 0.6);
        return;
      case 'ice':
        this.frostNova(pos.clone().setY(heightAt(pos.x, pos.z)), p.aoe + 0.5, p.charge);
        return;
      case 'water':
        this.tidal(pos, p.aoe + 1, p.charge);
        return;
      case 'wind':
        this.spawnTornado(new THREE.Vector3(pos.x, heightAt(pos.x, pos.z), pos.z), p.vel, p.charge);
        return;
    }
  }

  private updateTornadoes(dt: number) {
    for (let i = this.tornadoes.length - 1; i >= 0; i--) {
      const t = this.tornadoes[i];
      t.life -= dt;
      const strength = Math.max(0, Math.min(1, t.life, (t.max - t.life) * 3));
      // Wander forward
      t.vel.x += (Math.random() - 0.5) * dt * 6;
      t.vel.z += (Math.random() - 0.5) * dt * 6;
      t.vel.setLength(SPELLS.tornado.speed);
      t.pos.addScaledVector(t.vel, dt);
      if (Math.hypot(t.pos.x, t.pos.z) > WORLD_R - 4) t.vel.multiplyScalar(-1);
      t.pos.y = heightAt(t.pos.x, t.pos.z);
      t.group.position.copy(t.pos);
      t.funnels.forEach((f, k) => {
        f.rotation.y += dt * (k ? -9 : 7);
        f.scale.set(strength, 0.3 + strength * 0.7, strength);
        const m = f.material as THREE.MeshBasicMaterial;
        m.map!.offset.y -= dt * 1.5;
        m.color.set(t.fiery ? 0xffa060 : 0xb9c4bd);
      });

      // Suck monsters in, spin them around and fling them up
      for (const e of [...this.enemies.list]) {
        const dx = t.pos.x - e.center.x, dz = t.pos.z - e.center.z;
        const d = Math.hypot(dx, dz);
        if (d > t.r * 1.8) continue;
        const inX = dx / (d || 1), inZ = dz / (d || 1);
        const k = strength * dt;
        this.enemies.push(e, new THREE.Vector3(inX * 10 * k - inZ * 14 * k, d < t.r ? 9 * strength : 0, inZ * 10 * k + inX * 14 * k));
        this.enemies.damage(e, 0.6 * dt, 'wind', true);
        if (t.fiery) this.enemies.ignite(e, 1.5);
      }

      t.tick -= dt;
      if (t.tick <= 0) {
        t.tick = 0.25;
        // Rips up light stuff: leaves, hay, fences, roof tiles
        this.D.damageSphere(t.pos.clone().setY(t.pos.y + 1.5), t.r * 0.55, 0.5 * strength, 5, UP.clone().multiplyScalar(7));
        this.onImpact(t.pos, t.r * 0.6);
        if (this.isBurning(t.pos.x, t.pos.z)) t.fiery = true;
        if (t.fiery) this.onIgnite(t.pos, 1.6);
        this.onFan(t.pos, t.vel.clone().normalize(), t.r + 2);
      }
      // Swirling dust / leaves / embers
      for (let k = 0; k < 6; k++) {
        const a = Math.random() * Math.PI * 2, rr = (0.2 + Math.random() * 0.8) * t.r * strength, h = Math.random() * 8 * strength;
        const p = new THREE.Vector3(t.pos.x + Math.cos(a) * rr * (0.4 + h / 10), t.pos.y + h, t.pos.z + Math.sin(a) * rr * (0.4 + h / 10));
        const tang = new THREE.Vector3(-Math.sin(a), 0.4, Math.cos(a));
        if (t.fiery && k < 3) this.fx.emit(p, { flame: true, count: 1, color: 0xffb03a, intensity: 1.5, speed: 6, dir: tang, spread: 0.2, life: 0.55, size: 1.6 });
        else this.mist.emit(p, { count: 1, color: k % 3 ? 0xb8ab96 : 0x6f9a4a, alpha: 0.32, speed: 7, dir: tang, spread: 0.2, life: 0.5, size: k % 3 ? 0.7 : 0.15, grow: 0.6, drag: 0.5 });
      }

      if (t.life <= 0) {
        this.scene.remove(t.group);
        for (const f of t.funnels) {
          f.geometry.dispose();
          (f.material as THREE.Material).dispose();
        }
        this.tornadoes.splice(i, 1);
      }
    }
  }

  clear() {
    this.later = [];
    for (const p of this.projectiles) {
      this.scene.remove(p.mesh);
      if (p.marker) this.scene.remove(p.marker);
      if (p.trail) this.scene.remove(p.trail.mesh);
    }
    this.projectiles = [];
    for (const s of this.strikes) for (const b of s.bolts) for (const rb of b.ribbons) this.scene.remove(rb.r.mesh);
    this.strikes = [];
    for (const t of this.fading) this.scene.remove(t.mesh);
    this.fading = [];
    for (const b of this.beams) this.scene.remove(b.core, b.glow);
    this.beams = [];
    for (const d of this.decals) this.scene.remove(d.mesh);
    this.decals = [];
    for (const t of this.tornadoes) this.scene.remove(t.group);
    this.tornadoes = [];
    for (const sw of this.sweeps) if (sw.mesh) this.scene.remove(sw.mesh);
    this.sweeps = [];
    this.zones = [];
    for (const a of this.anims) this.scene.remove(a.obj);
    this.anims = [];
  }
}

const tmpDir = new THREE.Vector3();
