import * as THREE from 'three';
import { mulberry32 } from './rng';
import { Terrain, heightAt, PLACES, WORLD_R, WATER_LEVEL, roadDistance } from './terrain';
import { Destructibles } from './destructibles';
import type { ParticleSystem } from './particles';
import * as S from './structures';
import { Grass } from './grass';
import { Decor } from './decor';
import { waterNormals } from './textures';
import { createPond } from './water';
import type { QualitySettings } from './quality';

export interface World {
  scene: THREE.Scene;
  terrain: Terrain;
  destructibles: Destructibles;
  grass: Grass;
  decor: Decor;
  /** Sky-only scene for building the reflection/ambient environment map. */
  envScene: THREE.Scene;
  /** The sun (its shadow map size follows the quality setting). */
  sun: THREE.DirectionalLight;
  /** Purely decorative effects such as chimney smoke (off on low quality). */
  ambientFx: boolean;
  portal: THREE.Vector3;
  start: THREE.Vector3;
  randomGroundPoint(): THREE.Vector3;
  update(t: number, dt: number, focus: THREE.Vector3): void;
}

export function createWorld(particles: ParticleSystem, smoke: ParticleSystem, quality: QualitySettings): World {
  const rng = mulberry32(7);
  const rand = (a: number, b: number) => a + (b - a) * rng();
  const R = WORLD_R;
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xcfdcea, 70, 270);

  // ---------------------------------------------------------------- sky
  const sunDir = new THREE.Vector3(-0.55, 0.42, -0.72).normalize();
  const sky = (
    new THREE.Mesh(
      new THREE.SphereGeometry(500, 32, 16),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          top: { value: new THREE.Color(0x2f63c9) },
          mid: { value: new THREE.Color(0x8cbcf0) },
          horizon: { value: new THREE.Color(0xffd9ae) },
          bottom: { value: new THREE.Color(0xb7c9e8) },
          sunDir: { value: sunDir },
        },
        vertexShader: /* glsl */ `
          varying vec3 vDir;
          void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */ `
          uniform vec3 top, mid, horizon, bottom, sunDir;
          varying vec3 vDir;
          void main() {
            vec3 d = normalize(vDir);
            float h = d.y;
            vec3 c = h > 0.0 ? mix(mix(horizon, mid, smoothstep(0.0, 0.2, h)), top, smoothstep(0.2, 0.8, h))
                             : mix(horizon, bottom, smoothstep(0.0, -0.25, h));
            // Glow around the sun (wide haze + tight halo)
            float s = max(dot(d, sunDir), 0.0);
            c += vec3(1.0, 0.78, 0.5) * (pow(s, 8.0) * 0.25 + pow(s, 90.0) * 0.6);
            gl_FragColor = vec4(c * 0.9, 1.0);
          }`,
      }),
    )
  );
  scene.add(sky);
  const sunDisk = new THREE.Mesh(new THREE.SphereGeometry(14, 24, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.7, 1.5, 1.1), fog: false }));
  sunDisk.position.copy(sunDir).multiplyScalar(420);
  scene.add(sunDisk);
  // A copy of just the sky, used to light the world with sky reflections (image-based lighting)
  const envScene = new THREE.Scene();
  envScene.add(sky.clone(), sunDisk.clone());

  // ---------------------------------------------------------------- lights
  scene.add(new THREE.HemisphereLight(0xd6e8ff, 0x7a8a5c, 1.0));
  const sun = new THREE.DirectionalLight(0xffe0b5, 2.0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(quality.shadowMap, quality.shadowMap);
  Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 1, far: 200 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);

  // ---------------------------------------------------------------- terrain
  const terrain = new Terrain();
  scene.add(terrain.mesh);
  {
    // Rocky underside so it reads as a floating island
    const depth = 34;
    const g = new THREE.ConeGeometry(R, depth, 96, 7);
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    const jit = new Map<string, [number, number]>();
    const colors: number[] = [];
    const c = new THREE.Color(), top = new THREE.Color(0x8a6648), midC = new THREE.Color(0x6e6a80), low = new THREE.Color(0x4a4566);
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      if (y < depth / 2 - 0.01) {
        const k = `${x.toFixed(2)},${y.toFixed(2)},${z.toFixed(2)}`;
        if (!jit.has(k)) jit.set(k, [rand(0.84, 1.1), rand(-1, 1)]);
        const [s, dy] = jit.get(k)!;
        x *= s; z *= s; y += dy;
        // The flat top cap sags toward the middle so it stays under the pond bed (it used to cover the water)
        if (Math.abs(x) < 1e-4 && Math.abs(z) < 1e-4 && y < 0) y += 12;
        p.setXYZ(i, x, y, z);
      }
      const t = (y + depth / 2) / depth;
      c.copy(low).lerp(midC, Math.min(1, t * 1.6)).lerp(top, Math.max(0, (t - 0.8) * 5));
      colors.push(c.r, c.g, c.b);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    g.rotateX(Math.PI);
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1 }));
    m.position.y = -0.6 - depth / 2;
    scene.add(m);
  }

  // Pond
  const pond = createPond(waterNormals(), PLACES.pond.x, PLACES.pond.y, 13.5);
  scene.add(pond.mesh);

  // ---------------------------------------------------------------- clouds
  const cloudMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, emissive: 0x8d929c });
  const cloudSea = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 3), cloudMat, 300);
  const skyClouds = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 3), cloudMat, 160);
  {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    for (let i = 0; i < 300; i++) {
      const a = rand(0, Math.PI * 2), r = rand(40, 260);
      p.set(Math.cos(a) * r, rand(-40, -24), Math.sin(a) * r);
      const k = rand(5, 16);
      cloudSea.setMatrixAt(i, m.compose(p, q, s.set(k * rand(1, 1.8), k * 0.45, k)));
    }
    for (let c = 0; c < 32; c++) {
      const a = rand(0, Math.PI * 2), r = rand(60, 230);
      const cx = Math.cos(a) * r, cz = Math.sin(a) * r, cy = rand(45, 80);
      for (let k = 0; k < 5; k++) {
        p.set(cx + rand(-9, 9), cy + rand(-2, 3), cz + rand(-5, 5));
        const sc = rand(5, 10);
        skyClouds.setMatrixAt(c * 5 + k, m.compose(p, q, s.set(sc * 1.4, sc * 0.6, sc)));
      }
    }
  }
  scene.add(cloudSea, skyClouds);

  // ---------------------------------------------------------------- breakable world
  const D = new Destructibles(scene, particles, S.createKinds(), smoke);
  const ctx: S.Ctx = { D, rng, chimneys: [] };
  const houseSpots: { x: number; z: number; yaw: number; w: number; d: number }[] = [];
  const rockSpots: { x: number; z: number }[] = [];
  const reserved: { x: number; z: number; r: number }[] = [];
  const free = (x: number, z: number, r: number, roadGap = 2.5) =>
    Math.hypot(x, z) < R - 5 - r &&
    roadDistance(x, z) > r + roadGap &&
    Math.hypot(x - PLACES.pond.x, z - PLACES.pond.y) > 14 + r &&
    Math.hypot(x - PLACES.start.x, z - PLACES.start.y) > 6 + r &&
    reserved.every((o) => Math.hypot(x - o.x, z - o.z) > o.r + r);
  const reserve = (x: number, z: number, r: number) => reserved.push({ x, z, r });
  const V = PLACES.village;

  // Plaza
  reserve(V.x, V.y, 8);
  S.well(ctx, V.x, V.y);
  S.stall(ctx, V.x - 4.6, V.y + 3.2, Math.atan2(4.6, -3.2), 0xd9534f);
  S.stall(ctx, V.x + 4.6, V.y - 3.2, Math.atan2(-4.6, 3.2), 0x4a7fc1);
  for (let a = 0; a < 8; a++) {
    const ang = (a / 8) * Math.PI * 2 + Math.PI / 8;
    const x = V.x + Math.cos(ang) * 8.2, z = V.y + Math.sin(ang) * 8.2;
    if (roadDistance(x, z) > 1.8) S.lampPost(ctx, x, z);
  }

  // Cottages around the plaza
  const ROOFS = [0xc2553d, 0x3f7fb0, 0x8a4f9e, 0x4c8a5a, 0xd2873a, 0xb5423a];
  const WALLS = [0xf1e6cf, 0xe8d7b5, 0xf3ede2, 0xdccbb0];
  let houses = 0;
  for (const radius of [15.5, 25]) {
    for (let deg = 0; deg < 360 && houses < 10; deg += 15) {
      const th = THREE.MathUtils.degToRad(deg + (radius > 20 ? 7 : 0));
      const x = V.x + Math.cos(th) * radius, z = V.y + Math.sin(th) * radius;
      const w = rand(5.4, 7), d = rand(4.4, 5.4);
      const fr = Math.hypot(w, d) / 2 + 0.8;
      if (!free(x, z, fr, 1.5)) continue;
      const yaw = Math.atan2(-Math.cos(th), -Math.sin(th));
      S.cottage(ctx, x, z, yaw, {
        w, d, floors: rng() < 0.35 ? 2 : 1,
        wall: WALLS[Math.floor(rng() * WALLS.length)],
        timber: rng() < 0.5 ? 0x6b4630 : 0x553826,
        roof: ROOFS[houses % ROOFS.length],
      });
      reserve(x, z, fr);
      houseSpots.push({ x, z, yaw, w, d });
      houses++;
      // Props beside the house
      const side = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)).multiplyScalar(w / 2 + 1.1);
      const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
      const px = x + side.x + fwd.x * 1.2, pz = z + side.z + fwd.z * 1.2;
      if (rng() < 0.5) S.crate(ctx, px, pz, yaw, 1 + Math.floor(rng() * 2));
      else S.barrel(ctx, px, pz);
    }
  }

  // Landmarks
  const T = PLACES.tower;
  reserve(T.x, T.y, S.tower(ctx, T.x, T.y, Math.atan2(V.y - T.y, V.x - T.x)));
  const W = PLACES.windmill;
  const blades = S.windmill(ctx, W.x, W.y, Math.atan2(PLACES.start.y - W.y, PLACES.start.x - W.x));
  reserve(W.x, W.y, 5);
  // Farm field with fences and hay
  const Fd = PLACES.field;
  S.fence(ctx, [[Fd.x - 9, Fd.y - 6], [Fd.x + 9, Fd.y - 6], [Fd.x + 9, Fd.y + 6], [Fd.x - 9, Fd.y + 6], [Fd.x - 9, Fd.y - 1.5]]);
  for (let i = 0; i < 7; i++) S.hayBale(ctx, Fd.x + rand(-7, 7), Fd.y + rand(-4, 4), rand(0, 3));
  reserve(Fd.x, Fd.y, 11);
  // Fences along the south road
  S.fence(ctx, [[-3.5, 20], [-4.5, 30], [-3.5, 40]]);
  S.fence(ctx, [[3.5, 20], [4.5, 29]]);
  for (const z of [14, 24, 44, 54]) S.lampPost(ctx, 2.6, z);
  // Pond dock
  const P = PLACES.pond;
  S.dock(ctx, P.x + 9, P.y - 5, Math.atan2(-9, 5), WATER_LEVEL + 0.35);
  // Ruins around the portal
  const Po = PLACES.portal;
  S.ruins(ctx, Po.x, Po.y + 7, 0);
  reserve(Po.x, Po.y, 14);

  // Forest: trees cluster into groves (a low-frequency "forest-ness" field) rather than an even sprinkle
  const treeSpots: { x: number; z: number }[] = [];
  const grove = (x: number, z: number) => 0.5 + 0.5 * Math.sin(x * 0.07 + 1.3) * Math.cos(z * 0.06 - 0.4) + 0.25 * Math.sin(x * 0.17 + z * 0.13);
  for (let tries = 0; tries < 12000 && treeSpots.length < 270; tries++) {
    const a = rand(0, Math.PI * 2), r = Math.sqrt(rng()) * (R - 6);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const nearVillage = Math.hypot(x - V.x, z - V.y);
    if (nearVillage < 20 && rng() < 0.85) continue;
    if (rng() > grove(x, z) + 0.15) continue;
    if (!free(x, z, 1.5, 1.5)) continue;
    const h = heightAt(x, z);
    const roll = rng();
    const type = h > 6 || roll < 0.18 ? 'pine' : roll < 0.33 ? 'birch' : nearVillage < 32 && roll < 0.55 ? 'blossom' : 'oak';
    S.tree(ctx, x, z, rand(0.85, 1.4), type);
    reserve(x, z, 1.3);
    treeSpots.push({ x, z });
  }
  for (let i = 0; i < 400; i++) {
    const o = treeSpots[Math.floor(rng() * treeSpots.length)];
    const a = rand(0, Math.PI * 2), r = rand(2, 5);
    const x = o.x + Math.cos(a) * r, z = o.z + Math.sin(a) * r;
    if (free(x, z, 0.8, 0.8)) { S.bush(ctx, x, z, rand(0.6, 1.1)); reserve(x, z, 0.7); }
  }
  for (let i = 0; i < 40; i++) {
    const o = treeSpots[Math.floor(rng() * treeSpots.length)];
    const x = o.x + rand(-4, 4), z = o.z + rand(-4, 4);
    if (free(x, z, 1.8, 1)) { S.fallenLog(ctx, x, z, rand(0, 3.14), rand(0.8, 1.2)); reserve(x, z, 1.8); }
  }
  for (let i = 0; i < 90; i++) {
    const p = randomSpot();
    if (free(p.x, p.z, 1.2, 1)) { S.rock(ctx, p.x, p.z, rand(0.6, 2.4)); reserve(p.x, p.z, 1.2); rockSpots.push({ x: p.x, z: p.z }); }
  }
  for (let i = 0; i < 14; i++) {
    const p = i < 5 ? new THREE.Vector3(Po.x + rand(-13, 13), 0, Po.y + rand(-4, 12)) : randomSpot();
    if (free(p.x, p.z, 1, 1) || i < 5) S.crystals(ctx, p.x, p.z, rand(0.8, 1.6));
  }
  D.finalize();

  // ---------------------------------------------------------------- grass & small details (craters and fire clear them)
  const grass = new Grass(scene, terrain, quality.grass);
  const decor = new Decor(scene);
  {
    const open = (x: number, z: number) => {
      const y = heightAt(x, z);
      return y > WATER_LEVEL + 0.2 && y < 9 && roadDistance(x, z) > 1.6 && Math.hypot(x - V.x, z - V.y) > 7.5 && Math.hypot(x, z) < R - 3;
    };
    const near = (list: { x: number; z: number }[], r0: number, r1: number) => () => {
      const o = list[Math.floor(rng() * list.length)];
      const a = rand(0, Math.PI * 2), r = rand(r0, r1);
      const x = o.x + Math.cos(a) * r, z = o.z + Math.sin(a) * r;
      return open(x, z) && free(x, z, 0.3, 0.5) ? { x, z } : null;
    };
    const anywhere = () => {
      const p = randomSpot();
      return open(p.x, p.z) ? { x: p.x, z: p.z } : null;
    };
    // Tall grass hugging house walls (where the mower can't reach), skipping the doorway
    const byHouse = () => {
      const h = houseSpots[Math.floor(rng() * houseSpots.length)];
      const side = Math.floor(rng() * 4);
      const along = rand(-0.5, 0.5), gap = rand(0.3, 0.7);
      let lx = side < 2 ? along * h.w : (side === 2 ? -1 : 1) * (h.w / 2 + gap);
      let lz = side < 2 ? (side === 0 ? 1 : -1) * (h.d / 2 + gap) : along * h.d;
      if (side === 0 && Math.abs(lx) < 1.3) lx += Math.sign(lx || 1) * 1.3;
      const cs = Math.cos(h.yaw), sn = Math.sin(h.yaw);
      const x = h.x + lx * cs + lz * sn, z = h.z - lx * sn + lz * cs;
      return open(x, z) ? { x, z } : null;
    };
    decor.scatter('tuft', 2200, () => {
      const roll = rng();
      if (roll < 0.25) return byHouse();
      if (roll < 0.45) return near(rockSpots, 1.5, 2.3)();
      if (roll < 0.65) return near(treeSpots, 1.4, 3)();
      return anywhere();
    }, rng);
    decor.scatter('fern', 1400, near(treeSpots, 1.4, 4), rng);
    decor.scatter('leaves', 900, near(treeSpots, 1.4, 4.5), rng);
    decor.scatter('twig', 300, near(treeSpots, 1.5, 5), rng);
    decor.scatter('mushroom', 260, near(treeSpots, 0.8, 2.5), rng);
    decor.scatter('clover', 1200, anywhere, rng);
    decor.scatter('flower', 2200, () => (rng() < 0.2 ? byHouse() : anywhere()), rng);
    decor.scatter('pebble', 600, () => {
      const p = randomSpot();
      const rd = roadDistance(p.x, p.z);
      return (rd > 1.3 && rd < 2.8) || rng() < 0.25 ? { x: p.x, z: p.z } : null;
    }, rng);
    decor.scatter('reed', 260, () => {
      const a = rand(0, Math.PI * 2), r = rand(9.5, 13);
      return { x: PLACES.pond.x + Math.cos(a) * r, z: PLACES.pond.y + Math.sin(a) * r };
    }, rng);
    decor.scatter('lily', 32, () => {
      const a = rand(0, Math.PI * 2), r = rand(2, 10);
      return { x: PLACES.pond.x + Math.cos(a) * r, z: PLACES.pond.y + Math.sin(a) * r };
    }, rng);
    decor.setDensity(quality.decor);
  }
  terrain.onCrater = (x, z, r) => {
    grass.clear(x, z, r);
    decor.remove(x, z, r * 0.9);
  };

  // ---------------------------------------------------------------- portal (indestructible)
  const portalBase = new THREE.Vector3(Po.x, heightAt(Po.x, Po.y), Po.y);
  const ringMat = new THREE.MeshStandardMaterial({ color: 0xff5bd6, emissive: 0xff3bcf, emissiveIntensity: 3, flatShading: true });
  const portalRing = new THREE.Mesh(new THREE.TorusGeometry(2.8, 0.22, 8, 48), ringMat);
  const discMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.9, 0.2, 1.4), transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false });
  const portalDisc = new THREE.Mesh(new THREE.CircleGeometry(2.6, 48), discMat);
  const portalLight = new THREE.PointLight(0xff4fd8, 60, 20, 1.6);
  {
    const stone = new THREE.MeshStandardMaterial({ color: 0x7d7690, flatShading: true, roughness: 0.9 });
    for (const sx of [-3.6, 3.6]) {
      const pil = new THREE.Mesh(new THREE.BoxGeometry(1, 6, 1), stone);
      pil.position.set(Po.x + sx, portalBase.y + 2.8, Po.y);
      pil.castShadow = true;
      scene.add(pil);
    }
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(9, 1, 1.3), stone);
    lintel.position.set(Po.x, portalBase.y + 6.1, Po.y);
    scene.add(lintel);
    portalRing.position.set(Po.x, portalBase.y + 3, Po.y);
    portalDisc.position.copy(portalRing.position);
    portalLight.position.copy(portalRing.position).add(new THREE.Vector3(0, 0, 1.5));
    scene.add(portalRing, portalDisc, portalLight);
  }

  function randomSpot(): THREE.Vector3 {
    const a = rand(0, Math.PI * 2), r = Math.sqrt(rng()) * (R - 3);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    return new THREE.Vector3(x, heightAt(x, z), z);
  }

  const sunOffset = sunDir.clone().multiplyScalar(90);
  const chimneys = ctx.chimneys!.map((c) => ({ ...c, t: rng() }));
  return {
    sun,
    ambientFx: quality.ambientFx,
    scene,
    terrain,
    destructibles: D,
    grass,
    decor,
    envScene,
    portal: portalRing.position.clone(),
    start: new THREE.Vector3(PLACES.start.x, heightAt(PLACES.start.x, PLACES.start.y), PLACES.start.y),
    randomGroundPoint: randomSpot,
    update(t, dt, focus) {
      // Shadows follow the player so they stay sharp in a big world
      sun.target.position.set(Math.round(focus.x), 0, Math.round(focus.z));
      sun.position.copy(sun.target.position).add(sunOffset);
      portalRing.rotation.z = t * 0.6;
      discMat.opacity = 0.42 + Math.sin(t * 3) * 0.1;
      portalLight.intensity = 55 + Math.sin(t * 7) * 8;
      cloudSea.rotation.y = t * 0.003;
      skyClouds.rotation.y = t * 0.002;
      pond.update(t);
      if (D.isLooseAttached(blades)) blades.rotateZ(dt * 0.7);
      // Lazy wisps of chimney smoke from houses that still have their chimney
      if (this.ambientFx) {
        for (const c of chimneys) {
          c.t -= dt;
          if (c.t > 0) continue;
          c.t = 0.35 + Math.random() * 0.3;
          if (!D.pieces[c.id].alive || Math.abs(c.top.x - focus.x) > 70 || Math.abs(c.top.z - focus.z) > 70) continue;
          smoke.emit(c.top, { count: 1, color: 0xd9d6d2, color2: 0xa9a5a0, alpha: 0.28, speed: 0.35, life: 4.5, size: 0.7, grow: 2.6, gravity: -0.55, drag: 0.4, dir: new THREE.Vector3(0.35, 1, 0.15), spread: 0.25, posJitter: 0.15 });
        }
      }
    },
  };
}
