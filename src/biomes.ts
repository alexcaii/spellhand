import * as THREE from 'three';
import { fbm } from './noise';
import { clamp01, smooth, lerp, WORLD_R, WATER_LEVEL, type TerrainSpec, type Noises } from './terrain';
import type { EnemyKind } from './enemies';

/**
 * The outer worlds you reach through the portals in the village. Each one has its own ground,
 * sky, light, weather, plants and monsters, and gets harder (and pays more) than the last.
 * Tune difficulty and rewards with hpMul / dmgMul / coinMul and the waves.
 */
export type WildId = 'highlands' | 'woods' | 'frost' | 'ember' | 'void';
export type WorldId = 'hub' | WildId;
export const WILDS: WildId[] = ['highlands', 'woods', 'frost', 'ember', 'void'];

/** Which monster look each archetype (walker / floater / brute) wears in a world. */
export type SkinId =
  | 'gloomling' | 'wisp' | 'brute'
  | 'frostling' | 'icewraith' | 'yeti'
  | 'magmaslime' | 'emberwisp' | 'golem'
  | 'shade' | 'watcher' | 'demon';

export interface SkyLook {
  top: number;
  mid: number;
  horizon: number;
  bottom: number;
  /** Colour of the haze around the sun. */
  sunGlow: number;
  /** 0..1: stars in the sky. */
  stars?: number;
  /** Dancing green-violet aurora bands. */
  aurora?: boolean;
  /** Dark smoke drifting across the sky. */
  smoke?: number;
  /** A huge eclipsed sun with a glowing ring. */
  eclipse?: boolean;
}

export interface Look {
  sky: SkyLook;
  sunDir: [number, number, number];
  sunColor: number;
  sunIntensity: number;
  /** Colour of the sun disc (HDR, can go above 1). */
  sunDisk: [number, number, number];
  sunSize: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  fog: number;
  fogNear: number;
  fogFar: number;
  exposure: number;
  envIntensity: number;
  bloom: number;
  /** The sea of clouds under the island, and clouds in the sky. */
  clouds: { color: number; emissive: number; sky: boolean; opacity?: number };
  /** The rocky underside of the floating island: top, middle, bottom colours. */
  underside: [number, number, number];
}

export type Ambient = 'fireflies' | 'snow' | 'ash' | 'motes';
export type Liquid = 'water' | 'ice' | 'lava' | 'void';

export interface WaveDef {
  goal: number;
  population: number;
}

export interface WildDef {
  id: WildId;
  name: string;
  tagline: string;
  /** 1 = first world. */
  tier: number;
  /** CSS colour for the portal and HUD. */
  color: string;
  /** Portal swirl colours (HDR). */
  portal: [number, number];
  look: Look;
  terrain: TerrainSpec;
  liquid: Liquid;
  /** Pond colours (shallow, deep) for water worlds; default is the village pond's. */
  waterColors?: [number, number];
  /** Lakes of water / ice / lava / void: x, z, radius. */
  lakes: [number, number, number][];
  ambient: Ambient;
  skins: Record<EnemyKind, SkinId>;
  /** Wave 1 has only walkers, wave 2 adds floaters, wave 3 adds brutes. */
  waves: [WaveDef, WaveDef, WaveDef];
  hpMul: number;
  dmgMul: number;
  speedMul: number;
  coinMul: number;
  /** Coins for clearing all three waves. */
  clearBonus: number;
  /** Hand we suggest for this world. */
  suggested: string;
}

// Spawn point and return portal of every outer world
export const WILD_START = new THREE.Vector2(0, 52);
export const WILD_PORTAL = new THREE.Vector2(0, 60);

const C = (hex: number) => new THREE.Color(hex);

/** Shared shaping for every outer world: rim mountains, the cliff, a flat landing by the portal. */
function shape(h: number, x: number, z: number, rim: number, startH = 0.8) {
  const r = Math.hypot(x, z);
  h += smooth(WORLD_R * 0.62, WORLD_R * 0.93, r) * rim;
  // Flat ground where you arrive (and around the return portal)
  const ds = Math.hypot(x - WILD_START.x, (z - (WILD_START.y + WILD_PORTAL.y) / 2) * 0.75);
  return lerp(h, startH, 1 - smooth(6, 13, ds));
}
const lakeK = (lakes: [number, number, number][], x: number, z: number) => {
  let k = 0;
  for (const [lx, lz, lr] of lakes) k = Math.max(k, 1 - smooth(lr * 0.55, lr, Math.hypot(x - lx, z - lz)));
  return k;
};
const lakeDist = (lakes: [number, number, number][], x: number, z: number) => {
  let d = Infinity;
  for (const [lx, lz, lr] of lakes) d = Math.min(d, Math.hypot(x - lx, z - lz) - lr);
  return d;
};
/** Thin bright lines (cracks / veins): 1 on the line, 0 away from it. */
const ridged = (n: Noises['n1'], x: number, z: number, width: number) => smooth(1 - width, 1, 1 - Math.abs(fbm(n, x, z, 3) * 2));

// ================================================================ 0. Sunlit Highlands
// Wide open meadows, rolling hills, a raised plateau ringed by layered rock cliffs, a waterfall
// pouring off it into a lake, and old ruins on the hilltops. Strong blue haze so far hills melt
// into the sky.
export const HIGH_LAKES: [number, number, number][] = [[0, -6, 12], [36, 30, 8]];
/** 0 in the south … 1 up on the northern plateau. */
export const plateauK = (x: number, z: number, n: Noises['n3']) => smooth(-19.5, -23, z + fbm(n, x * 0.04, 0.5, 2) * 7 - Math.abs(x) * 0.08);
const HIGH_C = {
  white: C(0xffffff), deep: C(0x3f8f3a), grass: C(0x79bd4a), gold: C(0xc8cf62), meadow: C(0x9ccf58), dirt: C(0xb59a6a), sand: C(0xd8c890), mud: C(0x55603a),
};
const highlands: WildDef = {
  id: 'highlands',
  name: 'Sunlit Highlands',
  tagline: 'Endless meadows, cliffs of layered stone, a waterfall. Gloomlings graze the hills.',
  tier: 1,
  color: '#ffe680',
  portal: [0xffe27a, 0x4ab0ff],
  suggested: 'Human Hand',
  liquid: 'water',
  waterColors: [0x8fd4cc, 0x2f7fa0],
  lakes: HIGH_LAKES,
  ambient: 'fireflies',
  skins: { blob: 'gloomling', wisp: 'wisp', brute: 'brute' },
  waves: [{ goal: 8, population: 10 }, { goal: 11, population: 12 }, { goal: 14, population: 14 }],
  hpMul: 1, dmgMul: 1, speedMul: 1, coinMul: 1, clearBonus: 120,
  look: {
    sky: { top: 0x3274d4, mid: 0x86bdf0, horizon: 0xe4f1fb, bottom: 0xc8dcee, sunGlow: 0xfff0c8 },
    sunDir: [0.4, 0.55, 0.72], sunColor: 0xfff2d8, sunIntensity: 2.3, sunDisk: [1.8, 1.7, 1.4], sunSize: 13,
    hemiSky: 0xd8ecff, hemiGround: 0xb0a07c, hemiIntensity: 1.05,
    fog: 0xcfe2f2, fogNear: 60, fogFar: 320, exposure: 1.02, envIntensity: 0.9, bloom: 0.7,
    clouds: { color: 0xffffff, emissive: 0x9aa4b4, sky: true },
    underside: [0x8a7a5a, 0x6e6a7a, 0x4a4566],
  },
  terrain: {
    seed: 7,
    rockTint: 0x8a7a66,
    strata: true,
    height(x, z, { n1, n2, n3 }) {
      // Long rolling hills
      let h = fbm(n1, x * 0.014, z * 0.014, 4) * 11 + fbm(n2, x * 0.05, z * 0.05, 3) * 1.4;
      // Flat-topped mesas with sheer sides, scattered over the meadows
      const mesa = fbm(n3, x * 0.03 + 7, z * 0.03 - 3, 3);
      h += smooth(0.17, 0.19, mesa) * 7;
      // The northern plateau
      const pk = plateauK(x, z, n3);
      h = lerp(h, 14 + fbm(n2, x * 0.03, z * 0.03, 3) * 3, pk);
      h = shape(h, x, z, 9 + 8 * fbm(n3, x * 0.03, z * 0.03, 2));
      return lerp(h, -3, lakeK(HIGH_LAKES, x, z));
    },
    color(x, z, y, slope, { n2, n3 }, c) {
      const n = 0.5 + 0.9 * fbm(n2, x * 0.035, z * 0.035, 3);
      c.copy(HIGH_C.deep).lerp(HIGH_C.grass, clamp01(n));
      // Big painted patches of golden and light-green meadow
      c.lerp(HIGH_C.gold, smooth(0.15, 0.4, fbm(n3, x * 0.022 + 4, z * 0.022, 3)) * 0.55);
      c.lerp(HIGH_C.meadow, smooth(0.1, 0.35, fbm(n2, x * 0.05 + 9, z * 0.05, 2)) * 0.35);
      const ld = lakeDist(HIGH_LAKES, x, z);
      c.lerp(HIGH_C.sand, 1 - smooth(-1.5, 1.8, ld));
      if (y < WATER_LEVEL) c.lerp(HIGH_C.mud, 0.7);
      // Cliffs: neutral here, so the shader's layered rock shows in its own colours
      c.lerp(HIGH_C.white, smooth(0.7, 1.3, slope));
    },
    grass(x, z, y) {
      const ld = lakeDist(HIGH_LAKES, x, z);
      let density = y < WATER_LEVEL + 0.15 ? 0 : smooth(-0.5, 1.5, ld);
      density *= smooth(3, 6, Math.hypot(x - WILD_START.x, z - WILD_PORTAL.y));
      return { density, height: 1.25 + 0.45 * Math.sin(x * 0.07) * Math.cos(z * 0.06), bareSlope: 1.1 };
    },
  },
};

// ================================================================ 1. Whisperwood
const WOODS_LAKES: [number, number, number][] = [[18, -14, 14]];
const woodsGrove = (x: number, z: number) => 0.5 + 0.5 * Math.sin(x * 0.07 + 1.3) * Math.cos(z * 0.06 - 0.4) + 0.25 * Math.sin(x * 0.17 + z * 0.13);
const WOODS_C = {
  moss: C(0x3f7a34), grass: C(0x6fae48), floor: C(0x5b4a32), rock: C(0x7a7a6e), sand: C(0xb9a57a), mud: C(0x4f4a36), flowers: C(0x9cc45a),
};
const woods: WildDef = {
  id: 'woods',
  name: 'Whisperwood',
  tagline: 'An old, overgrown forest. Gloomlings nest among the ruins.',
  tier: 1,
  color: '#8dff9a',
  portal: [0x52ff8a, 0x1a8a5a],
  suggested: 'Human Hand',
  liquid: 'water',
  lakes: WOODS_LAKES,
  ambient: 'fireflies',
  skins: { blob: 'gloomling', wisp: 'wisp', brute: 'brute' },
  waves: [{ goal: 8, population: 10 }, { goal: 11, population: 12 }, { goal: 14, population: 14 }],
  hpMul: 1, dmgMul: 1, speedMul: 1, coinMul: 1, clearBonus: 120,
  look: {
    sky: { top: 0x3b6fb8, mid: 0x9cc4e8, horizon: 0xffd9a0, bottom: 0x9fb8c8, sunGlow: 0xffc080 },
    sunDir: [0.6, 0.32, -0.55], sunColor: 0xffd29a, sunIntensity: 2.2, sunDisk: [1.8, 1.45, 0.9], sunSize: 15,
    hemiSky: 0xcfe6ff, hemiGround: 0x5a6a3a, hemiIntensity: 0.95,
    fog: 0xb6cbe0, fogNear: 45, fogFar: 240, exposure: 1, envIntensity: 0.85, bloom: 0.75,
    clouds: { color: 0xffffff, emissive: 0x8d929c, sky: true },
    underside: [0x6d5a40, 0x5a5a68, 0x3d3a52],
  },
  terrain: {
    seed: 21,
    rockTint: 0x5e6656,
    height(x, z, { n1, n2, n3 }) {
      let h = fbm(n1, x * 0.021, z * 0.021, 4) * 8 + fbm(n2, x * 0.09, z * 0.09, 3) * 1.1;
      h += Math.max(0, fbm(n3, x * 0.05, z * 0.05, 3)) * 6 * smooth(30, 50, Math.hypot(x, z));
      h = shape(h, x, z, 10 + 7 * fbm(n3, x * 0.03, z * 0.03, 2));
      return lerp(h, -2.9, lakeK(WOODS_LAKES, x, z));
    },
    color(x, z, y, slope, { n2, n3 }, c) {
      const n = 0.5 + 0.8 * fbm(n2, x * 0.05, z * 0.05, 3);
      c.copy(WOODS_C.moss).lerp(WOODS_C.grass, clamp01(n));
      c.lerp(WOODS_C.flowers, smooth(0.2, 0.5, fbm(n3, x * 0.04 + 3, z * 0.04, 2)) * 0.35);
      c.lerp(WOODS_C.floor, smooth(0.65, 1.05, woodsGrove(x, z)) * 0.7);
      c.lerp(WOODS_C.rock, smooth(0.5, 0.95, slope));
      const ld = lakeDist(WOODS_LAKES, x, z);
      c.lerp(WOODS_C.sand, 1 - smooth(-1.5, 1.5, ld));
      if (y < WATER_LEVEL) c.lerp(WOODS_C.mud, 0.75);
    },
    grass(x, z, y) {
      const ld = lakeDist(WOODS_LAKES, x, z);
      let density = y < WATER_LEVEL + 0.15 ? 0 : smooth(-0.5, 1.5, ld);
      density *= 1 - smooth(0.85, 1.2, woodsGrove(x, z)) * 0.6;
      density *= smooth(3, 6, Math.hypot(x - WILD_START.x, z - WILD_PORTAL.y));
      return { density, height: 1.05 + 0.4 * Math.sin(x * 0.11) * Math.cos(z * 0.09) };
    },
  },
};

// ================================================================ 2. Frostfang Peaks
const FROST_LAKES: [number, number, number][] = [[-16, -6, 15]];
const FROST_C = {
  snow: C(0xeef4fb), snowShade: C(0xc6d6ea), rock: C(0x5d6878), ice: C(0x7fb4d6), deepIce: C(0x2a5a86), tundra: C(0x7d8a6a),
};
const frost: WildDef = {
  id: 'frost',
  name: 'Frostfang Peaks',
  tagline: 'Wind-scoured snowfields under a dancing aurora. Frost-born beasts roam here.',
  tier: 2,
  color: '#9fe6ff',
  portal: [0x8fe8ff, 0x3a6aff],
  suggested: 'Goblin Hand',
  liquid: 'ice',
  lakes: FROST_LAKES,
  ambient: 'snow',
  skins: { blob: 'frostling', wisp: 'icewraith', brute: 'yeti' },
  waves: [{ goal: 9, population: 11 }, { goal: 12, population: 13 }, { goal: 15, population: 15 }],
  hpMul: 2.4, dmgMul: 1.3, speedMul: 1.05, coinMul: 2.6, clearBonus: 320,
  look: {
    sky: { top: 0x1d3a6e, mid: 0x6b9cd0, horizon: 0xd8e8f6, bottom: 0xa8c0d8, sunGlow: 0xfff0d8, aurora: true, stars: 0.25 },
    sunDir: [-0.7, 0.18, -0.55], sunColor: 0xfff0dc, sunIntensity: 1.9, sunDisk: [1.7, 1.6, 1.4], sunSize: 11,
    hemiSky: 0xd8ecff, hemiGround: 0x8a9ab8, hemiIntensity: 1.15,
    fog: 0xd2e2f0, fogNear: 30, fogFar: 190, exposure: 0.95, envIntensity: 1.1, bloom: 0.7,
    clouds: { color: 0xf4f8ff, emissive: 0x9aa8bc, sky: true },
    underside: [0x8a96aa, 0x5e6a82, 0x3a4462],
  },
  terrain: {
    seed: 47,
    rockTint: 0x55606e,
    sparkle: 1,
    scorch: 0x6a7480,
    height(x, z, { n1, n2, n3 }) {
      let h = fbm(n1, x * 0.018, z * 0.018, 4) * 9 + fbm(n2, x * 0.07, z * 0.07, 3) * 1.4;
      // Knife-edged ridges
      h += Math.pow(1 - Math.abs(fbm(n3, x * 0.025, z * 0.025, 3) * 2), 3) * 7 * smooth(18, 40, Math.hypot(x, z));
      h = shape(h, x, z, 14 + 9 * fbm(n3, x * 0.04, z * 0.04, 2), 1);
      // The frozen lake is a flat sheet of ice you can walk on
      return lerp(h, WATER_LEVEL + 0.02, lakeK(FROST_LAKES, x, z));
    },
    color(x, z, y, slope, { n2 }, c) {
      c.copy(FROST_C.snow).lerp(FROST_C.snowShade, clamp01(0.5 + fbm(n2, x * 0.06, z * 0.06, 3)));
      // Wind-bared patches of frozen tundra low down
      c.lerp(FROST_C.tundra, smooth(0.25, 0.45, fbm(n2, x * 0.03 + 9, z * 0.03, 2)) * (1 - smooth(1, 5, y)) * 0.75);
      c.lerp(FROST_C.rock, smooth(0.6, 1.05, slope));
      const ld = lakeDist(FROST_LAKES, x, z);
      if (ld < 0) c.copy(FROST_C.ice).lerp(FROST_C.deepIce, smooth(0, -9, ld));
    },
    grass(x, z, y, { n2 }) {
      const bare = smooth(0.28, 0.45, fbm(n2, x * 0.03 + 9, z * 0.03, 2)) * (1 - smooth(1, 5, y));
      return { density: bare * 0.7 * (lakeDist(FROST_LAKES, x, z) > 1 ? 1 : 0), height: 0.5 };
    },
  },
};

// ================================================================ 3. Ember Wastes
const EMBER_LAKES: [number, number, number][] = [[14, -18, 12], [-30, 10, 8]];
/** Rivers of lava winding across the plateau (x, z polylines). */
const LAVA_RIVERS: [number, number][][] = [
  [[14, -18], [4, -6], [-6, 2], [-18, 6], [-30, 10]],
  [[14, -18], [26, -26], [38, -40], [46, -52]],
  [[-30, 10], [-40, 26], [-48, 44]],
];
function riverDist(x: number, z: number) {
  let best = Infinity;
  for (const r of LAVA_RIVERS) {
    for (let i = 0; i < r.length - 1; i++) {
      const [ax, az] = r[i], [bx, bz] = r[i + 1];
      const dx = bx - ax, dz = bz - az;
      const t = clamp01(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz));
      best = Math.min(best, Math.hypot(x - (ax + dx * t), z - (az + dz * t)));
    }
  }
  return best;
}
const EMBER_C = {
  basalt: C(0x2e2826), ash: C(0x5d5550), rust: C(0x6a3422), obsidian: C(0x16121a), sulfur: C(0xb89a3a), crust: C(0x3a1e14),
};
const ember: WildDef = {
  id: 'ember',
  name: 'Ember Wastes',
  tagline: 'Rivers of lava cut through black rock. Step in one and you will burn.',
  tier: 3,
  color: '#ff9a4a',
  portal: [0xff7a2a, 0xff2a0a],
  suggested: 'Wizard Hand',
  liquid: 'lava',
  lakes: EMBER_LAKES,
  ambient: 'ash',
  skins: { blob: 'magmaslime', wisp: 'emberwisp', brute: 'golem' },
  waves: [{ goal: 10, population: 12 }, { goal: 13, population: 14 }, { goal: 16, population: 16 }],
  hpMul: 5.5, dmgMul: 1.7, speedMul: 1.1, coinMul: 6, clearBonus: 800,
  look: {
    sky: { top: 0x1a0806, mid: 0x5a1a0c, horizon: 0xd8582a, bottom: 0x3a120a, sunGlow: 0xff6a2a, smoke: 1 },
    sunDir: [0.3, 0.22, -0.9], sunColor: 0xff9a5a, sunIntensity: 1.5, sunDisk: [2.4, 0.9, 0.35], sunSize: 22,
    hemiSky: 0xff9a70, hemiGround: 0x2a1410, hemiIntensity: 0.7,
    fog: 0x4a2418, fogNear: 30, fogFar: 180, exposure: 0.95, envIntensity: 0.6, bloom: 0.8,
    clouds: { color: 0x3a2a26, emissive: 0x5a1a08, sky: true },
    underside: [0x3a2420, 0x2a1c1c, 0x140c10],
  },
  terrain: {
    seed: 83,
    rockTint: 0x3a3236,
    glowColor: new THREE.Color(1.3, 0.34, 0.05),
    scorch: 0x1a1210,
    height(x, z, { n1, n2, n3 }) {
      let h = fbm(n1, x * 0.02, z * 0.02, 4) * 7 + fbm(n2, x * 0.1, z * 0.1, 3) * 0.8;
      // Stepped mesas
      const step = 2.2;
      h = lerp(h, Math.floor(h / step) * step + smooth(0.6, 1, (h / step) % 1) * step, 0.7);
      h = shape(h, x, z, 12 + 10 * Math.max(0, fbm(n3, x * 0.04, z * 0.04, 3)), 1.2);
      // Lava rivers sit in channels; lava lakes in bowls
      h = lerp(h, WATER_LEVEL - 0.6, 1 - smooth(1.6, 4.5, riverDist(x, z)));
      return lerp(h, WATER_LEVEL - 0.8, lakeK(EMBER_LAKES, x, z));
    },
    color(x, z, y, slope, { n2, n3 }, c) {
      c.copy(EMBER_C.basalt).lerp(EMBER_C.ash, smooth(0.0, 0.5, fbm(n2, x * 0.05, z * 0.05, 3)) * 0.8);
      c.lerp(EMBER_C.obsidian, smooth(0.6, 1.1, slope));
      const near = Math.min(riverDist(x, z) - 2, lakeDist(EMBER_LAKES, x, z));
      c.lerp(EMBER_C.rust, (1 - smooth(0, 6, near)) * 0.8);
      c.lerp(EMBER_C.sulfur, smooth(0.55, 0.7, fbm(n3, x * 0.12, z * 0.12, 2)) * 0.25);
      if (y < WATER_LEVEL) c.copy(EMBER_C.crust);
    },
    glow(x, z, y, { n1 }) {
      const near = Math.min(riverDist(x, z) - 1.8, lakeDist(EMBER_LAKES, x, z) + 0.5);
      const lava = y < WATER_LEVEL + 0.1 ? 1 : 1 - smooth(-0.5, 2.5, near);
      const cracks = ridged(n1, x * 0.06, z * 0.06, 0.08) * 0.75;
      return Math.max(lava, cracks);
    },
  },
};

// ================================================================ 4. The Abyss
const VOID_LAKES: [number, number, number][] = [[0, -10, 11], [-34, -20, 7], [30, 18, 7]];
const VOID_C = { ground: C(0x1c1626), dust: C(0x3a2f4a), rock: C(0x2a2236), bone: C(0x8a8090), vein: C(0x4a2a6a) };
const voidWorld: WildDef = {
  id: 'void',
  name: 'The Abyss',
  tagline: 'A shattered realm beneath a dead sun. Demons wait in the dark.',
  tier: 4,
  color: '#c08bff',
  portal: [0xb04dff, 0x2a0a8a],
  suggested: 'Demon Hand',
  liquid: 'void',
  lakes: VOID_LAKES,
  ambient: 'motes',
  skins: { blob: 'shade', wisp: 'watcher', brute: 'demon' },
  waves: [{ goal: 10, population: 12 }, { goal: 14, population: 15 }, { goal: 18, population: 17 }],
  hpMul: 11, dmgMul: 2.2, speedMul: 1.18, coinMul: 13, clearBonus: 2200,
  look: {
    sky: { top: 0x05030c, mid: 0x140a2a, horizon: 0x3a1a5a, bottom: 0x0a0614, sunGlow: 0x9a5aff, stars: 1, eclipse: true },
    sunDir: [-0.4, 0.35, -0.85], sunColor: 0xb8a0ff, sunIntensity: 1.3, sunDisk: [0.02, 0.0, 0.04], sunSize: 34,
    hemiSky: 0x8a70d0, hemiGround: 0x1a0e2a, hemiIntensity: 0.75,
    fog: 0x1c1030, fogNear: 28, fogFar: 190, exposure: 0.95, envIntensity: 0.7, bloom: 0.8,
    clouds: { color: 0x2a1a40, emissive: 0x2a0a4a, sky: false },
    underside: [0x2a2036, 0x1a1426, 0x0a0812],
  },
  terrain: {
    seed: 131,
    rockTint: 0x2e2a3c,
    glowColor: new THREE.Color(0.6, 0.24, 1.25),
    scorch: 0x0e0a14,
    height(x, z, { n1, n2, n3 }) {
      let h = fbm(n1, x * 0.024, z * 0.024, 4) * 6 + fbm(n2, x * 0.11, z * 0.11, 2) * 0.7;
      // Broken terraces and jagged spires of rock
      h = lerp(h, Math.round(h / 1.6) * 1.6, 0.55);
      h += Math.pow(Math.max(0, fbm(n3, x * 0.06, z * 0.06, 2)), 2) * 18;
      h = shape(h, x, z, 11 + 12 * Math.abs(fbm(n3, x * 0.05, z * 0.05, 3)), 1);
      // Rifts into nothing
      return lerp(h, WATER_LEVEL - 1, lakeK(VOID_LAKES, x, z));
    },
    color(x, z, y, slope, { n2 }, c) {
      c.copy(VOID_C.ground).lerp(VOID_C.dust, smooth(0.0, 0.55, fbm(n2, x * 0.06, z * 0.06, 3)));
      c.lerp(VOID_C.rock, smooth(0.5, 1.0, slope));
      c.lerp(VOID_C.vein, (1 - smooth(-1, 4, lakeDist(VOID_LAKES, x, z))) * 0.6);
    },
    glow(x, z, y, { n1, n3 }) {
      const veins = ridged(n1, x * 0.045, z * 0.045, 0.07);
      const fine = ridged(n3, x * 0.14, z * 0.14, 0.05) * 0.4;
      const rift = 1 - smooth(-0.5, 3, lakeDist(VOID_LAKES, x, z));
      return Math.max(veins, fine, rift * 0.9);
    },
  },
};

export const WILD_DEFS: Record<WildId, WildDef> = { highlands, woods, frost, ember, void: voidWorld };

/** Is this point in a lava lake/river (ember) or a void rift? Used for hurting the player. */
export function hazardAt(def: WildDef | null, x: number, z: number, groundY: number): boolean {
  if (!def || (def.liquid !== 'lava' && def.liquid !== 'void')) return false;
  return groundY < WATER_LEVEL + 0.05;
}

export { riverDist as lavaRiverDistance, lakeDist };
