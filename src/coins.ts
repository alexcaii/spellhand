import * as THREE from 'three';
import { heightAt, WATER_LEVEL } from './terrain';
import type { ParticleSystem } from './particles';
import { sfx } from './sfx';

/** Coin drop feel. */
export const COINS = {
  maxCoins: 400,
  /** Seconds before a dropped coin starts flying to you. */
  settle: 0.55,
  /** Coins vanish after this long (they blink for the last 4 s). */
  life: 40,
  magnetSpeed: 22,
};

interface Coin {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  value: number;
  age: number;
  spin: number;
  tilt: number;
  pulled: boolean;
}

/** Gold coins that burst out of defeated monsters and fly to you. */
export class CoinSystem {
  private readonly mesh: THREE.InstancedMesh;
  private readonly coins: Coin[] = [];
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly s = new THREE.Vector3();
  private streak = 0;
  private streakT = 0;
  /** Called with the coin's value when you pick one up. */
  onCollect: (value: number) => void = () => {};
  /** How close a coin must be to start flying to you (Greed upgrade raises it). */
  reach = 3;

  constructor(scene: THREE.Object3D, private readonly fx: ParticleSystem) {
    // A minted coin: thick rim and a raised face
    const pts = [
      new THREE.Vector2(0, -0.02), new THREE.Vector2(0.15, -0.02), new THREE.Vector2(0.17, -0.012), new THREE.Vector2(0.17, 0.012),
      new THREE.Vector2(0.15, 0.02), new THREE.Vector2(0.13, 0.016), new THREE.Vector2(0.1, 0.022), new THREE.Vector2(0, 0.022),
    ];
    const top = new THREE.LatheGeometry(pts, 28);
    top.rotateX(Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({ color: 0xffc94a, metalness: 1, roughness: 0.22, emissive: 0x5a3a00, emissiveIntensity: 0.6 });
    this.mesh = new THREE.InstancedMesh(top, mat, COINS.maxCoins);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    scene.add(this.mesh);
  }

  get count() {
    return this.coins.length;
  }

  /** Spill coins worth `value` in total at a spot. */
  drop(at: THREE.Vector3, value: number) {
    if (value <= 0) return;
    const n = Math.max(1, Math.min(14, Math.round(Math.sqrt(value) * 1.6)));
    let left = value;
    for (let i = 0; i < n && this.coins.length < COINS.maxCoins; i++) {
      const v = i === n - 1 ? left : Math.max(1, Math.round(value / n));
      left -= v;
      if (v <= 0) break;
      const a = Math.random() * Math.PI * 2, sp = 2 + Math.random() * 3.5;
      this.coins.push({
        pos: at.clone(),
        vel: new THREE.Vector3(Math.cos(a) * sp, 5 + Math.random() * 4, Math.sin(a) * sp),
        value: v,
        age: 0,
        spin: Math.random() * 6,
        tilt: (Math.random() - 0.5) * 0.6,
        pulled: false,
      });
    }
    this.fx.emit(at, { count: 18, color: 0xffe08a, color2: 0xffb020, intensity: 2.6, speed: 4, life: 0.5, size: 0.12, gravity: 4 });
    sfx.jingle();
  }

  update(dt: number, player: THREE.Vector3, t: number) {
    this.streakT -= dt;
    if (this.streakT <= 0) this.streak = 0;
    const target = new THREE.Vector3(player.x, player.y + 1.0, player.z);
    for (let i = this.coins.length - 1; i >= 0; i--) {
      const c = this.coins[i];
      c.age += dt;
      if (c.age > COINS.life) {
        this.coins.splice(i, 1);
        continue;
      }
      const d = c.pos.distanceTo(target);
      if (c.age > COINS.settle && (c.pulled || d < this.reach)) {
        // Fly to the player, faster and faster
        c.pulled = true;
        const k = Math.min(1, dt * 9);
        const want = target.clone().sub(c.pos).setLength(COINS.magnetSpeed * Math.min(1, 0.35 + c.age * 0.4));
        c.vel.lerp(want, k);
        c.pos.addScaledVector(c.vel, dt);
        if (c.pos.distanceTo(target) < 0.7) {
          this.coins.splice(i, 1);
          this.onCollect(c.value);
          this.fx.emit(c.pos, { count: 6, color: 0xfff0a0, color2: 0xffc040, intensity: 2.8, speed: 1.6, life: 0.3, size: 0.09 });
          sfx.coin(this.streak++);
          this.streakT = 0.5;
        }
        continue;
      }
      // Tumble and bounce on the ground
      c.vel.y -= 22 * dt;
      c.pos.addScaledVector(c.vel, dt);
      const g = Math.max(heightAt(c.pos.x, c.pos.z), WATER_LEVEL) + 0.17;
      if (c.pos.y < g) {
        c.pos.y = g;
        if (c.vel.y < -2) c.vel.y *= -0.38;
        else c.vel.y = 0;
        c.vel.x *= 0.6;
        c.vel.z *= 0.6;
      }
    }
    // Draw
    for (let i = 0; i < this.coins.length; i++) {
      const c = this.coins[i];
      const blink = c.age > COINS.life - 4 && Math.sin(t * 20) > 0 ? 0 : 1;
      const pop = Math.min(1, c.age * 6);
      this.q.setFromEuler(this.e.set(c.tilt, c.spin + t * 4, 0));
      this.s.setScalar(pop * blink * 1.25);
      const bob = c.vel.lengthSq() < 0.01 ? Math.sin(t * 3 + i) * 0.05 + 0.08 : 0;
      this.m.compose(this.s.clone().set(c.pos.x, c.pos.y + bob, c.pos.z), this.q, this.s);
      this.mesh.setMatrixAt(i, this.m);
      // The odd glint
      if (Math.random() < dt * 0.6) this.fx.emit(c.pos, { count: 1, color: 0xffffff, color2: 0xffe08a, intensity: 3, speed: 0.2, life: 0.35, size: 0.14 });
    }
    this.mesh.count = this.coins.length;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  /** Sweep up every coin left on the ground (when a world is cleared). */
  collectAll() {
    for (const c of this.coins) c.pulled = true, (c.age = Math.max(c.age, COINS.settle));
  }

  clear() {
    this.coins.length = 0;
    this.mesh.count = 0;
  }
}
