import * as THREE from 'three';
import type { ParticleSystem } from './particles';
import { heightAt } from './terrain';

/**
 * Everything breakable in the world (walls, roofs, trees, rocks, fences…) is a "piece":
 * one instance of a shared mesh. Pieces know what holds them up, so when you blast the
 * bottom of a wall, everything resting on it collapses too.
 */

export interface KindDef {
  geo: THREE.BufferGeometry;
  mat: THREE.Material;
  hp: number;
  /** Burst into particles (in the piece's colour) instead of leaving rubble. */
  shatter?: boolean;
  /** Break into this many smaller chunks. */
  fragments?: number;
  castShadow?: boolean;
  /** How many rubble chunks of this kind can exist at once. */
  debrisMax?: number;
}

export interface AddOptions {
  yaw?: number;
  quat?: THREE.Quaternion;
  color?: THREE.ColorRepresentation;
  hp?: number;
  /** Ids of pieces holding this one up. Leave out to detect automatically. */
  supports?: number[];
  /** Rests on the ground and never collapses on its own. */
  grounded?: boolean;
}

export interface Piece {
  id: number;
  kind: Kind;
  index: number;
  alive: boolean;
  hp: number;
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  scale: THREE.Vector3;
  yaw: number;
  color: THREE.Color;
  matrix: THREE.Matrix4;
  inv: THREE.Matrix4;
  min: THREE.Vector3;
  max: THREE.Vector3;
  supporters: number[];
  dependents: number[];
  grounded: boolean;
  explicit: boolean;
  stamp: number;
}

interface Debris {
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  scale: THREE.Vector3;
  vel: THREE.Vector3;
  ang: THREE.Vector3;
  color: THREE.Color;
  r: number;
  rest: number;
  life: number;
  fade: number;
}

interface Loose {
  obj: THREE.Object3D;
  supporters: number[];
  attached: boolean;
  vel: THREE.Vector3;
  ang: THREE.Vector3;
  rest: number;
  fade: number;
  baseScale: THREE.Vector3;
}

class Kind {
  readonly pieces: Piece[] = [];
  readonly debris: Debris[] = [];
  mesh!: THREE.InstancedMesh;
  debrisMesh!: THREE.InstancedMesh;
  constructor(readonly name: string, readonly def: KindDef) {}
}

const UP = new THREE.Vector3(0, 1, 0);
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const HASH_CELL = 4;
const key = (ix: number, iz: number) => (ix + 512) * 1024 + (iz + 512);
const CORNERS = [-0.5, 0.5].flatMap((x) => [-0.5, 0.5].flatMap((y) => [-0.5, 0.5].map((z) => new THREE.Vector3(x, y, z))));
const tv = new THREE.Vector3(), tv2 = new THREE.Vector3(), tq = new THREE.Quaternion(), tm = new THREE.Matrix4();
const rnd = (a = 1) => (Math.random() - 0.5) * 2 * a;

export class Destructibles {
  readonly pieces: Piece[] = [];
  destroyedCount = 0;
  onDestroy: (p: Piece) => void = () => {};
  private readonly kinds = new Map<string, Kind>();
  private readonly hash = new Map<number, Piece[]>();
  private readonly collapseQueue: { p: Piece; t: number }[] = [];
  private readonly loose: Loose[] = [];
  private stamp = 0;

  constructor(
    private readonly scene: THREE.Object3D,
    private readonly particles: ParticleSystem,
    defs: Record<string, KindDef>,
    /** Soft (alpha) particles for dust clouds. */
    private readonly smoke?: ParticleSystem,
  ) {
    for (const [name, def] of Object.entries(defs)) this.kinds.set(name, new Kind(name, def));
  }

  /** Register a piece (before finalize). Size is the box size in metres. Returns its id. */
  add(kind: string, pos: THREE.Vector3, size: THREE.Vector3, o: AddOptions = {}): number {
    const k = this.kinds.get(kind);
    if (!k) throw new Error(`Unknown piece kind "${kind}"`);
    const quat = o.quat ? o.quat.clone() : new THREE.Quaternion().setFromAxisAngle(UP, o.yaw ?? 0);
    const matrix = new THREE.Matrix4().compose(pos, quat, size);
    const box = new THREE.Box3();
    for (const c of CORNERS) box.expandByPoint(tv.copy(c).applyMatrix4(matrix));
    const p: Piece = {
      id: this.pieces.length,
      kind: k,
      index: k.pieces.length,
      alive: true,
      hp: o.hp ?? k.def.hp,
      pos: pos.clone(),
      quat,
      scale: size.clone(),
      yaw: o.yaw ?? new THREE.Euler().setFromQuaternion(quat, 'YXZ').y,
      color: new THREE.Color(o.color ?? 0xffffff),
      matrix,
      inv: matrix.clone().invert(),
      min: box.min.clone(),
      max: box.max.clone(),
      supporters: o.supports ? [...o.supports] : [],
      dependents: [],
      grounded: !!o.grounded,
      explicit: !!o.supports,
      stamp: 0,
    };
    this.pieces.push(p);
    k.pieces.push(p);
    return p.id;
  }

  /** Attach a normal object (e.g. windmill blades) that falls once all its supporters are destroyed. */
  attachLoose(obj: THREE.Object3D, supporters: number[]) {
    this.loose.push({ obj, supporters, attached: true, vel: new THREE.Vector3(), ang: new THREE.Vector3(), rest: 0, fade: 0, baseScale: obj.scale.clone() });
  }

  /** Build the instanced meshes, spatial hash and support graph. Call once after adding everything. */
  finalize() {
    for (const k of this.kinds.values()) {
      const n = k.pieces.length;
      k.mesh = new THREE.InstancedMesh(k.def.geo, k.def.mat, Math.max(1, n));
      k.mesh.count = n;
      for (const p of k.pieces) {
        k.mesh.setMatrixAt(p.index, p.matrix);
        k.mesh.setColorAt(p.index, p.color);
      }
      if (n === 0) k.mesh.setColorAt(0, new THREE.Color());
      k.mesh.castShadow = k.def.castShadow ?? true;
      k.mesh.receiveShadow = true;
      k.mesh.computeBoundingSphere();
      this.scene.add(k.mesh);

      k.debrisMesh = new THREE.InstancedMesh(k.def.geo, k.def.mat, k.def.debrisMax ?? 120);
      k.debrisMesh.setColorAt(0, new THREE.Color());
      k.debrisMesh.count = 0;
      k.debrisMesh.frustumCulled = false;
      k.debrisMesh.castShadow = k.def.castShadow ?? true;
      this.scene.add(k.debrisMesh);
    }

    for (const p of this.pieces) {
      for (let ix = Math.floor(p.min.x / HASH_CELL); ix <= Math.floor(p.max.x / HASH_CELL); ix++) {
        for (let iz = Math.floor(p.min.z / HASH_CELL); iz <= Math.floor(p.max.z / HASH_CELL); iz++) {
          const kk = key(ix, iz);
          let cell = this.hash.get(kk);
          if (!cell) this.hash.set(kk, (cell = []));
          cell.push(p);
        }
      }
    }

    // Work out what rests on what
    for (const p of this.pieces) {
      if (p.explicit) continue;
      let ground = heightAt(p.pos.x, p.pos.z);
      for (const [x, z] of [[p.min.x, p.min.z], [p.max.x, p.min.z], [p.min.x, p.max.z], [p.max.x, p.max.z]]) ground = Math.max(ground, heightAt(x, z));
      if (p.grounded || p.min.y <= ground + 0.3) {
        p.grounded = true;
        continue;
      }
      for (const q of this.query(p.min.x - 0.1, p.min.z - 0.1, p.max.x + 0.1, p.max.z + 0.1)) {
        if (q === p) continue;
        const touching = Math.abs(q.max.y - p.min.y) < 0.3 && q.max.y < p.max.y;
        const overlap = q.min.x < p.max.x - 0.05 && q.max.x > p.min.x + 0.05 && q.min.z < p.max.z - 0.05 && q.max.z > p.min.z + 0.05;
        if (touching && overlap) p.supporters.push(q.id);
      }
      if (p.supporters.length === 0) p.grounded = true; // nothing underneath: treat as anchored
    }
    for (const p of this.pieces) for (const s of p.supporters) this.pieces[s].dependents.push(p.id);
  }

  /** Alive pieces whose bounding box touches the given x/z rectangle. */
  query(minX: number, minZ: number, maxX: number, maxZ: number): Piece[] {
    const out: Piece[] = [];
    const s = ++this.stamp;
    for (let ix = Math.floor(minX / HASH_CELL); ix <= Math.floor(maxX / HASH_CELL); ix++) {
      for (let iz = Math.floor(minZ / HASH_CELL); iz <= Math.floor(maxZ / HASH_CELL); iz++) {
        const cell = this.hash.get(key(ix, iz));
        if (!cell) continue;
        for (const p of cell) {
          if (p.stamp === s || !p.alive) continue;
          p.stamp = s;
          if (p.max.x < minX || p.min.x > maxX || p.max.z < minZ || p.min.z > maxZ) continue;
          out.push(p);
        }
      }
    }
    return out;
  }

  /** Damage everything within `radius`. `force` throws the rubble; `push` adds a shove in one direction. */
  damageSphere(c: THREE.Vector3, radius: number, damage: number, force: number, push?: THREE.Vector3): number {
    let destroyed = 0;
    for (const p of this.query(c.x - radius, c.z - radius, c.x + radius, c.z + radius)) {
      const dx = Math.max(p.min.x - c.x, 0, c.x - p.max.x);
      const dy = Math.max(p.min.y - c.y, 0, c.y - p.max.y);
      const dz = Math.max(p.min.z - c.z, 0, c.z - p.max.z);
      const d = Math.hypot(dx, dy, dz);
      if (d > radius) continue;
      const f = 1 - (d / radius) * 0.6;
      const dir = tv2.copy(p.pos).sub(c);
      if (dir.lengthSq() < 1e-4) dir.set(0, 1, 0);
      dir.normalize().multiplyScalar(force * f);
      dir.y += force * 0.45 * f;
      if (push) dir.addScaledVector(push, f);
      if (this.damagePiece(p, damage * f, dir)) destroyed++;
    }
    return destroyed;
  }

  /** Recolour a piece in place (e.g. charring while it burns). */
  tint(p: Piece, c: THREE.Color) {
    p.kind.mesh.setColorAt(p.index, c);
    if (p.kind.mesh.instanceColor) p.kind.mesh.instanceColor.needsUpdate = true;
  }

  /** Returns true if the piece was destroyed. */
  damagePiece(p: Piece, damage: number, impulse: THREE.Vector3): boolean {
    if (!p.alive) return false;
    p.hp -= damage;
    if (p.hp > 0) {
      this.particles.emit(p.pos, { count: 4, color: p.color, intensity: 0.8, speed: 2, life: 0.5, size: 0.25, gravity: 4, posJitter: 0.5 });
      return false;
    }
    this.destroy(p, impulse);
    return true;
  }

  private destroy(p: Piece, impulse: THREE.Vector3) {
    if (!p.alive) return;
    p.alive = false;
    this.destroyedCount++;
    const k = p.kind;
    k.mesh.setMatrixAt(p.index, ZERO);
    k.mesh.instanceMatrix.needsUpdate = true;

    const size = (p.scale.x + p.scale.y + p.scale.z) / 3;
    if (k.def.shatter) {
      this.particles.emit(p.pos, {
        count: Math.min(70, Math.max(10, Math.round(size * 22))), color: p.color, color2: p.color.clone().multiplyScalar(0.6),
        intensity: 1.1, speed: 3 + impulse.length() * 0.3, life: 1, size: 0.3, gravity: 3, posJitter: size * 0.8,
      });
    } else if (k.def.fragments) {
      for (let i = 0; i < k.def.fragments; i++) {
        const off = new THREE.Vector3(rnd(0.3) * p.scale.x, rnd(0.3) * p.scale.y, rnd(0.3) * p.scale.z);
        this.spawnDebris(k, off.add(p.pos), new THREE.Quaternion().random(), p.scale.clone().multiplyScalar(0.45 + Math.random() * 0.15),
          impulse.clone().add(new THREE.Vector3(rnd(3), Math.random() * 3, rnd(3))), p.color);
      }
    } else {
      this.spawnDebris(k, p.pos.clone(), p.quat.clone(), p.scale.clone(), impulse.clone().add(new THREE.Vector3(rnd(1), 0, rnd(1))), p.color);
    }
    if (this.smoke && !k.def.shatter) {
      // Billowing dust cloud
      if (Math.random() < 0.6) this.smoke.emit(p.pos, { count: 1, color: 0x9c8e7a, color2: 0x7a6e60, alpha: 0.32, speed: 1.2, life: 2, size: Math.min(1.3, 0.5 + size * 0.35), grow: 1.3, gravity: -0.3, posJitter: size * 0.5, drag: 1.2 });
    } else {
      this.particles.emit(p.pos, { count: 3, color: 0xcbb89a, intensity: 0.22, speed: 1.2, life: 1.2, size: Math.min(1.1, 0.4 + size * 0.3), gravity: -0.4, posJitter: size * 0.5 });
    }
    this.onDestroy(p);

    // Anything that was resting only on this piece starts to fall
    for (const id of p.dependents) {
      const d = this.pieces[id];
      if (d.alive && !d.grounded && !d.supporters.some((s) => this.pieces[s].alive)) {
        this.collapseQueue.push({ p: d, t: 0.05 + Math.random() * 0.12 });
      }
    }
    for (const l of this.loose) {
      if (l.attached && !l.supporters.some((s) => this.pieces[s].alive)) this.release(l);
    }
  }

  private spawnDebris(k: Kind, pos: THREE.Vector3, quat: THREE.Quaternion, scale: THREE.Vector3, vel: THREE.Vector3, color: THREE.Color) {
    if (k.debris.length >= k.debrisMesh.instanceMatrix.count) k.debris.shift();
    const h = [scale.x, scale.y, scale.z].sort((a, b) => a - b);
    k.debris.push({
      pos, quat, scale, vel, color,
      ang: new THREE.Vector3(rnd(), rnd(), rnd()).multiplyScalar(2 + vel.length() * 0.4),
      r: (h[0] + h[1]) * 0.25, rest: 0, life: 0, fade: 0,
    });
  }

  private release(l: Loose) {
    l.attached = false;
    l.obj.updateMatrixWorld();
    const wp = l.obj.getWorldPosition(new THREE.Vector3());
    const wq = l.obj.getWorldQuaternion(new THREE.Quaternion());
    this.scene.attach(l.obj);
    l.obj.position.copy(wp);
    l.obj.quaternion.copy(wq);
    l.vel.set(rnd(1.5), 1, rnd(1.5));
    l.ang.set(rnd(0.8), rnd(0.4), rnd(0.8));
  }

  isLooseAttached(obj: THREE.Object3D) {
    return this.loose.some((l) => l.obj === obj && l.attached);
  }

  /** Closest piece touching a sphere (for projectiles). */
  pointHit(c: THREE.Vector3, r: number): Piece | null {
    for (const p of this.query(c.x - r, c.z - r, c.x + r, c.z + r)) {
      if (c.y < p.min.y - r || c.y > p.max.y + r) continue;
      const local = tv.copy(c).applyMatrix4(p.inv);
      local.set(THREE.MathUtils.clamp(local.x, -0.5, 0.5), THREE.MathUtils.clamp(local.y, -0.5, 0.5), THREE.MathUtils.clamp(local.z, -0.5, 0.5));
      if (local.applyMatrix4(p.matrix).distanceTo(c) <= r) return p;
    }
    return null;
  }

  /** First piece along a ray (dir must be normalized). */
  raycast(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): { piece: Piece; t: number } | null {
    let best: Piece | null = null;
    let bestT = maxDist;
    const s = ++this.stamp;
    const o = new THREE.Vector3(), d = new THREE.Vector3();
    for (let t = 0; t <= bestT + HASH_CELL; t += HASH_CELL * 0.5) {
      const cell = this.hash.get(key(Math.floor((origin.x + dir.x * t) / HASH_CELL), Math.floor((origin.z + dir.z * t) / HASH_CELL)));
      if (!cell) continue;
      for (const p of cell) {
        if (p.stamp === s || !p.alive) continue;
        p.stamp = s;
        o.copy(origin).applyMatrix4(p.inv);
        d.copy(origin).add(dir).applyMatrix4(p.inv).sub(o);
        let tmin = -Infinity, tmax = Infinity;
        let miss = false;
        for (const ax of ['x', 'y', 'z'] as const) {
          if (Math.abs(d[ax]) < 1e-9) {
            if (o[ax] < -0.5 || o[ax] > 0.5) { miss = true; break; }
            continue;
          }
          let t1 = (-0.5 - o[ax]) / d[ax], t2 = (0.5 - o[ax]) / d[ax];
          if (t1 > t2) [t1, t2] = [t2, t1];
          tmin = Math.max(tmin, t1);
          tmax = Math.min(tmax, t2);
          if (tmin > tmax) { miss = true; break; }
        }
        if (miss || tmax < 0) continue;
        const hitT = Math.max(0, tmin);
        if (hitT < bestT) {
          bestT = hitT;
          best = p;
        }
      }
    }
    return best ? { piece: best, t: bestT } : null;
  }

  /** Push a circle (player/enemy at `pos`) out of any piece it overlaps between heights y0..y1. */
  collideCircle(pos: THREE.Vector3, radius: number, y0: number, y1: number): boolean {
    let hit = false;
    for (const p of this.query(pos.x - radius, pos.z - radius, pos.x + radius, pos.z + radius)) {
      if (p.max.y < y0 || p.min.y > y1) continue;
      const c = Math.cos(p.yaw), s = Math.sin(p.yaw);
      const dx = pos.x - p.pos.x, dz = pos.z - p.pos.z;
      const lx = dx * c - dz * s, lz = dx * s + dz * c;
      const hx = p.scale.x / 2, hz = p.scale.z / 2;
      let ox = lx - THREE.MathUtils.clamp(lx, -hx, hx);
      let oz = lz - THREE.MathUtils.clamp(lz, -hz, hz);
      const d2 = ox * ox + oz * oz;
      if (d2 >= radius * radius) continue;
      hit = true;
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2);
        const k = (radius - d) / d;
        ox *= k;
        oz *= k;
      } else {
        const px = hx - Math.abs(lx) + radius, pz = hz - Math.abs(lz) + radius;
        if (px < pz) { ox = Math.sign(lx || 1) * px; oz = 0; }
        else { oz = Math.sign(lz || 1) * pz; ox = 0; }
      }
      pos.x += ox * c + oz * s;
      pos.z += -ox * s + oz * c;
    }
    return hit;
  }

  /** After a crater: anything left hanging in the air above the hole falls in. */
  recheckGround(cx: number, cz: number, r: number) {
    for (const p of this.query(cx - r, cz - r, cx + r, cz + r)) {
      if (!p.grounded) continue;
      if (p.min.y > heightAt(p.pos.x, p.pos.z) + 0.6 && p.min.y < heightAt(p.pos.x, p.pos.z) + 3) {
        this.collapseQueue.push({ p, t: 0.05 + Math.random() * 0.2 });
      }
    }
  }

  update(dt: number) {
    for (let i = this.collapseQueue.length - 1; i >= 0; i--) {
      const q = this.collapseQueue[i];
      q.t -= dt;
      if (q.t <= 0) {
        this.collapseQueue.splice(i, 1);
        this.destroy(q.p, new THREE.Vector3(rnd(1.2), 0, rnd(1.2)));
      }
    }

    for (const k of this.kinds.values()) {
      if (k.debris.length === 0 && k.debrisMesh.count === 0) continue;
      for (let i = k.debris.length - 1; i >= 0; i--) {
        const d = k.debris[i];
        if (this.stepBody(d.pos, d.quat, d.vel, d.ang, d.r, dt)) d.rest += dt;
        else d.rest = 0;
        d.life += dt;
        if (d.rest > 5 || d.life > 14 || d.pos.y < -40) d.fade += dt * 0.8;
        if (d.fade >= 1) k.debris.splice(i, 1);
      }
      for (let i = 0; i < k.debris.length; i++) {
        const d = k.debris[i];
        tm.compose(d.pos, d.quat, tv.copy(d.scale).multiplyScalar(1 - d.fade));
        k.debrisMesh.setMatrixAt(i, tm);
        k.debrisMesh.setColorAt(i, d.color);
      }
      k.debrisMesh.count = k.debris.length;
      k.debrisMesh.instanceMatrix.needsUpdate = true;
      if (k.debrisMesh.instanceColor) k.debrisMesh.instanceColor.needsUpdate = true;
    }

    for (let i = this.loose.length - 1; i >= 0; i--) {
      const l = this.loose[i];
      if (l.attached) continue;
      if (this.stepBody(l.obj.position, l.obj.quaternion, l.vel, l.ang, 0.8, dt)) l.rest += dt;
      if (l.rest > 5) l.fade += dt * 0.6;
      l.obj.scale.copy(l.baseScale).multiplyScalar(Math.max(0.001, 1 - l.fade));
      if (l.fade >= 1) {
        this.scene.remove(l.obj);
        this.loose.splice(i, 1);
      }
    }
  }

  /** Simple rigid-body step with bouncy ground contact. Returns true when resting. */
  private stepBody(pos: THREE.Vector3, quat: THREE.Quaternion, vel: THREE.Vector3, ang: THREE.Vector3, r: number, dt: number): boolean {
    vel.y -= 22 * dt;
    pos.addScaledVector(vel, dt);
    const w = ang.length();
    if (w > 1e-4) {
      tq.setFromAxisAngle(tv2.copy(ang).divideScalar(w), w * dt);
      quat.premultiply(tq);
    }
    const g = heightAt(pos.x, pos.z);
    if (pos.y - r < g) {
      pos.y = g + r;
      if (vel.y < 0) vel.y *= -0.25;
      vel.x *= 0.75;
      vel.z *= 0.75;
      ang.multiplyScalar(0.75);
    }
    return vel.lengthSq() < 0.5;
  }
}
