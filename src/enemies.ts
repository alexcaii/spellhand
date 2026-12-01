import * as THREE from 'three';
import { heightAt, WATER_LEVEL, WORLD_R } from './terrain';
import type { ParticleSystem } from './particles';
import { frozenCaseGeo, makeIceMaterial, shards } from './fxkit';
import { buildLook, SKINS, type Look, type SkinInfo } from './monsters';
import type { SkinId } from './biomes';

export type EnemyKind = 'blob' | 'wisp' | 'brute';
/** What kind of damage hit a monster; elements interact with status effects. */
export type DamageType = 'fire' | 'ice' | 'water' | 'wind' | 'lightning' | 'physical';

interface Stats {
  hp: number;
  speed: number;
  radius: number;
  score: number;
  scale: number;
  damage: number;
  color: number;
  emissive: number;
  burst: number;
  /** Notices the player within this distance (m) and starts chasing. */
  sight: number;
}

export interface SpawnOptions {
  skin?: SkinId;
  hpMul?: number;
  dmgMul?: number;
  speedMul?: number;
  coins?: number;
}

/** Tweak these to rebalance the game. */
export const ENEMY_STATS: Record<EnemyKind, Stats> = {
  blob: { hp: 2, speed: 2.1, radius: 0.8, score: 10, scale: 1, damage: 10, color: 0x51307a, emissive: 0x1a0830, burst: 0xc26bff, sight: 13 },
  wisp: { hp: 1, speed: 3.3, radius: 0.65, score: 15, scale: 1, damage: 8, color: 0x1f3f52, emissive: 0x0a2a2a, burst: 0x6ff7d0, sight: 17 },
  brute: { hp: 7, speed: 1.25, radius: 1.35, score: 40, scale: 1.75, damage: 25, color: 0x35204f, emissive: 0x140622, burst: 0xff5bd6, sight: 11 },
};

/** How monsters behave when they're not chasing you. */
export const ROAM = {
  radius: 14, // wander this far from where they spawned
  speed: 0.38, // × normal speed while wandering
  pauseMin: 1, // seconds standing around between strolls
  pauseMax: 3.5,
  giveUpDistance: 2.2, // × sight: chase stops when you get this far away…
  giveUpAfter: 4, // …for this many seconds
  alertRadius: 10, // hitting a monster alerts others this close to it
};

/** Status effect tuning. */
export const STATUS = {
  chillToFreeze: 3, // ice shard hits needed to freeze (1 if the monster is wet)
  wetSlow: 0.55, // speed multiplier while soaked
  frozenDamageMul: 2, // hits on a frozen monster
  wetLightningMul: 2,
  burnDps: 1,
  fallDamage: 1.5, // landing hard after being flung by a tornado
};

const iceGeo = frozenCaseGeo;
const iceMat = makeIceMaterial(0xcff3ff, 0.5);
iceMat.depthWrite = false;
const WHITE = new THREE.Color(1, 1, 1);
const FROST = new THREE.Color(0.75, 0.92, 1.1);
const WET = new THREE.Color(0.2, 0.35, 0.6);

const DEATH_POP = 0.14;
const easeOutBack = (t: number) => 1 + 2.7 * Math.pow(t - 1, 3) + 1.7 * Math.pow(t - 1, 2);

/** "Gloomlings": the little shadow creatures pouring out of the portal. */
export class Enemy {
  readonly group = new THREE.Group();
  readonly body: THREE.Object3D;
  readonly skin: SkinId;
  readonly maxHp: number;
  readonly center = new THREE.Vector3();
  readonly stats: Stats;
  hp: number;
  alive = true;
  flash = 0;
  smashCd = 0;
  // Status effects (seconds remaining)
  frozen = 0;
  wet = 0;
  burn = 0;
  chill = 0;
  /** Seconds since the last ice hit (chill only wears off after a pause). */
  chillT = 0;
  /** Sideways shove (m/s), decays with friction. */
  readonly knock = new THREE.Vector3();
  airY = 0;
  airVel = 0;
  /** Set when the monster lands hard; the system applies fall damage. */
  landedHard = false;
  /** What last hurt it (decides the death effect). */
  lastType: DamageType = 'physical';
  diedFrozen = false;
  /** Death "pop" timer (seconds). */
  dying = 0;
  /** Chasing the player (otherwise wandering around its home). */
  chasing = false;
  /** Set for one frame when it notices the player (the system shows a "!" and plays a sound). */
  noticed = false;
  readonly home = new THREE.Vector3();
  private readonly roamTo = new THREE.Vector3();
  private roamWait = Math.random() * 2;
  private lostT = 0;
  private moving = false;
  private readonly mat: THREE.MeshStandardMaterial;
  private readonly baseColor: THREE.Color;
  private readonly baseEmissive: THREE.Color;
  private readonly speed: number;
  private readonly bodyY: number;
  private readonly ice: THREE.Mesh;
  private t = Math.random() * 10;
  private readonly phase = Math.random() * Math.PI * 2;
  private grow = 0;
  private faceX = 0;
  private faceZ = 0;
  readonly look: Look;
  readonly skinInfo: SkinInfo;
  /** Damage dealt when it reaches you. */
  readonly damage: number;
  /** Coins it drops. */
  readonly coins: number;

  constructor(
    readonly kind: EnemyKind,
    pos: THREE.Vector3,
    o: SpawnOptions,
  ) {
    const s = (this.stats = ENEMY_STATS[kind]);
    this.skin = o.skin ?? (kind === 'blob' ? 'gloomling' : kind);
    this.skinInfo = SKINS[this.skin];
    this.hp = this.maxHp = s.hp * (o.hpMul ?? 1);
    this.damage = s.damage * (o.dmgMul ?? 1);
    this.coins = o.coins ?? 0;
    this.speed = s.speed * (o.speedMul ?? 1);
    this.look = buildLook(this.skin, kind);
    this.mat = this.look.mat;
    this.body = this.look.body;
    this.baseColor = this.mat.color.clone();
    this.baseEmissive = this.mat.emissive.clone();
    this.bodyY = this.look.bodyY;
    this.body.position.y = this.bodyY;
    this.ice = new THREE.Mesh(iceGeo, iceMat);
    this.ice.visible = false;
    this.ice.scale.setScalar(kind === 'wisp' ? 1.05 : 1.4);
    this.ice.rotation.set(Math.random() * 0.4, Math.random() * 6, Math.random() * 0.4);
    this.ice.position.y = this.bodyY;
    this.ice.renderOrder = 6;
    this.group.add(this.body, this.ice);
    this.group.position.copy(pos);
    this.group.scale.setScalar(0.01);
    this.center.copy(pos);
    this.home.copy(pos);
    this.roamTo.copy(pos);
  }

  /** Start chasing (seen the player, got hit, or a friend got hit). */
  alert() {
    if (this.chasing || !this.alive) return;
    this.chasing = true;
    this.noticed = true;
    this.lostT = 0;
  }

  /** Pick a new spot to stroll to, near home, on dry land. */
  newRoamTarget() {
    for (let i = 0; i < 8; i++) {
      const a = Math.random() * Math.PI * 2, r = 3 + Math.random() * ROAM.radius;
      const x = this.home.x + Math.cos(a) * r, z = this.home.z + Math.sin(a) * r;
      if (Math.hypot(x, z) > WORLD_R - 6 || heightAt(x, z) < WATER_LEVEL + 0.3) continue;
      this.roamTo.set(x, 0, z);
      return;
    }
    this.roamTo.copy(this.home);
  }

  get radius() {
    return this.stats.radius;
  }

  update(dt: number, player: THREE.Vector3) {
    this.t += dt;
    this.grow = Math.min(1, this.grow + dt * 2.2);
    this.frozen = Math.max(0, this.frozen - dt);
    this.wet = Math.max(0, this.wet - dt);
    this.burn = Math.max(0, this.burn - dt);
    this.chillT += dt;
    if (this.chillT > 1.5) this.chill = Math.max(0, this.chill - dt * 0.6);
    const p = this.group.position;
    const frozen = this.frozen > 0;

    // Notice the player when they come close; give up if they get well away for a while
    const toPlayer = Math.hypot(player.x - p.x, player.z - p.z);
    if (!this.chasing && toPlayer < this.stats.sight && this.grow >= 1) this.alert();
    if (this.chasing) {
      this.lostT = toPlayer > this.stats.sight * ROAM.giveUpDistance ? this.lostT + dt : 0;
      if (this.lostT > ROAM.giveUpAfter) {
        this.chasing = false;
        this.home.set(p.x, 0, p.z);
        this.roamWait = 1;
      }
    }
    // Where to go: the player (with a lazy side-to-side weave), or a stroll around home
    this.moving = false;
    let tx = player.x, tz = player.z, pace = 1;
    if (!this.chasing) {
      tx = this.roamTo.x;
      tz = this.roamTo.z;
      pace = ROAM.speed;
      if (Math.hypot(tx - p.x, tz - p.z) < 0.8) {
        this.roamWait -= dt;
        if (this.roamWait <= 0) {
          this.roamWait = ROAM.pauseMin + Math.random() * (ROAM.pauseMax - ROAM.pauseMin);
          this.newRoamTarget();
        }
        pace = 0;
      }
    }
    if (!frozen && pace > 0) {
      const dx = tx - p.x, dz = tz - p.z;
      const len = Math.hypot(dx, dz) || 1;
      const fx = dx / len, fz = dz / len;
      const w = this.chasing ? Math.sin(this.t * 0.9 + this.phase) * 0.65 * Math.min(1, len / 8) : 0;
      const slow = (this.wet > 0 ? STATUS.wetSlow : 1) * (1 - Math.min(0.5, this.chill * 0.15));
      const sp = this.speed * this.grow * slow * pace * (this.airY > 0 ? 0.2 : 1);
      p.x += (fx - fz * w) * sp * dt;
      p.z += (fz + fx * w) * sp * dt;
      this.moving = true;
    }
    this.faceX = tx;
    this.faceZ = tz;
    // Knockback (frozen monsters slide like ice cubes, so less friction)
    p.x += this.knock.x * dt;
    p.z += this.knock.z * dt;
    this.knock.multiplyScalar(Math.exp(-dt * (frozen ? 1.2 : this.airY > 0 ? 0.6 : 3.5)));

    // Airborne (tornado / tidal burst)
    if (this.airY > 0 || this.airVel > 0) {
      this.airVel -= 18 * dt;
      this.airY += this.airVel * dt;
      if (this.airY <= 0) {
        if (this.airVel < -9) this.landedHard = true;
        this.airY = 0;
        this.airVel = 0;
      }
    }

    const g = heightAt(p.x, p.z);
    this.look.animate(this.t, frozen ? 0 : this.moving ? (this.chasing ? 1 : 0.5) : 0);
    if (frozen && this.mat.userData.uniforms) this.mat.userData.uniforms.uTime.value = this.t;
    else if (this.mat.userData.uniforms) this.mat.userData.uniforms.uTime.value = this.t;
    if (this.kind === 'wisp') {
      p.y = g + 2.4 + this.airY + (frozen ? 0 : Math.sin(this.t * 2.3 + this.phase) * 0.45);
      if (!frozen && (this.skin === 'wisp' || this.skin === 'emberwisp')) {
        this.body.rotation.y += dt * 2;
        this.body.rotation.x += dt * 1.3;
      } else if (!frozen) this.body.rotation.y = Math.sin(this.t * 0.8) * 0.3;
    } else {
      p.y = g + this.airY;
      if (!frozen && this.airY <= 0) {
        // Hop while moving (slower, smaller hops while strolling); just breathe while standing still
        const roam = this.chasing ? 1 : 0.6;
        const hop = Math.abs(Math.sin(this.t * (this.kind === 'brute' ? 3.2 : 5.5) * roam + this.phase)) * (this.moving ? roam : 0.12);
        this.body.position.y = this.bodyY + hop * (this.kind === 'brute' ? 0.35 : 0.7);
        const sq = 1 - hop;
        this.body.scale.set(1 + sq * 0.18, 1 - sq * 0.22, 1 + sq * 0.18);
      } else if (this.airY > 0) {
        this.body.rotation.x += dt * 8; // tumbling through the air
      }
    }
    if (!frozen && (this.moving || this.chasing)) {
      // Turn smoothly toward where it's going
      const want = Math.atan2(this.faceX - p.x, this.faceZ - p.z);
      let d = want - this.group.rotation.y;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.group.rotation.y += d * Math.min(1, dt * (this.chasing ? 10 : 4));
    }
    this.group.scale.setScalar(Math.max(0.01, this.stats.scale * easeOutBack(this.grow)));

    // Look: frozen = pale blue in an ice block, wet = dark and glossy, burning = glowing orange
    this.ice.visible = frozen;
    this.flash = Math.max(0, this.flash - dt * 5);
    this.mat.color.copy(this.baseColor);
    if (frozen) this.mat.color.lerp(FROST, 0.6);
    else if (this.wet > 0) this.mat.color.lerp(WET, 0.45);
    this.mat.roughness = this.wet > 0 ? 0.15 : 0.5;
    this.mat.emissive.copy(this.baseEmissive);
    if (this.burn > 0) this.mat.emissive.setRGB(0.9, 0.3, 0.05).multiplyScalar(0.6 + Math.sin(this.t * 20) * 0.3);
    this.mat.emissive.lerp(WHITE, this.flash);
    this.center.set(p.x, p.y + this.body.position.y * this.stats.scale, p.z);
  }

  /** Death pop: swell up and flash white for a split second before bursting. k goes 0 → 1. */
  pop(k: number) {
    this.group.scale.setScalar(this.stats.scale * (1 + k * 0.5));
    this.body.scale.set(1 + k * 0.2, 1 - k * 0.15, 1 + k * 0.2);
    this.mat.emissive.setRGB(2.5, 2.5, 2.5);
    this.ice.visible = false;
  }

  dispose() {
    this.look.dispose();
  }
}

export class EnemySystem {
  readonly list: Enemy[] = [];
  onKill: (e: Enemy, type: DamageType) => void = () => {};
  /** Any spell landed a hit (for the hit marker). */
  onHit: (e: Enemy) => void = () => {};
  private readonly dyingList: Enemy[] = [];
  /** Brutes call this when they bump into a building: smash it. */
  onSmash: (e: Enemy) => void = () => {};
  /** A monster noticed the player and started chasing. */
  onNotice: (e: Enemy) => void = () => {};
  private readonly prevPos = new THREE.Vector3();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly particles: ParticleSystem,
    private readonly mist: ParticleSystem,
  ) {}

  /** Your damage multiplier (hand + Power upgrade). */
  powerMul = 1;

  spawn(kind: EnemyKind, pos: THREE.Vector3, o: SpawnOptions = {}) {
    const e = new Enemy(kind, pos, o);
    this.scene.add(e.group);
    this.list.push(e);
    this.particles.emit(pos.clone().setY(pos.y + 1), {
      count: 30, color: e.skinInfo.spawn, color2: 0x3a0a6a, intensity: 2.5, speed: 3, life: 0.8, size: 0.35, gravity: -1,
    });
    this.mist.emit(pos.clone().setY(pos.y + 0.6), { count: 6, color: 0x3a1f52, alpha: 0.6, speed: 1, life: 1.6, size: 1.2, grow: 1.5, gravity: -0.4 });
    return e;
  }

  // ------------------------------------------------------------ status effects
  freeze(e: Enemy, seconds: number) {
    if (!e.alive) return;
    if (e.skinInfo.noFreeze) {
      // Frost creatures shrug it off (and take only a little ice damage)
      seconds *= 0.25;
      if (seconds < 1) return;
    }
    if (e.frozen <= 0) {
      this.mist.emit(e.center, { count: 14, color: 0xe6f8ff, alpha: 0.7, speed: 2, life: 1, size: 0.6, grow: 1.5 });
      this.particles.emit(e.center, { count: 24, color: 0xffffff, color2: 0x9fe6ff, intensity: 1.8, speed: 3, life: 0.6, size: 0.08, posJitter: e.radius * 1.5 });
    }
    e.frozen = Math.max(e.frozen, seconds);
    e.burn = 0;
    e.chill = 0;
  }
  /** One ice hit: builds up chill until the monster freezes (instantly if it's wet). */
  chill(e: Enemy, amount: number) {
    if (e.skinInfo.noFreeze) return;
    if (e.wet > 0) return this.freeze(e, 4.5);
    e.chill += amount;
    e.chillT = 0;
    if (e.chill >= STATUS.chillToFreeze) this.freeze(e, 3.5);
  }
  soak(e: Enemy, seconds: number) {
    e.wet = Math.max(e.wet, seconds);
    if (e.burn > 0) {
      e.burn = 0;
      this.mist.emit(e.center, { count: 10, color: 0xf2f2f2, alpha: 0.6, speed: 1.5, life: 1.2, size: 0.8, grow: 2, gravity: -1 });
    }
  }
  ignite(e: Enemy, seconds: number) {
    if (e.frozen > 0) {
      e.frozen = 0; // fire melts the ice
      this.mist.emit(e.center, { count: 14, color: 0xf2f2f2, alpha: 0.6, speed: 1.5, life: 1.2, size: 0.8, grow: 2, gravity: -1 });
      return;
    }
    if (e.wet > 0 || e.skinInfo.noBurn) return;
    e.burn = Math.max(e.burn, seconds);
  }
  /** Shove a monster. Positive y throws it into the air. */
  push(e: Enemy, impulse: THREE.Vector3) {
    const k = e.kind === 'brute' ? 0.45 : 1;
    e.knock.x += impulse.x * k;
    e.knock.z += impulse.z * k;
    if (impulse.y > 0 && e.kind !== 'wisp') {
      e.airVel = Math.max(e.airVel, impulse.y * k);
      if (e.airY <= 0) e.airY = 0.01;
    }
  }

  update(dt: number, player: THREE.Vector3, onReach: (e: Enemy) => void, collide: (pos: THREE.Vector3, r: number) => boolean) {
    for (let i = this.dyingList.length - 1; i >= 0; i--) {
      const e = this.dyingList[i];
      e.dying -= dt;
      e.pop(1 - Math.max(0, e.dying) / DEATH_POP);
      if (e.dying <= 0) {
        this.deathFx(e);
        this.scene.remove(e.group);
        e.dispose();
        this.dyingList.splice(i, 1);
      }
    }
    for (let i = this.list.length - 1; i >= 0; i--) {
      const e = this.list[i];
      this.prevPos.copy(e.group.position);
      e.update(dt, player);
      if (!e.alive) continue;
      if (e.noticed) {
        e.noticed = false;
        // A little "!" of light over its head
        this.particles.emit(e.center.clone().setY(e.center.y + 1.2 * e.stats.scale), { count: 14, color: 0xff4d6d, color2: 0xffd0d8, intensity: 2.6, speed: 2.2, dir: new THREE.Vector3(0, 1, 0), spread: 0.35, life: 0.45, size: 0.16, gravity: 3 });
        this.onNotice(e);
      }
      // Wandering walkers turn back from walls and trees instead of walking through them
      if (!e.chasing && e.kind !== 'wisp' && e.airY <= 0 && collide(e.group.position, e.radius * 0.8)) {
        e.group.position.x = this.prevPos.x;
        e.group.position.z = this.prevPos.z;
        e.newRoamTarget();
      }
      // Chasing brutes smash through buildings in their way
      if (e.chasing && e.kind === 'brute' && e.airY <= 0 && e.frozen <= 0 && collide(e.group.position, e.radius * 0.8)) {
        e.smashCd -= dt;
        if (e.smashCd <= 0) {
          e.smashCd = 0.7;
          this.onSmash(e);
        }
      }
      if (e.landedHard) {
        e.landedHard = false;
        this.mist.emit(e.group.position, { count: 8, color: 0xbfae94, alpha: 0.5, speed: 2, life: 1.2, size: 0.9, flat: true });
        this.damage(e, STATUS.fallDamage, 'physical');
        if (!e.alive) continue;
      }
      if (e.burn > 0) {
        this.damage(e, STATUS.burnDps * dt, 'physical', true);
        if (!e.alive) continue;
        if (Math.random() < 0.6) this.particles.emit(e.center, { flame: true, count: 1, color: 0xffb03a, intensity: 1.3, speed: 0.5, life: 0.6, size: 1, gravity: -3, posJitter: e.radius });
      }
      if (e.wet > 0 && Math.random() < 0.25) this.mist.emit(e.center, { count: 1, color: 0x7ec8ff, alpha: 0.8, speed: 0.3, life: 0.6, size: 0.12, gravity: 9, posJitter: e.radius, grow: 0 });
      if (e.frozen > 0 && Math.random() < 0.08) this.particles.emit(e.center, { count: 1, color: 0xd8f6ff, intensity: 1.6, speed: 0.4, life: 0.8, size: 0.1, posJitter: e.radius * 1.4 });
      if (e.frozen <= 0) this.trailFx(e);
      const d = Math.hypot(e.group.position.x - player.x, e.group.position.z - player.z);
      if (e.chasing && e.frozen <= 0 && e.airY <= 0 && d < 1.8 + e.radius * 0.5) {
        this.burst(e, 0xff4d6d);
        this.remove(i);
        onReach(e);
      }
    }
  }

  /** Each kind of monster leaves its own wake: sparks, snow, flames, shadow. */
  private trailFx(e: Enemy) {
    const r = Math.random();
    switch (e.skin) {
      case 'wisp':
        if (r < 0.6) this.particles.emit(e.center, { count: 1, color: 0x6ff7d0, intensity: 2, speed: 0.3, life: 0.6, size: 0.25 });
        break;
      case 'icewraith':
        if (r < 0.5) this.particles.emit(e.center, { count: 1, color: 0xe6f8ff, color2: 0x8fd8ff, intensity: 1.8, speed: 0.4, life: 1.0, size: 0.12, gravity: 1.5, posJitter: 0.4 });
        if (r < 0.08) this.mist.emit(e.center, { count: 1, color: 0xeaf6ff, alpha: 0.35, speed: 0.2, life: 1.4, size: 0.8, grow: 1.5, gravity: 0.3 });
        break;
      case 'emberwisp':
        if (r < 0.55) this.particles.emit(e.center, { flame: true, count: 1, color: 0xffb03a, intensity: 1.3, speed: 0.6, life: 0.55, size: 1.1, gravity: -3, posJitter: 0.25 });
        if (r < 0.2) this.particles.emit(e.center, { count: 1, color: 0xffc070, color2: 0xff5a10, intensity: 3, speed: 1.5, life: 1, size: 0.06, gravity: -2 });
        break;
      case 'magmaslime':
      case 'golem':
        if (r < 0.12) this.particles.emit(e.center, { count: 1, color: 0xffa040, color2: 0xff4a0a, intensity: 2.8, speed: 1.2, dir: new THREE.Vector3(0, 1, 0), spread: 0.6, life: 1.3, size: 0.07, gravity: -1.5, posJitter: e.radius });
        if (r < 0.04) this.mist.emit(e.center, { count: 1, color: 0x2a2220, alpha: 0.4, speed: 0.5, life: 2, size: 0.8, grow: 2, gravity: -1 });
        break;
      case 'shade':
        if (r < 0.35) this.mist.emit(e.center, { count: 1, color: 0x0a0612, color2: 0x2a1a40, alpha: 0.55, speed: 0.4, life: 1.2, size: 0.7, grow: 1.4, gravity: -0.6, posJitter: e.radius * 0.8 });
        break;
      case 'watcher':
        if (r < 0.3) this.particles.emit(e.center, { count: 1, color: 0xc08bff, color2: 0xff6ad8, intensity: 2.2, speed: 0.3, life: 0.8, size: 0.12, posJitter: 0.4 });
        break;
      case 'demon':
        if (r < 0.25) this.particles.emit(e.center, { flame: true, count: 1, color: 0xff6a2a, intensity: 1.1, speed: 0.4, life: 0.5, size: 0.9, gravity: -3, posJitter: e.radius * 0.6 });
        break;
      case 'yeti':
      case 'frostling':
        if (r < 0.06) this.mist.emit(e.center.clone().setY(e.center.y + 0.3), { count: 1, color: 0xffffff, alpha: 0.4, speed: 0.6, life: 0.9, size: 0.3, grow: 1.6, gravity: -0.3 });
        break;
    }
  }

  /** Hurt a monster. Elements interact with its status (frozen shatters, wet conducts lightning…). */
  damage(e: Enemy, amount: number, type: DamageType = 'physical', quiet = false) {
    if (!e.alive) return;
    let a = amount * this.powerMul * (e.skinInfo.resist[type] ?? 1);
    const wasFrozen = e.frozen > 0;
    if (wasFrozen && type !== 'fire') a *= STATUS.frozenDamageMul;
    if (type === 'lightning' && e.wet > 0) a *= STATUS.wetLightningMul;
    if (type === 'fire') this.ignite(e, 2.5);
    if (type === 'fire' && e.wet > 0) a *= 0.5;
    e.hp -= a;
    if (!quiet) {
      e.flash = 1;
      this.particles.emit(e.center, { count: 8, color: 0xffffff, intensity: 2, speed: 4, life: 0.3, size: 0.2 });
    }
    e.lastType = type;
    if (!quiet) this.onHit(e);
    // Getting hurt makes it (and its friends nearby) come for you
    if (!e.chasing) {
      e.alert();
      for (const o of this.list) if (o !== e && o.group.position.distanceToSquared(e.group.position) < ROAM.alertRadius ** 2) o.alert();
    }
    if (e.hp <= 0) {
      // Start the death pop; the burst happens a moment later in update()
      e.alive = false;
      e.diedFrozen = wasFrozen;
      e.dying = DEATH_POP;
      this.list.splice(this.list.indexOf(e), 1);
      this.dyingList.push(e);
      this.onKill(e, type);
    }
  }

  /** Element-flavoured death burst. */
  private deathFx(e: Enemy) {
    const c = e.center;
    const big = e.kind === 'brute' ? 1.8 : 1;
    // Always: a bright ring and the monster's spirit escaping upward
    this.particles.emit(c, { count: Math.round(36 * big), color: 0xffffff, color2: e.skinInfo.burst, intensity: 2.6, speed: 9, life: 0.45, size: 0.28, flat: true, drag: 3 });
    this.particles.emit(c, { count: Math.round(14 * big), color: e.skinInfo.burst, color2: 0xffffff, intensity: 2.4, speed: 3, dir: new THREE.Vector3(0, 1, 0), spread: 0.5, life: 1.2, size: 0.35, gravity: -2 });
    if (e.diedFrozen || e.lastType === 'ice') {
      this.particles.emit(c, { count: Math.round(50 * big), color: 0xe6f8ff, color2: 0x8fd8ff, intensity: 1.8, speed: 9, life: 1, size: 0.14, gravity: 10 });
      shards.burst(c, Math.round(12 * big), 8, 0.5 * big);
      this.mist.emit(c, { count: 14, color: 0xeaf8ff, alpha: 0.6, speed: 2.5, life: 1.3, size: 1, grow: 1.5 });
    } else if (e.lastType === 'fire' || e.burn > 0) {
      // Burnt to ash: a last gout of flame, embers and a puff of black smoke
      this.particles.emit(c, { flame: true, count: Math.round(14 * big), color: 0xffb03a, intensity: 1.4, speed: 2.5, life: 0.8, size: 1.6 * big, gravity: -4, drag: 2, posJitter: e.radius });
      this.particles.emit(c, { count: Math.round(50 * big), color: 0xffb03a, color2: 0xff3000, intensity: 2.2, speed: 5, dir: new THREE.Vector3(0, 1, 0), spread: 0.9, life: 1.2, size: 0.12, gravity: -1.5 });
      this.mist.emit(c, { count: Math.round(16 * big), color: 0x1e1a18, color2: 0x3a3430, alpha: 0.7, speed: 1.8, life: 2.2, size: 1, grow: 1.8, gravity: -1 });
    } else if (e.lastType === 'water' || e.wet > 0) {
      this.mist.emit(c, { count: Math.round(60 * big), color: 0xd9f0ff, color2: 0x5fb0f0, alpha: 0.85, speed: 7, dir: new THREE.Vector3(0, 1, 0), spread: 1.3, life: 0.9, size: 0.2, gravity: 14, grow: 0.3 });
      this.burst(e, e.skinInfo.burst);
    } else if (e.lastType === 'lightning') {
      this.particles.emit(c, { count: Math.round(60 * big), color: 0xffffff, color2: 0x6fb6ff, intensity: 3, speed: 10, life: 0.5, size: 0.18, gravity: 6 });
      this.mist.emit(c, { count: 8, color: 0x2a2a30, alpha: 0.6, speed: 1.5, life: 1.6, size: 0.9, grow: 1.6, gravity: -0.8 });
    } else if (e.lastType === 'wind') {
      this.mist.emit(c, { count: Math.round(22 * big), color: 0xf0f6f2, alpha: 0.5, speed: 6, life: 0.8, size: 0.8, flat: true, grow: 1.2, drag: 2 });
      this.burst(e, e.skinInfo.burst);
    } else this.burst(e, e.skinInfo.burst);
  }

  private burst(e: Enemy, color: number) {
    this.particles.emit(e.center, {
      count: e.kind === 'brute' ? 80 : 40, color, color2: 0x2a0a4a, intensity: 2.5, speed: 7, life: 0.9, size: 0.4, gravity: 6,
    });
    this.mist.emit(e.center, { count: 8, color: 0x2a1640, alpha: 0.6, speed: 2, life: 1.4, size: 1, grow: 1.6, gravity: -0.5 });
  }

  private remove(i: number) {
    if (i < 0) return;
    const e = this.list[i];
    e.alive = false;
    this.scene.remove(e.group);
    e.dispose();
    this.list.splice(i, 1);
  }

  clear() {
    while (this.list.length) this.remove(this.list.length - 1);
    for (const e of this.dyingList) {
      this.scene.remove(e.group);
      e.dispose();
    }
    this.dyingList.length = 0;
  }
}
