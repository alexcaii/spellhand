import * as THREE from 'three';
import { WORLD_R, heightAt, type Terrain } from './terrain';
import type { Destructibles, Piece } from './destructibles';
import type { ParticleSystem } from './particles';
import { windUniforms, type Grass } from './grass';
import { sfx } from './sfx';
import type { Enemy, EnemySystem } from './enemies';

/** Tweak to make fire wilder or tamer. */
export const FIRE = {
  cell: 2, // metres per fire cell
  burnTime: 5, // seconds a patch of grass burns
  spread: 0.1, // spread chance per second to a neighbour (scaled by fuel and wind)
  pieceBurnRate: 0.45, // hp lost per second by burning wood / leaves
  maxCells: 350, // safety cap
  enemyDps: 2,
  playerDps: 6,
};

const FLAMMABLE = new Set(['wood', 'leaves', 'pine', 'trunk', 'hay', 'cloth', 'barrel']);
const CHAR = new THREE.Color(0x2a1d16);
const EMBER = new THREE.Color(1.6, 0.5, 0.1);
const TICK = 0.25;

/** Grass fire on a coarse grid + burning breakable pieces. Fire spreads, chars, and burns things down. */
export class FireSystem {
  private readonly G: number;
  private readonly state: Uint8Array; // 0 unburnt, 1 burning, 2 burnt
  private readonly timer: Float32Array;
  private burning: number[] = [];
  private readonly pieces = new Map<Piece, { start: THREE.Color }>();
  private readonly light = new THREE.PointLight(0xff7a2a, 0, 35, 1.4);
  private tickT = 0;
  private readonly tmp = new THREE.Vector3();

  constructor(
    scene: THREE.Object3D,
    private terrain: Terrain,
    private D: Destructibles,
    private readonly particles: ParticleSystem,
    private grass: Grass,
    private readonly smoke: ParticleSystem,
  ) {
    this.G = Math.ceil((2 * WORLD_R) / FIRE.cell);
    this.state = new Uint8Array(this.G * this.G);
    this.timer = new Float32Array(this.G * this.G);
    this.wetUntil = new Float32Array(this.G * this.G);
    scene.add(this.light);
  }

  private readonly wetUntil: Float32Array;
  private time = 0;

  /** A new world: forget every fire and point at the new ground. */
  setWorld(terrain: Terrain, D: Destructibles, grass: Grass) {
    this.terrain = terrain;
    this.D = D;
    this.grass = grass;
    this.state.fill(0);
    this.timer.fill(0);
    this.wetUntil.fill(0);
    this.burning = [];
    this.pieces.clear();
    this.light.intensity = 0;
  }

  /** Water / ice: put out fires within r and leave the ground too wet to burn for a while. */
  extinguish(at: THREE.Vector3, r: number) {
    if (r <= 0) return;
    let steam = 0;
    for (let dz = -r; dz <= r; dz += FIRE.cell) {
      for (let dx = -r; dx <= r; dx += FIRE.cell) {
        if (dx * dx + dz * dz > r * r + 1) continue;
        const id = this.cellIndex(at.x + dx, at.z + dz);
        if (id < 0) continue;
        this.wetUntil[id] = this.time + 15;
        if (this.state[id] === 1) {
          this.state[id] = 2;
          steam++;
        }
      }
    }
    if (steam) this.burning = this.burning.filter((id) => this.state[id] === 1);
    for (const p of [...this.pieces.keys()]) {
      if (Math.hypot(p.pos.x - at.x, p.pos.z - at.z) < r + 1 && p.pos.y - at.y < r + 3) {
        this.pieces.delete(p);
        steam++;
      }
    }
    if (steam) {
      this.smoke.emit(at.clone().setY(at.y + 0.5), { count: Math.min(40, 6 + steam * 3), color: 0xf4f4f4, alpha: 0.6, speed: 1.5, life: 2, size: 1.2, grow: 1.8, gravity: -1.2, posJitter: r });
      sfx.steam();
    }
  }

  /** Wind: flames near `at` leap downwind. */
  fan(at: THREE.Vector3, dir: THREE.Vector3, r: number) {
    for (const id of this.burning) {
      const c = this.centre(id, this.tmp);
      if (Math.hypot(c.x - at.x, c.z - at.z) > r) continue;
      for (let k = 1; k <= 2; k++) {
        if (Math.random() < 0.5 / k) this.igniteCell(this.cellIndex(c.x + dir.x * FIRE.cell * k, c.z + dir.z * FIRE.cell * k));
      }
    }
  }

  get active() {
    return this.burning.length + this.pieces.size;
  }

  private cellIndex(x: number, z: number) {
    const i = Math.floor((x + WORLD_R) / FIRE.cell), j = Math.floor((z + WORLD_R) / FIRE.cell);
    return i < 0 || j < 0 || i >= this.G || j >= this.G ? -1 : j * this.G + i;
  }
  private centre(id: number, out: THREE.Vector3) {
    const i = id % this.G, j = Math.floor(id / this.G);
    const x = -WORLD_R + (i + 0.5) * FIRE.cell, z = -WORLD_R + (j + 0.5) * FIRE.cell;
    return out.set(x, heightAt(x, z), z);
  }
  private fuel(id: number) {
    const c = this.centre(id, this.tmp);
    return this.grass.densityAt(c.x, c.z);
  }
  private igniteCell(id: number) {
    if (id < 0 || this.state[id] !== 0 || this.wetUntil[id] > this.time || this.burning.length >= FIRE.maxCells || this.fuel(id) < 0.12) return;
    this.state[id] = 1;
    this.timer[id] = FIRE.burnTime * (0.7 + Math.random() * 0.6);
    this.burning.push(id);
  }

  ignitePiece(p: Piece) {
    if (!p.alive || this.pieces.has(p) || !FLAMMABLE.has(p.kind.name)) return;
    this.pieces.set(p, { start: p.color.clone() });
  }

  /** Set fire to grass around a point and to flammable pieces within r. */
  ignite(at: THREE.Vector3, r: number) {
    if (at.y - heightAt(at.x, at.z) < 2.5) {
      for (let dz = -r; dz <= r; dz += FIRE.cell) {
        for (let dx = -r; dx <= r; dx += FIRE.cell) {
          if (dx * dx + dz * dz <= r * r + 1) this.igniteCell(this.cellIndex(at.x + dx, at.z + dz));
        }
      }
    }
    for (const p of this.D.query(at.x - r, at.z - r, at.x + r, at.z + r)) {
      if (p.max.y > at.y - r - 1 && p.min.y < at.y + r + 1) this.ignitePiece(p);
    }
  }

  burningAt(x: number, z: number) {
    const id = this.cellIndex(x, z);
    return id >= 0 && this.state[id] === 1;
  }

  update(dt: number, enemies: EnemySystem, playerPos: THREE.Vector3, onPlayerBurn: (dmg: number) => void) {
    this.tickT += dt;
    this.time += dt;
    if (this.tickT >= TICK) {
      this.tickT -= TICK;
      this.tick(enemies, playerPos, onPlayerBurn);
    }
    this.effects();
  }

  private tick(enemies: EnemySystem, playerPos: THREE.Vector3, onPlayerBurn: (dmg: number) => void) {
    const wind = windUniforms.uWind.value;
    const wl = Math.max(1e-3, wind.length());
    const c = new THREE.Vector3();
    const next: number[] = [];
    for (const id of this.burning) {
      this.timer[id] -= TICK;
      const i = id % this.G, j = Math.floor(id / this.G);
      // Spread to neighbours, much faster downwind
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          if (!di && !dj) continue;
          const ni = i + di, nj = j + dj;
          if (ni < 0 || nj < 0 || ni >= this.G || nj >= this.G) continue;
          const nid = nj * this.G + ni;
          if (this.state[nid] !== 0) continue;
          const align = (di * wind.x + dj * wind.y) / (wl * Math.hypot(di, dj));
          const chance = FIRE.spread * TICK * this.fuel(nid) * (1 + align * 0.8) * (di && dj ? 0.7 : 1);
          if (Math.random() < chance) this.igniteCell(nid);
        }
      }
      // Catch anything wooden standing in the flames
      this.centre(id, c);
      if (Math.random() < 0.15) {
        for (const p of this.D.query(c.x - 1, c.z - 1, c.x + 1, c.z + 1)) if (p.min.y < c.y + 1.5) this.ignitePiece(p);
      }
      if (this.timer[id] <= 0) {
        this.state[id] = 2;
        // Scorch: grass gone, ground darkened, small plants burnt away
        this.terrain.crater(c.x, c.z, FIRE.cell * 0.9, 0);
      } else next.push(id);
    }
    this.burning = next;

    for (const [p, info] of this.pieces) {
      if (!p.alive) { this.pieces.delete(p); continue; }
      p.hp -= FIRE.pieceBurnRate * TICK;
      const charK = Math.min(1, 0.25 + Math.max(0, 1 - p.hp / 2));
      this.D.tint(p, info.start.clone().lerp(CHAR, charK));
      // Spread to neighbouring pieces and to the ground underneath
      if (Math.random() < 0.2) {
        for (const q of this.D.query(p.min.x - 0.5, p.min.z - 0.5, p.max.x + 0.5, p.max.z + 0.5)) {
          if (q !== p && q.min.y < p.max.y + 0.5 && q.max.y > p.min.y - 0.5 && Math.random() < 0.25) this.ignitePiece(q);
        }
      }
      if (p.min.y < heightAt(p.pos.x, p.pos.z) + 1 && Math.random() < 0.1) this.igniteCell(this.cellIndex(p.pos.x, p.pos.z));
      if (p.hp <= 0) {
        p.color.copy(EMBER);
        this.pieces.delete(p);
        this.D.damagePiece(p, 1000, new THREE.Vector3((Math.random() - 0.5) * 2, 1, (Math.random() - 0.5) * 2));
      }
    }

    // Burning hurts
    for (const e of [...enemies.list]) {
      if (e.kind !== 'wisp' && this.burningAt(e.group.position.x, e.group.position.z)) enemies.damage(e as Enemy, FIRE.enemyDps * TICK, 'fire', true);
    }
    if (this.burningAt(playerPos.x, playerPos.z)) onPlayerBurn(FIRE.playerDps * TICK);
  }

  private effects() {
    const n = this.burning.length;
    if (n === 0 && this.pieces.size === 0) {
      this.light.intensity *= 0.9;
      return;
    }
    const c = this.tmp;
    const avg = new THREE.Vector3();
    const prob = Math.min(1, 22 / Math.max(1, n)); // flame budget: ~22 grass flames per frame
    for (const id of this.burning) {
      this.centre(id, c);
      avg.add(c);
      if (Math.random() < prob) {
        c.y += 0.3;
        this.particles.emit(c, { flame: true, count: 1, color: 0xffb03a, intensity: 1.1, speed: 0.5, life: 0.9, size: 1.5, gravity: -3, posJitter: FIRE.cell * 0.7, drag: 1.5 });
        if (Math.random() < 0.12) this.smoke.emit(c.clone().setY(c.y + 1.2), { count: 1, color: 0x2e2a27, color2: 0x5a524a, alpha: 0.45, speed: 0.6, life: 3.5, size: 1.4, grow: 2.2, gravity: -1.4, posJitter: FIRE.cell, drag: 0.6 });
        if (Math.random() < 0.06) this.particles.emit(c, { count: 1, color: 0xffc070, color2: 0xff6a20, intensity: 3, speed: 2.5, life: 1.6, size: 0.06, gravity: -2.5, posJitter: FIRE.cell, drag: 0.8 });
      }
    }
    const pprob = Math.min(1, 14 / Math.max(1, this.pieces.size)); // ~14 flames per frame on burning objects
    for (const p of this.pieces.keys()) {
      if (Math.random() > pprob) continue;
      c.set(THREE.MathUtils.lerp(p.min.x, p.max.x, Math.random()), THREE.MathUtils.lerp(p.min.y, p.max.y, Math.random()), THREE.MathUtils.lerp(p.min.z, p.max.z, Math.random()));
      avg.add(c);
      if (Math.random() < 0.08) this.smoke.emit(c, { count: 1, color: 0x2e2a27, color2: 0x5a524a, alpha: 0.45, speed: 0.6, life: 3.5, size: 1.2, grow: 2.2, gravity: -1.4, drag: 0.6 });
      this.particles.emit(c, { flame: true, count: 1, color: 0xffb03a, intensity: 1.15, speed: 0.5, life: 0.8, size: 1.3, gravity: -3, posJitter: 0.3, drag: 1.5 });
      if (Math.random() < 0.05) this.particles.emit(c, { count: 1, color: 0xffc070, color2: 0xff6a20, intensity: 3, speed: 2.5, life: 1.6, size: 0.06, gravity: -2.5, posJitter: 0.4, drag: 0.8 });
    }
    const count = n + this.pieces.size;
    this.light.position.copy(avg.divideScalar(Math.max(1, count))).y += 2.5;
    this.light.intensity = Math.min(70, 10 + count * 2) * (0.85 + Math.random() * 0.3);
  }
}
