import * as THREE from 'three';
import { heightAt, WORLD_R } from './terrain';
import type { Destructibles } from './destructibles';

export interface MoveInput {
  forward: number; // -1..1
  strafe: number; // -1..1 (right is +)
  turn: number; // + turns left
  sprint: boolean;
  /** Jump button held (jumps when on the ground). */
  jump?: boolean;
}

/** Jump feel: take-off speed (m/s) and gravity (m/s²). 7.2 / 20 ≈ 1.3 m high. */
export const JUMP = { speed: 7.2, gravity: 20 };

/** First-person walker: WASD to move, collides with walls, trees and rubble-free ground. */
export class Player {
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3();
  yaw = 0; // 0 = looking toward -z
  pitch = 0;
  readonly radius = 0.45;
  private bob = 0;
  private bobAmt = 0;
  /** Vertical speed while in the air. */
  private vy = 0;
  onGround = true;

  constructor(start: THREE.Vector3) {
    this.reset(start);
  }

  reset(start: THREE.Vector3, yaw = 0) {
    this.pos.copy(start);
    this.vel.set(0, 0, 0);
    this.vy = 0;
    this.onGround = true;
    this.yaw = yaw;
    this.pitch = 0;
  }

  update(dt: number, input: MoveInput, D: Destructibles) {
    this.yaw += input.turn * 2.0 * dt;
    const speed = input.sprint ? 9.5 : 5.5;
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    let mx = -s * input.forward + c * input.strafe;
    let mz = -c * input.forward - s * input.strafe;
    const l = Math.hypot(mx, mz);
    if (l > 1) { mx /= l; mz /= l; }
    const k = 1 - Math.exp(-dt * 12);
    this.vel.x += (mx * speed - this.vel.x) * k;
    this.vel.z += (mz * speed - this.vel.z) * k;
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    for (let i = 0; i < 2; i++) D.collideCircle(this.pos, this.radius, this.pos.y + 0.35, this.pos.y + 1.8);
    const r = Math.hypot(this.pos.x, this.pos.z), maxR = WORLD_R - 3;
    if (r > maxR) {
      this.pos.x *= maxR / r;
      this.pos.z *= maxR / r;
    }
    const ground = heightAt(this.pos.x, this.pos.z);
    if (this.onGround && input.jump) {
      this.onGround = false;
      this.vy = JUMP.speed;
    }
    if (this.onGround) {
      // Follow the ground smoothly; walking off a steep drop turns into a fall
      if (this.pos.y - ground > 0.6) this.onGround = false;
      else this.pos.y += (ground - this.pos.y) * Math.min(1, dt * 14);
    }
    if (!this.onGround) {
      this.vy -= JUMP.gravity * dt;
      this.pos.y += this.vy * dt;
      if (this.pos.y <= ground) {
        this.pos.y = ground;
        this.vy = 0;
        this.onGround = true;
      }
    }
    const moving = Math.hypot(this.vel.x, this.vel.z);
    this.bob += (this.onGround ? moving : 0) * dt * 1.7;
    this.bobAmt += (Math.min(1, moving / 5) - this.bobAmt) * Math.min(1, dt * 6);
  }

  /** Walking bob phase (the hand on screen sways with it). */
  get walkPhase() {
    return this.bob * this.bobAmt;
  }

  eye(out: THREE.Vector3) {
    return out.set(this.pos.x, this.pos.y + 1.75 + Math.sin(this.bob * 2) * 0.05 * this.bobAmt, this.pos.z);
  }
}
