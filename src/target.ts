import * as THREE from 'three';
import { heightAt, WORLD_R } from './terrain';
import type { Destructibles } from './destructibles';
import type { Enemy } from './enemies';

/** How the ground target picks its distance. */
export const TARGET = {
  near: 4, // metres in front of you when your hand is low
  far: 50, // metres when your hand is high
  curve: 1.35, // >1 = more precision for nearby targets
  enemySnap: 2.8, // snap onto an enemy this close to the circle
  radius: 2.0,
};

const SEGS = 72;

/**
 * The glowing circle on the ground showing where Lightning, Meteor and Light Beam will land.
 * Hand: raise your hand to push it further away, lower it to bring it closer; left/right aims.
 * Mouse: it sits where you look (clamped between near and far).
 */
export class GroundTarget {
  readonly point = new THREE.Vector3();
  /** Where a strike from the sky lands (rooftop if there is a building on the spot). */
  readonly strikePoint = new THREE.Vector3();
  enemy: Enemy | null = null;
  distance = 15;
  private readonly ring: THREE.Mesh;
  private readonly dot: THREE.Mesh;
  private readonly pillar: THREE.Mesh;
  private readonly ringPos: Float32Array;
  private readonly ringCol: Float32Array;
  private readonly color = new THREE.Color();

  constructor(scene: THREE.Scene) {
    const geo = new THREE.BufferGeometry();
    this.ringPos = new Float32Array((SEGS + 1) * 2 * 3);
    this.ringCol = new Float32Array((SEGS + 1) * 2 * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(this.ringPos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(this.ringCol, 3).setUsage(THREE.DynamicDrawUsage));
    const idx: number[] = [];
    for (let i = 0; i < SEGS; i++) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      idx.push(a, b, c, b, d, c);
    }
    geo.setIndex(idx);
    const additive = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide } as const;
    this.ring = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, ...additive }));
    this.ring.frustumCulled = false;
    this.ring.renderOrder = 5;
    this.dot = new THREE.Mesh(new THREE.CircleGeometry(0.28, 20).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ ...additive }));
    this.pillar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.25, 6, 10, 1, true).translate(0, 3, 0),
      new THREE.MeshBasicMaterial({ ...additive, opacity: 0.35 }),
    );
    scene.add(this.ring, this.dot, this.pillar);
  }

  /**
   * Hand mode: aimX picks the direction, aimY (0 top..1 bottom) picks the distance.
   * Mouse mode: pass the ground distance along the view ray instead (or null when looking at the sky).
   */
  update(
    from: THREE.Vector3,
    rayDir: THREE.Vector3,
    mode: { hand: true; aimY: number } | { hand: false; groundDist: number | null },
    enemies: readonly Enemy[],
    D: Destructibles,
  ) {
    const flat = new THREE.Vector2(rayDir.x, rayDir.z);
    if (flat.lengthSq() < 1e-6) flat.set(0, -1);
    flat.normalize();
    let want: number;
    if (mode.hand) {
      const f = THREE.MathUtils.clamp((0.85 - mode.aimY) / 0.7, 0, 1);
      want = TARGET.near + Math.pow(f, TARGET.curve) * (TARGET.far - TARGET.near);
    } else {
      want = THREE.MathUtils.clamp(mode.groundDist ?? TARGET.far, TARGET.near, TARGET.far);
    }
    this.distance += (want - this.distance) * 0.35;
    // Keep the circle on the island
    let d = this.distance;
    for (let i = 0; i < 20; i++) {
      const x = from.x + flat.x * d, z = from.z + flat.y * d;
      if (Math.hypot(x, z) < WORLD_R - 2) break;
      d *= 0.9;
    }
    this.point.set(from.x + flat.x * d, 0, from.z + flat.y * d);
    this.point.y = heightAt(this.point.x, this.point.z);

    // Snap onto a nearby enemy
    this.enemy = null;
    let best = TARGET.enemySnap;
    for (const e of enemies) {
      const dd = Math.hypot(e.center.x - this.point.x, e.center.z - this.point.z);
      if (dd < best) { best = dd; this.enemy = e; }
    }
    if (this.enemy) {
      this.point.set(this.enemy.center.x, heightAt(this.enemy.center.x, this.enemy.center.z), this.enemy.center.z);
      this.strikePoint.copy(this.enemy.center);
    } else {
      // Something tall on the spot (roof, tree)? Strikes hit the top of it.
      const top = new THREE.Vector3(this.point.x, this.point.y + 40, this.point.z);
      const hit = D.raycast(top, new THREE.Vector3(0, -1, 0), 40);
      this.strikePoint.copy(hit ? top.setY(top.y - hit.t) : this.point);
    }
  }

  /** Redraw the circle. `style` changes its colour: idle, armed (spell gesture), locked (drawing a rune). */
  draw(t: number, style: 'idle' | 'armed' | 'locked', visible: boolean) {
    this.ring.visible = this.dot.visible = this.pillar.visible = visible;
    if (!visible) return;
    const base = this.enemy ? 0xff6fb5 : style === 'locked' ? 0xffd36b : style === 'armed' ? 0x8fd8ff : 0xffffff;
    const strength = style === 'idle' ? 0.45 : 1.1;
    this.color.set(base).multiplyScalar(strength);
    const r = TARGET.radius * (1 + Math.sin(t * 4) * 0.05) * (this.enemy ? 0.8 : 1);
    const w = 0.09 + 0.004 * this.distance; // a little thicker far away so it stays visible
    const c = this.point;
    for (let i = 0; i <= SEGS; i++) {
      const a = (i / SEGS) * Math.PI * 2;
      const dash = 0.55 + 0.45 * Math.sin(a * 10 - t * 3);
      for (let k = 0; k < 2; k++) {
        const rr = r + (k ? w : -w);
        const x = c.x + Math.cos(a) * rr, z = c.z + Math.sin(a) * rr;
        const j = (i * 2 + k) * 3;
        this.ringPos[j] = x;
        this.ringPos[j + 1] = heightAt(x, z) + 0.12;
        this.ringPos[j + 2] = z;
        this.ringCol[j] = this.color.r * dash;
        this.ringCol[j + 1] = this.color.g * dash;
        this.ringCol[j + 2] = this.color.b * dash;
      }
    }
    const g = this.ring.geometry;
    g.getAttribute('position').needsUpdate = true;
    g.getAttribute('color').needsUpdate = true;
    this.dot.position.set(c.x, c.y + 0.13, c.z);
    (this.dot.material as THREE.MeshBasicMaterial).color.copy(this.color);
    // A faint light pillar helps find the circle far away; it shrinks up close so it doesn't block the view
    this.pillar.position.copy(c);
    this.pillar.scale.set(1, THREE.MathUtils.clamp(this.distance / 14, 0.15, 1.6), 1);
    (this.pillar.material as THREE.MeshBasicMaterial).color.copy(this.color).multiplyScalar(0.35 * THREE.MathUtils.clamp(this.distance / 20, 0.15, 1));
  }
}
