import * as THREE from 'three';
import { mulberry32 } from './rng';
import { Terrain, heightAt, PLACES, WORLD_R, WATER_LEVEL, roadDistance, HUB_TERRAIN, terrainUniforms } from './terrain';
import { Destructibles } from './destructibles';
import type { ParticleSystem } from './particles';
import * as S from './structures';
import { Grass } from './grass';
import { Decor } from './decor';
import { getTextures, waterNormals } from './textures';
import { createPond, createIceSheet, createLavaSea, createVoidSea } from './water';
import type { QualitySettings } from './quality';
import { WILD_DEFS, WILDS, WILD_START, WILD_PORTAL, lakeDist, lavaRiverDistance, plateauK, type Look, type WildDef, type WildId, type WorldId } from './biomes';
import { buildGate, buildShop, type Gate, type ShopPavilion } from './landmarks';

export interface World {
  id: WorldId;
  /** Outer-world settings (null in the village). */
  def: WildDef | null;
  look: Look;
  /** Everything that belongs to this world; removed and freed when you leave. */
  root: THREE.Group;
  terrain: Terrain;
  destructibles: Destructibles;
  grass: Grass;
  decor: Decor;
  /** Sky-only scene for building the reflection/ambient environment map. */
  envScene: THREE.Scene;
  /** Purely decorative effects such as chimney smoke (off on low quality). */
  ambientFx: boolean;
  start: THREE.Vector3;
  startYaw: number;
  gates: Gate[];
  shop: ShopPavilion | null;
  randomGroundPoint(): THREE.Vector3;
  update(t: number, dt: number, focus: THREE.Vector3): void;
  dispose(): void;
}

const HUB_LOOK: Look = {
  sky: { top: 0x2f63c9, mid: 0x8cbcf0, horizon: 0xffd9ae, bottom: 0xb7c9e8, sunGlow: 0xffc780 },
  sunDir: [-0.55, 0.42, -0.72], sunColor: 0xffe0b5, sunIntensity: 2.0, sunDisk: [1.7, 1.5, 1.1], sunSize: 14,
  hemiSky: 0xd6e8ff, hemiGround: 0x7a8a5c, hemiIntensity: 1.0,
  fog: 0xcfdcea, fogNear: 70, fogFar: 270, exposure: 1, envIntensity: 0.9, bloom: 0.75,
  clouds: { color: 0xffffff, emissive: 0x8d929c, sky: true },
  underside: [0x8a6648, 0x6e6a80, 0x4a4566],
};

// ---------------------------------------------------------------- sky
const SKY_NOISE = /* glsl */ `
  float sHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float sNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(sHash(i), sHash(i + vec2(1.0, 0.0)), u.x), mix(sHash(i + vec2(0.0, 1.0)), sHash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float sFbm(vec2 p) {
    float s = 0.0, a = 0.5;
    for (int i = 0; i < 5; i++) { s += a * sNoise(p); p = p * 2.02 + 7.1; a *= 0.5; }
    return s;
  }`;

function makeSky(look: Look) {
  const s = look.sky;
  const sunDir = new THREE.Vector3(...look.sunDir).normalize();
  const uniforms = {
    top: { value: new THREE.Color(s.top) },
    mid: { value: new THREE.Color(s.mid) },
    horizon: { value: new THREE.Color(s.horizon) },
    bottom: { value: new THREE.Color(s.bottom) },
    sunGlow: { value: new THREE.Color(s.sunGlow) },
    sunDir: { value: sunDir },
    uStars: { value: s.stars ?? 0 },
    uAurora: { value: s.aurora ? 1 : 0 },
    uSmoke: { value: s.smoke ?? 0 },
    uEclipse: { value: s.eclipse ? 1 : 0 },
    uTime: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform vec3 top, mid, horizon, bottom, sunDir, sunGlow;
      uniform float uStars, uAurora, uSmoke, uEclipse, uTime;
      varying vec3 vDir;
      ${SKY_NOISE}
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 c = h > 0.0 ? mix(mix(horizon, mid, smoothstep(0.0, 0.2, h)), top, smoothstep(0.2, 0.8, h))
                         : mix(horizon, bottom, smoothstep(0.0, -0.25, h));
        float s = max(dot(d, sunDir), 0.0);
        c += sunGlow * (pow(s, 8.0) * 0.25 + pow(s, 90.0) * 0.6) * (1.0 - uEclipse * 0.6);
        vec2 sp = d.xz / (abs(d.y) + 0.35);
        if (uStars > 0.0) {
          vec3 cell = floor(d * 260.0);
          float r = fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
          float star = step(0.9965, r) * smoothstep(0.02, 0.25, h);
          c += vec3(0.85, 0.9, 1.0) * star * (0.55 + 0.45 * sin(uTime * 2.5 + r * 400.0)) * uStars * 1.6;
          // Faint nebula
          float neb = sFbm(sp * 1.4 + 3.0);
          c += vec3(0.35, 0.12, 0.6) * pow(neb, 3.0) * uStars * smoothstep(0.0, 0.5, h) * 0.9;
        }
        if (uAurora > 0.0) {
          float az = atan(d.z, d.x);
          float w = sin(az * 2.0 + uTime * 0.05 + sNoise(vec2(az * 3.0, uTime * 0.07)) * 2.5);
          float curtain = smoothstep(0.12, 0.3, h) * smoothstep(0.75, 0.32, h) * smoothstep(0.1, 0.9, w);
          float rays = 0.55 + 0.45 * sNoise(vec2(az * 80.0, uTime * 0.4 + h * 2.0));
          vec3 ac = mix(vec3(0.15, 1.3, 0.65), vec3(0.75, 0.25, 1.2), smoothstep(0.25, 0.6, h));
          c += ac * curtain * rays * 0.75;
        }
        if (uSmoke > 0.0) {
          float sm = sFbm(sp * 0.8 + vec2(uTime * 0.01, uTime * 0.006));
          float k = smoothstep(0.35, 0.75, sm) * smoothstep(-0.05, 0.3, h) * uSmoke;
          c = mix(c, vec3(0.06, 0.03, 0.03), k * 0.85);
          c += vec3(0.6, 0.18, 0.04) * smoothstep(0.45, 0.6, sm) * smoothstep(0.3, 0.0, h) * 0.4 * uSmoke;
        }
        if (uEclipse > 0.0) {
          float ang = acos(clamp(dot(d, sunDir), -1.0, 1.0));
          float disk = 0.075;
          float corona = exp(-max(ang - disk, 0.0) * 30.0) * step(disk, ang);
          float ray = 0.6 + 0.4 * sNoise(vec2(atan(dot(d, vec3(0.0, 1.0, 0.0)), dot(d, cross(sunDir, vec3(0.0, 1.0, 0.0)))) * 18.0, uTime * 0.2));
          c += vec3(0.9, 0.55, 1.6) * corona * ray * 2.2;
          c += vec3(1.6, 1.3, 2.2) * smoothstep(0.004, 0.0, abs(ang - disk)) * 1.5;
          c = mix(c, vec3(0.0), step(ang, disk) * 0.97);
        }
        gl_FragColor = vec4(c * 0.9, 1.0);
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(500, 48, 24), mat);
  const group = new THREE.Group();
  group.add(sky);
  if (!s.eclipse) {
    const sunDisk = new THREE.Mesh(new THREE.SphereGeometry(look.sunSize, 24, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(...look.sunDisk), fog: false }));
    sunDisk.position.copy(sunDir).multiplyScalar(420);
    group.add(sunDisk);
  }
  const env = new THREE.Scene();
  env.add(group.clone());
  return { group, env, uniforms, sunDir };
}

/** Rocky underside so it reads as a floating island. */
function makeUnderside(look: Look, rng: () => number) {
  const R = WORLD_R;
  const rand = (a: number, b: number) => a + (b - a) * rng();
  const depth = 34;
  const g = new THREE.ConeGeometry(R, depth, 96, 7);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const jit = new Map<string, [number, number]>();
  const colors: number[] = [];
  const c = new THREE.Color(), top = new THREE.Color(look.underside[0]), midC = new THREE.Color(look.underside[1]), low = new THREE.Color(look.underside[2]);
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    if (y < depth / 2 - 0.01) {
      const k = `${x.toFixed(2)},${y.toFixed(2)},${z.toFixed(2)}`;
      if (!jit.has(k)) jit.set(k, [rand(0.84, 1.1), rand(-1, 1)]);
      const [s, dy] = jit.get(k)!;
      x *= s; z *= s; y += dy;
      // The flat top cap sags toward the middle so it stays under lakes and rifts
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
  return m;
}

function makeClouds(look: Look, rng: () => number) {
  const rand = (a: number, b: number) => a + (b - a) * rng();
  const cloudMat = new THREE.MeshStandardMaterial({ color: look.clouds.color, roughness: 1, emissive: look.clouds.emissive });
  const cloudSea = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 3), cloudMat, 300);
  const skyClouds = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 3), cloudMat, 160);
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
  skyClouds.visible = look.clouds.sky;
  return { cloudSea, skyClouds };
}

/** A curtain of falling water down a cliff (faces +z), from y0 down to y1, `w` wide. */
function makeWaterfall(x: number, z: number, y0: number, y1: number, w: number) {
  const h = Math.max(2, y0 - y1);
  const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 } }]);
  const mat = new THREE.ShaderMaterial({
    uniforms,
    fog: true,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 p = position;
        // Bulge out at the top, as water spills over the lip
        p.z += sin(uv.y * 3.14159) * 0.6 + (1.0 - uv.y) * 0.0;
        vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <fog_pars_fragment>
      uniform float uTime;
      varying vec2 vUv;
      float wHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float wNoise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(wHash(i), wHash(i + vec2(1.0, 0.0)), u.x), mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), u.x), u.y);
      }
      void main() {
        float flow = vUv.y * 2.5 + uTime * 1.6;
        float n = wNoise(vec2(vUv.x * 22.0, flow)) * 0.6 + wNoise(vec2(vUv.x * 55.0, flow * 2.1)) * 0.4;
        float streak = smoothstep(0.35, 0.85, n);
        vec3 col = mix(vec3(0.45, 0.68, 0.85), vec3(1.0), streak * 0.85 + 0.1);
        // Foam where it lands
        col = mix(col, vec3(1.0), smoothstep(0.12, 0.0, vUv.y));
        float edge = smoothstep(0.0, 0.14, vUv.x) * smoothstep(1.0, 0.86, vUv.x);
        float a = (0.62 + 0.35 * streak) * edge;
        gl_FragColor = vec4(col, a);
        #include <fog_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h, 8, 16), mat);
  mesh.position.set(x, y1 + h / 2, z);
  mesh.renderOrder = 3;
  return { mesh, base: new THREE.Vector3(x, y1 + 0.3, z + 1.2), update(t: number) { uniforms.uTime.value = t; } };
}

/** Free every geometry, material and texture under a root. */
function disposeTree(root: THREE.Object3D, shared: Set<unknown>) {
  const mats = new Set<THREE.Material>(), geos = new Set<THREE.BufferGeometry>(), texs = new Set<THREE.Texture>();
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry) geos.add(m.geometry);
    const mm = (m as { material?: THREE.Material | THREE.Material[] }).material;
    if (mm) for (const x of Array.isArray(mm) ? mm : [mm]) mats.add(x);
  });
  for (const m of mats) {
    for (const v of Object.values(m)) if (v instanceof THREE.Texture) texs.add(v);
    if (m instanceof THREE.ShaderMaterial) for (const u of Object.values(m.uniforms)) if (u.value instanceof THREE.Texture) texs.add(u.value);
  }
  for (const g of geos) if (!shared.has(g)) g.dispose();
  for (const m of mats) if (!shared.has(m)) m.dispose();
  for (const t of texs) if (!shared.has(t)) t.dispose();
}

const sharedTextures = () => new Set<unknown>(Object.values(getTextures()));

// ================================================================ the village hub

export function createHub(particles: ParticleSystem, smoke: ParticleSystem, quality: QualitySettings): World {
  const rng = mulberry32(7);
  const rand = (a: number, b: number) => a + (b - a) * rng();
  const R = WORLD_R;
  const root = new THREE.Group();
  const look = HUB_LOOK;
  const sky = makeSky(look);
  root.add(sky.group);

  const terrain = new Terrain(HUB_TERRAIN);
  root.add(terrain.mesh, makeUnderside(look, rng));
  const pond = createPond(waterNormals(), PLACES.pond.x, PLACES.pond.y, 13.5);
  root.add(pond.mesh);
  const { cloudSea, skyClouds } = makeClouds(look, rng);
  root.add(cloudSea, skyClouds);

  // ---------------------------------------------------------------- breakable world
  const D = new Destructibles(root, particles, S.createKinds(), smoke);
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

  // Plaza: the well, a market stall, and the hand shop
  reserve(V.x, V.y, 8);
  S.well(ctx, V.x, V.y);
  S.stall(ctx, V.x - 4.6, V.y + 3.2, Math.atan2(4.6, -3.2), 0xd9534f);
  const shopX = V.x + 4.6, shopZ = V.y - 4.2;
  const shop = buildShop(ctx, root, shopX, shopZ, Math.atan2(-shopX, -shopZ));
  for (let a = 0; a < 8; a++) {
    const ang = (a / 8) * Math.PI * 2 + Math.PI / 8;
    const x = V.x + Math.cos(ang) * 8.2, z = V.y + Math.sin(ang) * 8.2;
    if (roadDistance(x, z) > 1.8 && Math.hypot(x - shopX, z - shopZ) > 4) S.lampPost(ctx, x, z);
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
  const Fd = PLACES.field;
  S.fence(ctx, [[Fd.x - 9, Fd.y - 6], [Fd.x + 9, Fd.y - 6], [Fd.x + 9, Fd.y + 6], [Fd.x - 9, Fd.y + 6], [Fd.x - 9, Fd.y - 1.5]]);
  for (let i = 0; i < 7; i++) S.hayBale(ctx, Fd.x + rand(-7, 7), Fd.y + rand(-4, 4), rand(0, 3));
  reserve(Fd.x, Fd.y, 11);
  S.fence(ctx, [[-3.5, 20], [-4.5, 30], [-3.5, 40]]);
  S.fence(ctx, [[3.5, 20], [4.5, 29]]);
  for (const z of [14, 24, 44, 54]) S.lampPost(ctx, 2.6, z);
  const P = PLACES.pond;
  S.dock(ctx, P.x + 9, P.y - 5, Math.atan2(-9, 5), WATER_LEVEL + 0.35);

  // The portal plaza: one gate per outer world, in a gentle arc facing the village
  const Po = PLACES.portal;
  reserve(Po.x, Po.y, 17);
  const gates: Gate[] = WILDS.map((id, i) => {
    const def = WILD_DEFS[id];
    const half = (WILDS.length - 1) / 2;
    const t = (i - half) / half;
    const x = Po.x + t * 17, z = Po.y - 3 + Math.abs(t) * 3.5;
    return buildGate(ctx, root, x, z, -t * 0.3, id, def.portal[0], def.portal[1]);
  });
  // Lamp posts and benches of stone around the plaza
  for (const sx of [-1, 1]) {
    S.lampPost(ctx, Po.x + sx * 5, Po.y + 9);
    S.lampPost(ctx, Po.x + sx * 21.5, Po.y + 4);
  }
  S.crystals(ctx, Po.x - 22, Po.y - 3, 1.2);
  S.crystals(ctx, Po.x + 22, Po.y - 3, 1.2);

  // Forest
  const treeSpots: { x: number; z: number }[] = [];
  const grove = (x: number, z: number) => 0.5 + 0.5 * Math.sin(x * 0.07 + 1.3) * Math.cos(z * 0.06 - 0.4) + 0.25 * Math.sin(x * 0.17 + z * 0.13);
  for (let tries = 0; tries < 12000 && treeSpots.length < 260; tries++) {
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
  D.finalize();

  // ---------------------------------------------------------------- grass & small details
  const grass = new Grass(root, terrain, quality.grass);
  const decor = new Decor(root);
  {
    const open = (x: number, z: number) => {
      const y = heightAt(x, z);
      return y > WATER_LEVEL + 0.2 && y < 9 && roadDistance(x, z) > 1.6 && Math.hypot(x - V.x, z - V.y) > 7.5 && Math.hypot(x, z) < R - 3 && Math.hypot((x - Po.x) * 0.8, (z - Po.y) * 1.6) > 14;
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
    const byHouse = () => {
      const h = houseSpots[Math.floor(rng() * houseSpots.length)];
      const side = Math.floor(rng() * 4);
      const along = rand(-0.5, 0.5), gap = rand(0.3, 0.7);
      let lx = side < 2 ? along * h.w : (side === 2 ? -1 : 1) * (h.w / 2 + gap);
      const lz = side < 2 ? (side === 0 ? 1 : -1) * (h.d / 2 + gap) : along * h.d;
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

  function randomSpot(): THREE.Vector3 {
    const a = rand(0, Math.PI * 2), r = Math.sqrt(rng()) * (R - 3);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    return new THREE.Vector3(x, heightAt(x, z), z);
  }

  const chimneys = ctx.chimneys!.map((c) => ({ ...c, t: rng() }));
  const shared = sharedTextures();
  return {
    id: 'hub',
    def: null,
    look,
    root,
    ambientFx: quality.ambientFx,
    terrain,
    destructibles: D,
    grass,
    decor,
    envScene: sky.env,
    gates,
    shop,
    start: new THREE.Vector3(PLACES.start.x, heightAt(PLACES.start.x, PLACES.start.y), PLACES.start.y),
    startYaw: 0,
    randomGroundPoint: randomSpot,
    update(t, dt, focus) {
      terrainUniforms.uTime.value = t;
      sky.uniforms.uTime.value = t;
      cloudSea.rotation.y = t * 0.003;
      skyClouds.rotation.y = t * 0.002;
      pond.update(t);
      for (const g of gates) g.update(t);
      shop.update(t);
      if (D.isLooseAttached(blades)) blades.rotateZ(dt * 0.7);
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
    dispose() {
      grass.dispose();
      disposeTree(root, shared);
    },
  };
}

// ================================================================ the outer worlds

export function createWilds(id: WildId, particles: ParticleSystem, smoke: ParticleSystem, quality: QualitySettings, seed: number): World {
  const def = WILD_DEFS[id];
  const look = def.look;
  const rng = mulberry32(seed);
  const rand = (a: number, b: number) => a + (b - a) * rng();
  const R = WORLD_R;
  const root = new THREE.Group();
  const sky = makeSky(look);
  root.add(sky.group);
  const terrain = new Terrain(def.terrain);
  root.add(terrain.mesh, makeUnderside(look, rng));
  const { cloudSea, skyClouds } = makeClouds(look, rng);
  root.add(cloudSea, skyClouds);

  // Lakes / rivers of the world's liquid
  const liquids: { mesh: THREE.Object3D; update(t: number): void }[] = [];
  if (def.liquid === 'water') for (const [x, z, r] of def.lakes) liquids.push(createPond(waterNormals(), x, z, r + 0.5, def.waterColors));
  if (def.liquid === 'ice') for (const [x, z, r] of def.lakes) liquids.push(createIceSheet(x, z, r, getTextures().rock));
  if (def.liquid === 'lava') liquids.push(createLavaSea(R - 2));
  if (def.liquid === 'void') liquids.push(createVoidSea(R - 2));
  for (const l of liquids) root.add(l.mesh);

  const D = new Destructibles(root, particles, S.createKinds(), smoke);
  const ctx: S.Ctx = { D, rng };
  const reserved: { x: number; z: number; r: number }[] = [];
  const wet = (x: number, z: number, pad: number) =>
    lakeDist(def.lakes, x, z) < pad || (def.liquid === 'lava' && lavaRiverDistance(x, z) < 4.5 + pad) || heightAt(x, z) < WATER_LEVEL + 0.3;
  /** How steep the ground is here (rise over run). Nothing grows on cliffs. */
  const slopeAt = (x: number, z: number) => Math.hypot(heightAt(x + 1, z) - heightAt(x - 1, z), heightAt(x, z + 1) - heightAt(x, z - 1)) / 2;
  const free = (x: number, z: number, r: number) =>
    Math.hypot(x, z) < R - 5 - r &&
    slopeAt(x, z) < 0.9 &&
    !wet(x, z, r + 1) &&
    Math.hypot(x - WILD_START.x, z - (WILD_START.y + WILD_PORTAL.y) / 2) > 10 + r &&
    reserved.every((o) => Math.hypot(x - o.x, z - o.z) > o.r + r);
  const reserve = (x: number, z: number, r: number) => reserved.push({ x, z, r });
  function randomSpot(): THREE.Vector3 {
    const a = rand(0, Math.PI * 2), r = Math.sqrt(rng()) * (R - 3);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    return new THREE.Vector3(x, heightAt(x, z), z);
  }
  /** Place up to n things of radius r wherever there's room. */
  const scatter = (n: number, r: number, put: (x: number, z: number) => void, where: (x: number, z: number) => boolean = () => true, tries = 40) => {
    const spots: { x: number; z: number }[] = [];
    for (let i = 0; i < n * tries && spots.length < n; i++) {
      const p = randomSpot();
      if (!where(p.x, p.z) || !free(p.x, p.z, r)) continue;
      put(p.x, p.z);
      reserve(p.x, p.z, r);
      spots.push({ x: p.x, z: p.z });
    }
    return spots;
  };

  // The way home
  const home = buildGate(ctx, root, WILD_PORTAL.x, WILD_PORTAL.y, 0, 'hub', 0xffe28a, 0xff7ad8, id === 'void' ? 0x4a4058 : id === 'ember' ? 0x4a3e3a : 0x8d8698);
  reserve(WILD_PORTAL.x, WILD_PORTAL.y, 6);

  let treeSpots: { x: number; z: number }[] = [];
  let waterfall: ReturnType<typeof makeWaterfall> | null = null;
  const grove = (x: number, z: number) => 0.5 + 0.5 * Math.sin(x * 0.07 + 1.3) * Math.cos(z * 0.06 - 0.4) + 0.25 * Math.sin(x * 0.17 + z * 0.13);
  if (id === 'highlands') {
    // The waterfall: find where the plateau's cliff drops toward the lake, straight north of it
    const [lx, lz] = def.lakes[0];
    let bestZ = lz - 14, bestDrop = 0;
    for (let z = lz - 6; z > lz - 34; z -= 0.5) {
      const drop = heightAt(lx, z - 1.5) - heightAt(lx, z + 1.5);
      if (drop > bestDrop) { bestDrop = drop; bestZ = z; }
    }
    const topY = heightAt(lx, bestZ - 3);
    waterfall = makeWaterfall(lx, bestZ + 0.8, topY + 0.2, WATER_LEVEL, 10);
    root.add(waterfall.mesh);
    reserve(lx, bestZ, 6);
    // Ruins crowning the highest hills (outside the plateau), a watchtower on the plateau's edge
    const hills: { x: number; z: number; h: number }[] = [];
    for (let i = 0; i < 900; i++) {
      const p = randomSpot();
      if (plateauK(p.x, p.z, terrain.noises.n3) > 0.2 || Math.hypot(p.x, p.z) > R - 12) continue;
      hills.push({ x: p.x, z: p.z, h: p.y });
    }
    hills.sort((a, b) => b.h - a.h);
    let placed = 0;
    for (const hl of hills) {
      if (placed >= 3) break;
      if (!free(hl.x, hl.z, 8)) continue;
      if (placed === 0) S.standingStones(ctx, hl.x, hl.z, 6, 0xb0a48c);
      else if (placed === 1) S.ruins(ctx, hl.x, hl.z, rand(0, 3));
      else S.brokenWall(ctx, hl.x, hl.z, rand(0, 3), 12, 0xb0a48c, 6);
      reserve(hl.x, hl.z, 9);
      placed++;
    }
    reserve(-26, -40, S.tower(ctx, -26, -40, 0.9));
    // Trees in clumps with open meadows between; pines up on the plateau
    treeSpots = scatter(170, 1.4, (x, z) => {
      const up = plateauK(x, z, terrain.noises.n3) > 0.6, roll = rng();
      S.tree(ctx, x, z, rand(1.0, 1.7), up && roll < 0.7 ? 'pine' : roll < 0.2 ? 'birch' : 'oak');
    }, (x, z) => rng() < Math.pow(Math.max(0, grove(x, z) - 0.35), 1.5) * 1.6, 40);
    scatter(120, 0.8, (x, z) => S.bush(ctx, x, z, rand(0.7, 1.3)));
    scatter(60, 1.4, (x, z) => S.rock(ctx, x, z, rand(0.8, 3)));
    scatter(16, 1.8, (x, z) => S.fallenLog(ctx, x, z, rand(0, 3.14), rand(0.8, 1.3)));
  } else if (id === 'woods') {
    // Ancient stones on a rise, a ruined tower, mossy ruins and a deep forest
    S.standingStones(ctx, -20, -10, 7, 0x8a8a7a);
    reserve(-20, -10, 9);
    reserve(-36, 28, S.tower(ctx, -36, 28, 0.8));
    S.ruins(ctx, 30, 26, 0.6);
    reserve(30, 26, 9);
    S.brokenWall(ctx, -6, -34, 0.3, 9, 0x8f8f80);
    reserve(-6, -34, 5.5);
    treeSpots = scatter(300, 1.4, (x, z) => {
      const h = heightAt(x, z), roll = rng();
      S.tree(ctx, x, z, rand(0.95, 1.6), h > 7 || roll < 0.22 ? 'pine' : roll < 0.38 ? 'birch' : 'oak');
    }, (x, z) => rng() < grove(x, z) + 0.2, 30);
    scatter(16, 2, (x, z) => S.giantMushroom(ctx, x, z, rand(0.8, 1.3), [0xc8403a, 0xd8a24a, 0x9a6ad8][Math.floor(rng() * 3)]));
    scatter(300, 0.8, (x, z) => S.bush(ctx, x, z, rand(0.6, 1.2)));
    scatter(40, 1.8, (x, z) => S.fallenLog(ctx, x, z, rand(0, 3.14), rand(0.8, 1.3)));
    scatter(70, 1.2, (x, z) => S.rock(ctx, x, z, rand(0.6, 2.6)));
    scatter(10, 1.2, (x, z) => S.crystals(ctx, x, z, rand(0.8, 1.4)));
  } else if (id === 'frost') {
    reserve(34, -26, S.tower(ctx, 34, -26, 2.2));
    S.brokenWall(ctx, 28, 24, -0.6, 12, 0x9aa4b4);
    reserve(28, 24, 7);
    S.standingStones(ctx, -30, 30, 6, 0x8a94a6);
    reserve(-30, 30, 8);
    treeSpots = scatter(220, 1.4, (x, z) => (rng() < 0.85 ? S.snowPine(ctx, x, z, rand(0.9, 1.6)) : S.deadTree(ctx, x, z, rand(0.8, 1.2), 0x5a524e)), (x, z) => rng() < grove(x, z) + 0.05, 30);
    scatter(36, 2.2, (x, z) => S.spires(ctx, x, z, rand(0.8, 1.6), 'icecrystal', new THREE.Color(0x9fdcff)));
    scatter(80, 1.2, (x, z) => S.rock(ctx, x, z, rand(0.6, 2.8)));
    scatter(8, 3, (x, z) => S.bones(ctx, x, z, rand(0, 6), rand(1, 1.6), 0xe6e2da));
  } else if (id === 'ember') {
    S.brokenWall(ctx, -26, -30, 0.4, 16, 0x3a3236, 6);
    S.brokenWall(ctx, -14, -40, -1.1, 12, 0x3a3236, 6);
    reserve(-22, -34, 11);
    S.brokenWall(ctx, 34, 20, 1.2, 14, 0x3a3236, 6);
    reserve(34, 20, 8);
    treeSpots = scatter(110, 1.4, (x, z) => S.deadTree(ctx, x, z, rand(0.9, 1.5), 0x1e1814, rng() < 0.3 ? new THREE.Color(1.6, 0.45, 0.08) : undefined), (x, z) => rng() < grove(x, z), 30);
    scatter(60, 2, (x, z) => S.spires(ctx, x, z, rand(0.8, 1.8), 'obsidian', 0x2a2030));
    scatter(70, 1.2, (x, z) => S.rock(ctx, x, z, rand(0.7, 2.8)));
    scatter(14, 3, (x, z) => S.bones(ctx, x, z, rand(0, 6), rand(1.2, 2.2), 0xb8a890));
  } else {
    // The Abyss: obelisks, crystal spires, twisted trees with glowing fruit
    const rune = new THREE.Color(1.6, 0.6, 3.2);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.3;
      const x = Math.cos(a) * 24, z = -10 + Math.sin(a) * 24;
      if (free(x, z, 1.5)) { S.obelisk(ctx, x, z, rand(1, 1.4), 0x2a2434, rune); reserve(x, z, 2); }
    }
    treeSpots = scatter(90, 1.4, (x, z) => S.deadTree(ctx, x, z, rand(1, 1.7), 0x241a2e, rng() < 0.7 ? new THREE.Color(0.35, 1.3, 1.5) : new THREE.Color(1.4, 0.4, 1.3)), (x, z) => rng() < grove(x, z), 30);
    scatter(50, 2.4, (x, z) => S.spires(ctx, x, z, rand(1, 2.2), 'crystal', rng() < 0.5 ? new THREE.Color(0.6, 0.25, 1.5) : new THREE.Color(0.2, 1.0, 1.3)));
    scatter(16, 2, (x, z) => S.giantMushroom(ctx, x, z, rand(0.7, 1.2), rng() < 0.5 ? new THREE.Color(0.2, 0.95, 0.85) : new THREE.Color(0.9, 0.25, 1.05), true));
    scatter(60, 1.2, (x, z) => S.rock(ctx, x, z, rand(0.7, 2.6)));
    scatter(10, 3, (x, z) => S.bones(ctx, x, z, rand(0, 6), rand(1.4, 2.4), 0x8a8090));
  }
  D.finalize();

  // Tint rocks to match the world
  const ROCK_TINT: Record<WildId, number> = { highlands: 0xb8a890, woods: 0x7f9a6a, frost: 0xb8c8de, ember: 0x3a3236, void: 0x3a3048 };
  for (const p of D.pieces) {
    if (p.kind.name === 'rock') {
      p.color.set(ROCK_TINT[id]).multiplyScalar(0.85 + Math.random() * 0.3);
      p.kind.mesh.setColorAt(p.index, p.color);
    }
  }
  for (const k of new Set(D.pieces.map((p) => p.kind))) if (k.mesh.instanceColor) k.mesh.instanceColor.needsUpdate = true;

  // Floating rocks drifting around the Abyss
  const floaters: { m: THREE.Mesh; y: number; ph: number }[] = [];
  if (id === 'void' || id === 'ember') {
    const mat = new THREE.MeshStandardMaterial({ color: id === 'void' ? 0x2a2236 : 0x2e2622, roughness: 0.95, flatShading: true });
    const geo = S.organic(new THREE.DodecahedronGeometry(1, 1), 0.25, 0.6, 1.1, 9);
    for (let i = 0; i < 26; i++) {
      const a = rand(0, Math.PI * 2), r = rand(80, 170);
      const m = new THREE.Mesh(geo, mat);
      const s = rand(2, 9);
      m.scale.set(s * rand(0.8, 1.4), s * rand(0.5, 1.2), s);
      m.rotation.set(rand(0, 3), rand(0, 3), rand(0, 3));
      m.position.set(Math.cos(a) * r, rand(-10, 45), Math.sin(a) * r);
      root.add(m);
      floaters.push({ m, y: m.position.y, ph: rand(0, 6) });
    }
  }

  // ---------------------------------------------------------------- grass & details
  const grass = new Grass(root, terrain, quality.grass);
  const decor = new Decor(root);
  {
    const open = (x: number, z: number) => Math.hypot(x, z) < R - 3 && !wet(x, z, 0.5);
    const near = (r0: number, r1: number) => () => {
      if (!treeSpots.length) return null;
      const o = treeSpots[Math.floor(rng() * treeSpots.length)];
      const a = rand(0, Math.PI * 2), r = rand(r0, r1);
      const x = o.x + Math.cos(a) * r, z = o.z + Math.sin(a) * r;
      return open(x, z) ? { x, z } : null;
    };
    const anywhere = () => {
      const p = randomSpot();
      return open(p.x, p.z) ? { x: p.x, z: p.z } : null;
    };
    if (id === 'highlands') {
      decor.scatter('flower', 4200, anywhere, rng);
      decor.scatter('tuft', 2600, anywhere, rng);
      decor.scatter('clover', 1400, anywhere, rng);
      decor.scatter('fern', 900, near(1.2, 4), rng);
      decor.scatter('mushroom', 300, near(0.7, 3), rng);
      decor.scatter('pebble', 600, anywhere, rng);
      const [lx, lz, lr] = def.lakes[0];
      decor.scatter('reed', 300, () => {
        const a = rand(0, Math.PI * 2), r = rand(lr - 3, lr + 0.5);
        return { x: lx + Math.cos(a) * r, z: lz + Math.sin(a) * r };
      }, rng);
      decor.scatter('lily', 30, () => {
        const a = rand(0, Math.PI * 2), r = rand(2, lr - 4);
        return { x: lx + Math.cos(a) * r, z: lz + Math.sin(a) * r };
      }, rng);
    } else if (id === 'woods') {
      decor.scatter('tuft', 2400, () => (rng() < 0.5 ? near(1.2, 3.5)() : anywhere()), rng);
      decor.scatter('fern', 2600, near(1.2, 5), rng);
      decor.scatter('leaves', 1400, near(1.2, 5), rng);
      decor.scatter('twig', 500, near(1.2, 5), rng);
      decor.scatter('mushroom', 700, near(0.7, 3), rng);
      decor.scatter('clover', 1000, anywhere, rng);
      decor.scatter('flower', 1400, anywhere, rng);
      decor.scatter('pebble', 500, anywhere, rng);
      const [lx, lz, lr] = def.lakes[0];
      decor.scatter('reed', 320, () => {
        const a = rand(0, Math.PI * 2), r = rand(lr - 4, lr + 0.5);
        return { x: lx + Math.cos(a) * r, z: lz + Math.sin(a) * r };
      }, rng);
      decor.scatter('lily', 40, () => {
        const a = rand(0, Math.PI * 2), r = rand(2, lr - 4);
        return { x: lx + Math.cos(a) * r, z: lz + Math.sin(a) * r };
      }, rng);
    } else if (id === 'frost') {
      decor.scatter('pebble', 900, anywhere, rng, 0xd8e8ff);
      decor.scatter('tuft', 900, anywhere, rng, 0xc8d4c0);
      decor.scatter('twig', 300, near(1.2, 4), rng, 0x8a8a8a);
    } else if (id === 'ember') {
      decor.scatter('pebble', 1400, anywhere, rng, 0x4a3a36);
      decor.scatter('twig', 600, anywhere, rng, 0x2a2220);
      decor.scatter('tuft', 500, anywhere, rng, 0x4a3a2a);
    } else {
      decor.scatter('pebble', 1200, anywhere, rng, 0x6a5a8a);
      decor.scatter('mushroom', 900, () => (rng() < 0.6 ? near(0.7, 3)() : anywhere()), rng, 0x88ffee);
      decor.scatter('twig', 300, anywhere, rng, 0x3a2a4a);
    }
    decor.setDensity(quality.decor);
  }
  terrain.onCrater = (x, z, r) => {
    grass.clear(x, z, r);
    decor.remove(x, z, r * 0.9);
  };

  const shared = sharedTextures();
  return {
    id,
    def,
    look,
    root,
    ambientFx: quality.ambientFx,
    terrain,
    destructibles: D,
    grass,
    decor,
    envScene: sky.env,
    gates: [home],
    shop: null,
    start: new THREE.Vector3(WILD_START.x, heightAt(WILD_START.x, WILD_START.y), WILD_START.y),
    startYaw: 0,
    randomGroundPoint: randomSpot,
    update(t) {
      terrainUniforms.uTime.value = t;
      sky.uniforms.uTime.value = t;
      cloudSea.rotation.y = t * 0.003;
      skyClouds.rotation.y = t * 0.002;
      for (const l of liquids) l.update(t);
      home.update(t);
      if (waterfall) {
        waterfall.update(t);
        // Spray and mist where it hits the lake
        if (Math.random() < 0.7) smoke.emit(waterfall.base, { count: 1, color: 0xffffff, color2: 0xcfe6f5, alpha: 0.5, speed: 2.2, dir: new THREE.Vector3(0, 1, 0.6), spread: 0.8, life: 1.6, size: 1.2, grow: 1.6, gravity: -0.3, posJitter: 2.5 });
        if (Math.random() < 0.5) smoke.emit(waterfall.base, { count: 2, color: 0xffffff, alpha: 0.8, speed: 3.5, dir: new THREE.Vector3(0, 1, 0.3), spread: 0.6, life: 0.7, size: 0.12, gravity: 8, posJitter: 2.5, grow: 0 });
      }
      for (const f of floaters) {
        f.m.position.y = f.y + Math.sin(t * 0.3 + f.ph) * 1.5;
        f.m.rotation.y += 0.0008;
      }
    },
    dispose() {
      grass.dispose();
      disposeTree(root, shared);
    },
  };
}
