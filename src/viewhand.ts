import * as THREE from 'three';
import { BONES, ELBOW, POSES, poseLandmarks, restLandmarks, type HandMeshData, type HandTier, type PoseAngles, type V3 } from './handgen';
import type { Gesture } from './gestures';
import { glowTex } from './fxkit';

/**
 * The hand you see in front of you. It copies your real hand (from the camera) joint by joint,
 * or acts out gestures when you play with the mouse. Four hands to buy, each sculpted and
 * textured differently: human, goblin, wizard, demon.
 */

// ---------------------------------------------------------------- building hands (in a worker)
const cache = new Map<HandTier, Promise<HandMeshData>>();
let worker: Worker | null = null;
const waiting: { tier: HandTier; resolve: (d: HandMeshData) => void }[] = [];
function getWorker() {
  if (!worker) {
    worker = new Worker(new URL('./handworker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<HandMeshData>) => {
      const i = waiting.findIndex((w) => w.tier === e.data.tier);
      if (i >= 0) waiting.splice(i, 1)[0].resolve(e.data);
    };
  }
  return worker;
}
/** Sculpt a hand (cached). */
export function loadHand(tier: HandTier): Promise<HandMeshData> {
  let p = cache.get(tier);
  if (!p) {
    p = new Promise<HandMeshData>((resolve) => {
      waiting.push({ tier, resolve });
      getWorker().postMessage(tier);
    });
    cache.set(tier, p);
  }
  return p;
}

// ---------------------------------------------------------------- skin
interface SkinLook {
  skin: number;
  /** Second skin tone for mottling / scales. */
  skin2: number;
  nail: number;
  roughness: number;
  sheen: number;
  sheenColor: number;
  /** Light shining through thin parts (fingers, webbing). */
  sss: [number, number, number];
  /** Strength of pores/wrinkles/veins bumps. */
  bump: number;
  veins: number;
  spots: number;
  scales: number;
  runes: [number, number, number];
  cracks: [number, number, number];
  nailCoat: number;
}

/** Soft cartoon skins: smooth, warm, a gentle rim of light. */
const LOOKS: Record<HandTier, SkinLook> = {
  human: {
    skin: 0xffcfb2, skin2: 0xf6a688, nail: 0xffe8e0, roughness: 0.6, sheen: 0.45, sheenColor: 0xffc8b8,
    sss: [0.5, 0.16, 0.12], bump: 0, veins: 0, spots: 0, scales: 0, runes: [0, 0, 0], cracks: [0, 0, 0], nailCoat: 0.6,
  },
  goblin: {
    skin: 0x8cc152, skin2: 0x5c9634, nail: 0xf2e2b0, roughness: 0.6, sheen: 0.4, sheenColor: 0xd8ff90,
    sss: [0.3, 0.5, 0.08], bump: 0, veins: 0, spots: 0.7, scales: 0, runes: [0, 0, 0], cracks: [0, 0, 0], nailCoat: 0.6,
  },
  wizard: {
    skin: 0xffd6be, skin2: 0xf2ae92, nail: 0xffece4, roughness: 0.6, sheen: 0.45, sheenColor: 0xffd0c0,
    sss: [0.55, 0.22, 0.14], bump: 0, veins: 0, spots: 0, scales: 0, runes: [0.12, 0.55, 1.2], cracks: [0, 0, 0], nailCoat: 0.6,
  },
  demon: {
    skin: 0xc42a2a, skin2: 0x6a0a12, nail: 0x1a1416, roughness: 0.5, sheen: 0.35, sheenColor: 0xff7060,
    sss: [0.6, 0.1, 0.04], bump: 0, veins: 0, spots: 0, scales: 0, runes: [0, 0, 0], cracks: [2.4, 0.7, 0.1], nailCoat: 1,
  },
};

const SKIN_GLSL = /* glsl */ `
  uniform vec3 uSkin2, uNail, uSSS, uRunes, uCracks, uTipColor, uTip;
  uniform float uBump, uVeins, uSpots, uScales, uTime, uTipGlow, uCharge, uNailCoat;
  varying vec3 vRest;
  varying vec3 vRestN;
  varying vec4 vMask;
  varying float vJoint;
  float hHash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float hNoise(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hHash(i), hHash(i + vec3(1,0,0)), u.x), mix(hHash(i + vec3(0,1,0)), hHash(i + vec3(1,1,0)), u.x), u.y),
               mix(mix(hHash(i + vec3(0,0,1)), hHash(i + vec3(1,0,1)), u.x), mix(hHash(i + vec3(0,1,1)), hHash(i + vec3(1,1,1)), u.x), u.y), u.z);
  }
  float hFbm(vec3 p) { return hNoise(p) * 0.55 + hNoise(p * 2.03 + 7.1) * 0.3 + hNoise(p * 4.1 + 3.3) * 0.15; }
  // Distance to the nearest cell edge (scales, cracks)
  vec2 cells(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    float d1 = 8.0, d2 = 8.0;
    for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec3 g = vec3(float(x), float(y), float(z));
      vec3 o = vec3(hHash(i + g), hHash(i + g + 17.0), hHash(i + g + 31.0));
      float d = length(g + o - f);
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
    }
    return vec2(d2 - d1, d1);
  }
  // Skin relief in millimetres: pores, fine lines, knuckle wrinkles, palm creases, veins, scales
  float skinHeight(vec3 mm, out float lines) {
    float dorsal = smoothstep(-0.1, 0.5, vRestN.z);
    float h = 0.0;
    h -= smoothstep(0.7, 0.95, hNoise(mm * 2.1)) * 0.07 * (0.6 + 0.4 * dorsal);   // pores
    h += (hNoise(mm * vec3(0.9, 2.6, 0.9)) - 0.5) * 0.08;                      // fine skin grain
    // Wrinkles across the knuckles (back) and deep creases (palm side)
    float band = vJoint * 1000.0;
    float wav = band * mix(2.1, 1.1, 1.0 - dorsal) + (hNoise(mm * 0.5) - 0.5) * 2.5;
    float wr = pow(abs(sin(wav)), mix(10.0, 26.0, 1.0 - dorsal));
    lines = wr * vMask.y * (dorsal > 0.5 ? 0.9 : smoothstep(3.5, 0.0, abs(band)));
    h -= lines * mix(0.55, 0.9, 1.0 - dorsal);
    // Palm lines
    if (vRestN.z < -0.35 && mm.y > 10.0 && mm.y < 90.0) {
      vec2 q = mm.xy;
      float life = abs(length(q - vec2(10.0, 22.0)) - 32.0);
      float heart = abs(length(q - vec2(-8.0, 30.0)) - 48.0);
      float head = abs(length(q - vec2(30.0, 10.0)) - 50.0);
      float pl = smoothstep(0.8, 0.0, life) * step(q.x, -2.0) + smoothstep(0.7, 0.0, heart) * step(68.0, q.y) + smoothstep(0.7, 0.0, head) * step(q.y, 70.0) * step(45.0, q.y);
      h -= pl * 0.8;
      lines = max(lines, pl);
    }
    // Veins on the back of the hand
    float v = 1.0 - abs(hNoise(vec3(mm.x * 0.11, mm.y * 0.028, 1.0)) * 2.0 - 1.0);
    float vein = smoothstep(0.86, 0.98, v) * dorsal * smoothstep(-5.0, 10.0, mm.y) * smoothstep(80.0, 50.0, mm.y) * uVeins;
    h += vein * 0.7;
    // Scales
    if (uScales > 0.0) {
      vec2 c = cells(mm * 0.24);
      h -= smoothstep(0.1, 0.0, c.x) * 0.7 * uScales;
      h += (0.55 - c.y) * 0.35 * uScales;
    }
    return h;
  }
`;

function skinMaterial(tier: HandTier, skinned: boolean) {
  const L = LOOKS[tier];
  const mat = new THREE.MeshPhysicalMaterial({
    color: L.skin, roughness: L.roughness, metalness: 0, sheen: L.sheen, sheenRoughness: 0.55, sheenColor: new THREE.Color(L.sheenColor),
    clearcoat: 0.01, clearcoatRoughness: 0.2, envMapIntensity: 0.9,
  });
  const uniforms = {
    uSkin2: { value: new THREE.Color(L.skin2) },
    uNail: { value: new THREE.Color(L.nail) },
    uSSS: { value: new THREE.Vector3(...L.sss) },
    uRunes: { value: new THREE.Vector3(...L.runes) },
    uCracks: { value: new THREE.Vector3(...L.cracks) },
    uTipColor: { value: new THREE.Color(0, 0, 0) },
    uTip: { value: new THREE.Vector3() },
    uBump: { value: L.bump },
    uVeins: { value: L.veins },
    uSpots: { value: L.spots },
    uScales: { value: L.scales },
    uTime: { value: 0 },
    uTipGlow: { value: 0 },
    uCharge: { value: 0 },
    uNailCoat: { value: L.nailCoat },
  };
  mat.userData.uniforms = uniforms;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aMask;
        attribute float aJoint;
        varying vec3 vRest;
        varying vec3 vRestN;
        varying vec4 vMask;
        varying float vJoint;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vRest = position;
        vRestN = normal;
        vMask = ${skinned ? 'aMask' : 'vec4(0.0)'};
        vJoint = ${skinned ? 'aJoint' : '1.0'};`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${SKIN_GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 mm = vRest * 1000.0;
        float lines = 0.0;
        float skinH = skinHeight(mm, lines);
        float dorsalC = smoothstep(-0.1, 0.5, vRestN.z);
        // Tone: mottling, warmer knuckles and fingertips, paler palm, darker creases
        float mott = hFbm(mm * 0.07);
        diffuseColor.rgb = mix(diffuseColor.rgb, uSkin2, smoothstep(0.35, 0.8, mott) * 0.35);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.08, 0.86, 0.84), (vMask.y * 0.5 + vMask.z * 0.25) * min(uBump, 1.0));
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.08, 1.04, 1.02), (1.0 - dorsalC) * 0.35);
        diffuseColor.rgb *= 1.0 - lines * 0.28 * min(uBump, 1.0);
        // Cartoon warmth: rosier fingertips and knuckles, a lighter palm
        float tipWarm = smoothstep(0.08, 0.16, vRest.y);
        diffuseColor.rgb = mix(diffuseColor.rgb, uSkin2, tipWarm * 0.25);
        // Spots: goblin warts and blotches, a wizard's age spots
        float sp = smoothstep(0.58, 0.64, hFbm(mm * 0.07 + 4.0)) * uSpots * dorsalC;
        diffuseColor.rgb = mix(diffuseColor.rgb, uSkin2 * 0.75, sp * 0.7);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.25, 1.2, 0.75), vMask.w * 0.6);
        // Scales: darker edges, lighter crowns
        if (uScales > 0.0) {
          vec2 sc = cells(mm * 0.24);
          diffuseColor.rgb = mix(diffuseColor.rgb, uSkin2, smoothstep(0.14, 0.0, sc.x) * 0.9);
          diffuseColor.rgb *= 0.8 + (0.55 - sc.y) * 0.55;
        }
        // Nails and claws
        float nailK = vMask.x;
        vec3 nailCol = uNail * (0.92 + hNoise(mm * vec3(3.0, 0.6, 3.0)) * 0.16);
        diffuseColor.rgb = mix(diffuseColor.rgb, nailCol, nailK);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          float hgt = skinH * uBump * (1.0 - vMask.x * 0.85) * 0.00035;
          vec3 pos = -vViewPosition;
          vec3 sx = dFdx(pos), sy = dFdy(pos);
          vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
          float det = dot(sx, r1) * faceDirection;
          vec3 grad = sign(det) * (dFdx(hgt) * r1 + dFdy(hgt) * r2);
          normal = normalize(abs(det) * normal - grad);
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.22, vMask.x);
        roughnessFactor = mix(roughnessFactor, roughnessFactor + 0.15, lines);`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        #ifdef USE_CLEARCOAT
          material.clearcoat = vMask.x * uNailCoat;
        #endif`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        // Light glowing through thin flesh, and a soft rim of light like a toy
        totalEmissiveRadiance += uSSS * vMask.z * 0.12 * (1.0 - vMask.x);
        float rimK = pow(1.0 - abs(dot(normalize(vViewPosition), normal)), 2.5);
        totalEmissiveRadiance += diffuseColor.rgb * rimK * 0.18;
        // Wizard: glowing tattoos on the back of the hand and along the fingers
        if (uRunes.x + uRunes.y + uRunes.z > 0.0) {
          vec2 q = mm.xy - vec2(2.0, 48.0);
          float ring = smoothstep(0.32, 0.0, abs(length(q) - 13.0)) + smoothstep(0.25, 0.0, abs(length(q) - 17.5)) * 0.7;
          float ang = atan(q.y, q.x);
          float ticks = step(0.86, fract(ang * 3.18)) * smoothstep(0.4, 0.0, abs(length(q) - 15.2));
          float star = smoothstep(0.3, 0.0, abs(abs(q.x) * 0.6 + abs(q.y) * 0.8 - 6.0)) * step(length(q), 10.0);
          float lane = smoothstep(0.45, 0.0, abs(fract(mm.x / 19.0 + 0.62) - 0.5) * 19.0 - 0.0) * step(95.0, mm.y) * step(mm.y, 150.0) * step(0.5, fract(mm.y / 6.0));
          float rune = (ring + ticks + star + lane * 0.8) * dorsalC * (1.0 - vMask.x);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.55, 0.6, 0.8), min(rune, 1.0) * 0.6);
          totalEmissiveRadiance += uRunes * rune * (0.7 + 0.3 * sin(uTime * 2.0 + mm.y * 0.1));
        }
        // Demon: magma glowing through cracks between the scales
        if (uCracks.x > 0.0) {
          vec2 sc = cells(mm * 0.12);
          float hot = smoothstep(0.5, 0.7, hFbm(mm * 0.04 + vec3(0.0, uTime * 0.12, 0.0)));
          float crack = smoothstep(0.05, 0.0, sc.x) * hot * (1.0 - vMask.x) * dorsalC;
          totalEmissiveRadiance += uCracks * crack * (0.75 + 0.25 * sin(uTime * 3.0 + mm.x * 0.2));
        }
        // Element glow gathering at the casting fingertip, and in the palm while charging
        float tipD = length(vRest - uTip) * 1000.0;
        totalEmissiveRadiance += uTipColor * uTipGlow * exp(-tipD * tipD / 120.0);
        float palmD = length(mm - vec3(0.0, 50.0, -10.0));
        totalEmissiveRadiance += uTipColor * uCharge * exp(-palmD * palmD / 900.0) * 0.8;`);
  };
  mat.customProgramCacheKey = () => `handskin-${skinned ? 1 : 0}`;
  return mat;
}

// ---------------------------------------------------------------- sleeves, cuffs, rings
function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeat = 1) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, 1);
  t.anisotropy = 8;
  return t;
}
const grain = (g: CanvasRenderingContext2D, w: number, h: number, n: number, a: number, light = false) => {
  for (let i = 0; i < n; i++) {
    g.fillStyle = light ? `rgba(255,255,255,${Math.random() * a})` : `rgba(0,0,0,${Math.random() * a})`;
    g.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 2, 1 + Math.random() * 2);
  }
};

/** An open tube around the forearm: radius rx/rz, from y0 to y1, ragged edge optional. */
function sleeveGeo(rx: number, rz: number, y0: number, y1: number, flare: number, ragged = 0) {
  const g = new THREE.CylinderGeometry(1, 1, 1, 40, 8, true);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const t = p.getY(i) + 0.5; // 0 bottom (elbow) .. 1 top (wrist)
    const a = Math.atan2(p.getZ(i), p.getX(i));
    let y = y0 + (y1 - y0) * t;
    if (t > 0.99 && ragged) y += (Math.sin(a * 7) * 0.5 + Math.sin(a * 13 + 1) * 0.5) * ragged;
    const k = 1 + flare * (1 - t) + Math.sin(a * 9 + t * 12) * 0.015;
    p.setXYZ(i, Math.cos(a) * rx * k, y, Math.sin(a) * rz * k);
  }
  g.computeVertexNormals();
  return g;
}

function accessories(tier: HandTier, L: V3[]): { bone: number; obj: THREE.Object3D }[] {
  const out: { bone: number; obj: THREE.Object3D }[] = [];
  const at = (bone: number, obj: THREE.Object3D) => out.push({ bone, obj });
  if (tier === 'human') {
    // Bare cartoon arm, nothing else
  } else if (tier === 'goblin') {
    // Filthy burlap wrapped round and round
    const burlap = canvasTex(256, 256, (g) => {
      g.fillStyle = '#7a6440';
      g.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 256; i += 4) {
        g.fillStyle = `rgba(40,25,10,${0.25 + Math.random() * 0.2})`;
        g.fillRect(i, 0, 1.5, 256);
        g.fillRect(0, i, 256, 1.5);
      }
      for (let k = 0; k < 9; k++) {
        g.fillStyle = 'rgba(30,20,8,0.35)';
        g.fillRect(0, k * 30 + Math.random() * 8, 256, 3);
      }
      grain(g, 256, 256, 3000, 0.25);
    }, 2);
    at(0, new THREE.Mesh(sleeveGeo(0.033, 0.025, -0.13, -0.035, 0.12, 0.006), new THREE.MeshStandardMaterial({ map: burlap, roughness: 1, side: THREE.DoubleSide })));
    const cord = new THREE.Mesh(new THREE.TorusGeometry(0.034, 0.0026, 8, 40), new THREE.MeshStandardMaterial({ color: 0x3a2a18, roughness: 0.9 }));
    cord.rotation.x = Math.PI / 2;
    cord.scale.set(1, 0.8, 1);
    cord.position.y = -0.05;
    at(0, cord);
    // A bone bead on the cord
    const bead = new THREE.Mesh(new THREE.SphereGeometry(0.0045, 10, 8), new THREE.MeshStandardMaterial({ color: 0xe8dcc0, roughness: 0.5 }));
    bead.position.set(0.0, -0.05, 0.028);
    bead.scale.set(1, 1.6, 1);
    at(0, bead);
  } else if (tier === 'wizard') {
    // A deep velvet sleeve with a gold-embroidered cuff, and rings on two fingers
    const velvet = canvasTex(512, 256, (g) => {
      const grd = g.createLinearGradient(0, 0, 0, 256);
      grd.addColorStop(0, '#1a1e5a');
      grd.addColorStop(1, '#2a2f80');
      g.fillStyle = grd;
      g.fillRect(0, 0, 512, 256);
      grain(g, 512, 256, 6000, 0.12, true);
      g.fillStyle = '#e8c060';
      g.fillRect(0, 222, 512, 26);
      g.fillStyle = '#1a1e5a';
      for (let x = 6; x < 512; x += 24) {
        g.beginPath();
        g.arc(x, 235, 6, 0, Math.PI * 2);
        g.fill();
      }
      g.fillStyle = '#ffe28a';
      for (let i = 0; i < 26; i++) {
        const x = Math.random() * 512, y = 20 + Math.random() * 180, r = 2 + Math.random() * 3;
        g.beginPath();
        for (let k = 0; k < 10; k++) {
          const a = (k / 10) * Math.PI * 2, rr = k % 2 ? r * 0.4 : r;
          g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
        }
        g.fill();
      }
    });
    at(0, new THREE.Mesh(sleeveGeo(0.04, 0.031, -0.42, -0.02, 0.9), new THREE.MeshPhysicalMaterial({ map: velvet, roughness: 0.8, sheen: 1, sheenRoughness: 0.4, sheenColor: new THREE.Color(0x8a90ff), side: THREE.DoubleSide })));
    const gold = new THREE.MeshStandardMaterial({ color: 0xffcf6a, metalness: 1, roughness: 0.18 });
    const silver = new THREE.MeshStandardMaterial({ color: 0xdfe6ee, metalness: 1, roughness: 0.15 });
    const gemA = new THREE.MeshPhysicalMaterial({ color: 0x3a8aff, emissive: 0x0a2a8a, emissiveIntensity: 1.5, roughness: 0.05, metalness: 0, clearcoat: 1 });
    const gemB = new THREE.MeshPhysicalMaterial({ color: 0xff3a6a, emissive: 0x8a0a2a, emissiveIntensity: 1.5, roughness: 0.05, clearcoat: 1 });
    for (const [bone, from, to, metal, gem] of [[5, 5, 6, gold, gemA], [11, 13, 14, silver, gemB]] as [number, number, number, THREE.Material, THREE.Material][]) {
      const ring = new THREE.Group();
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.0123, 0.0024, 10, 36), metal);
      band.rotation.x = Math.PI / 2;
      ring.add(band);
      const setting = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.0048, 0.003, 12), metal);
      setting.rotation.x = Math.PI / 2;
      setting.position.z = 0.0132;
      const stone = new THREE.Mesh(new THREE.OctahedronGeometry(0.0042, 1), gem);
      stone.position.z = 0.0162;
      stone.scale.set(1, 1, 0.7);
      ring.add(setting, stone);
      // Halfway along the first finger bone
      const p = L[from].map((v, i) => v * 0.55 + L[to][i] * 0.45) as V3;
      ring.position.set(p[0], p[1], p[2]);
      ring.userData.restPos = p;
      at(bone, ring);
    }
  } else {
    // Blackened iron gauntlet cuff with spikes and glowing slits
    const iron = new THREE.MeshStandardMaterial({ color: 0x3a3438, metalness: 0.95, roughness: 0.32, envMapIntensity: 1.6 });
    at(0, new THREE.Mesh(sleeveGeo(0.036, 0.027, -0.11, -0.025, 0.12), iron));
    for (let i = 0; i < 5; i++) {
      const a = -0.6 + (i / 4) * 1.2;
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.0045, 0.022, 8), iron);
      spike.position.set(Math.sin(a) * 0.034, -0.07, Math.cos(a) * 0.027);
      spike.lookAt(spike.position.clone().multiplyScalar(3).setY(-0.07));
      spike.rotateX(Math.PI / 2);
      at(0, spike);
    }
    const slitMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.0, 0.45, 0.03), toneMapped: false });
    for (let i = 0; i < 3; i++) {
      const slit = new THREE.Mesh(new THREE.BoxGeometry(0.003, 0.02, 0.002), slitMat);
      slit.position.set(-0.012 + i * 0.012, -0.05, 0.0272);
      at(0, slit);
    }
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.035, 0.0035, 8, 40), new THREE.MeshStandardMaterial({ color: 0x8a6a3a, metalness: 1, roughness: 0.3 }));
    ring.rotation.x = Math.PI / 2;
    ring.scale.set(1, 0.78, 1);
    ring.position.y = -0.027;
    at(0, ring);
  }
  return out;
}

/** The arm below the sleeve's top edge (hidden mostly; it's what you'd see if the sleeve rides up). */
function forearmGeo() {
  // Continues the sculpted forearm (which ends 15 cm below the wrist) down past the screen edge
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    pts.push(new THREE.Vector2(0.0206 + (1 - t) * 0.004, -0.45 + t * 0.31));
  }
  const g = new THREE.LatheGeometry(pts, 40);
  g.scale(1.68, 1, 1);
  return g;
}

// ---------------------------------------------------------------- one hand, rigged
export class HandModel {
  readonly mesh: THREE.SkinnedMesh;
  readonly root = new THREE.Group();
  readonly bones: THREE.Bone[];
  readonly rest: V3[];
  readonly material: THREE.MeshPhysicalMaterial;
  private readonly restPivot: V3[];

  constructor(readonly tier: HandTier, data: HandMeshData) {
    this.rest = data.landmarks;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(data.position, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(data.normal, 3));
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(data.skinIndex, 4));
    geo.setAttribute('skinWeight', new THREE.BufferAttribute(data.skinWeight, 4));
    geo.setAttribute('aMask', new THREE.BufferAttribute(data.mask, 4));
    geo.setAttribute('aJoint', new THREE.BufferAttribute(data.joint, 1));
    geo.setIndex(new THREE.BufferAttribute(data.index, 1));
    geo.computeBoundingSphere();
    this.material = skinMaterial(tier, true);
    this.mesh = new THREE.SkinnedMesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.restPivot = BONES.map((b) => data.landmarks[b.from]);
    this.bones = BONES.map((b, i) => {
      const bone = new THREE.Bone();
      bone.name = b.name;
      const p = this.restPivot[i];
      bone.position.set(p[0], p[1], p[2]);
      return bone;
    });
    for (const b of this.bones) this.root.add(b);
    this.root.updateMatrixWorld(true);
    this.mesh.bind(new THREE.Skeleton(this.bones));
    this.root.add(this.mesh);
    // Forearm and sleeve ride on the forearm bone, rings on their finger bones
    const arm = new THREE.Mesh(forearmGeo(), skinMaterial(tier, false));
    this.bones[0].add(arm);
    for (const { bone, obj } of accessories(tier, data.landmarks)) {
      const piv = this.restPivot[bone];
      if (obj.userData.restPos) {
        const r = obj.userData.restPos as V3;
        obj.position.set(r[0] - piv[0], r[1] - piv[1], r[2] - piv[2]);
      } else obj.position.set(obj.position.x - piv[0], obj.position.y - piv[1], obj.position.z - piv[2]);
      this.bones[bone].add(obj);
    }
    this.root.traverse((o) => (o.frustumCulled = false));
  }

  private readonly qPalm = new THREE.Quaternion();
  private readonly tq = new THREE.Quaternion();
  private readonly tv = new THREE.Vector3();
  private readonly tv2 = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();

  /** Pose the skeleton from 21 landmarks (same frame as the rest pose; only directions are used). */
  applyLandmarks(P: V3[]) {
    const L = this.rest;
    const v = (a: V3) => new THREE.Vector3(a[0], a[1], a[2]);
    const basis = (A: V3[]) => {
      const y = v(A[9]).sub(v(A[0])).normalize();
      const x = v(A[17]).sub(v(A[5]));
      x.addScaledVector(y, -x.dot(y)).normalize();
      const z = new THREE.Vector3().crossVectors(x, y);
      return new THREE.Matrix4().makeBasis(x, y, z);
    };
    const Br = basis(L), Bp = basis(P);
    this.m.copy(Bp).multiply(Br.clone().transpose());
    this.qPalm.setFromRotationMatrix(this.m);
    const wrist = v(P[0]);
    // Palm and forearm: rigid with the palm
    this.bones[0].position.copy(wrist);
    this.bones[0].quaternion.copy(this.qPalm);
    this.bones[1].position.copy(wrist);
    this.bones[1].quaternion.copy(this.qPalm);
    // Fingers: start where the palm puts their base, then bend segment by segment
    const chains = [[2, 3, 4], [5, 6, 7], [8, 9, 10], [11, 12, 13], [14, 15, 16]];
    for (const ch of chains) {
      let pos = this.tv.copy(v(L[BONES[ch[0]].from])).sub(v(L[0])).applyQuaternion(this.qPalm).add(wrist).clone();
      for (const bi of ch) {
        const b = BONES[bi];
        const restDir = v(L[b.to]).sub(v(L[b.from]));
        const restLen = restDir.length();
        restDir.normalize().applyQuaternion(this.qPalm);
        const want = v(P[b.to]).sub(v(P[b.from]));
        if (want.lengthSq() < 1e-10) want.copy(restDir);
        want.normalize();
        this.tq.setFromUnitVectors(restDir, want);
        const bone = this.bones[bi];
        bone.quaternion.copy(this.tq).multiply(this.qPalm);
        bone.position.copy(pos);
        pos = this.tv2.copy(want).multiplyScalar(restLen).add(pos).clone();
      }
    }
  }

  /** Tip of a finger chain (last bone), in the hand's own space. */
  private chainTip(last: number, out: THREE.Vector3) {
    const b = BONES[last], L = this.rest;
    out.set(L[b.to][0] - L[b.from][0], L[b.to][1] - L[b.from][1], L[b.to][2] - L[b.from][2]);
    return out.applyQuaternion(this.bones[last].quaternion).add(this.bones[last].position);
  }

  /** Bend a finger chain so its tip reaches `target` (a few rounds of cyclic coordinate descent). */
  private reach(chain: number[], target: THREE.Vector3) {
    const tip = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), r = new THREE.Quaternion();
    for (let it = 0; it < 4; it++) {
      for (let j = chain.length - 1; j >= 0; j--) {
        const pivot = this.bones[chain[j]].position;
        this.chainTip(chain[chain.length - 1], tip);
        a.copy(tip).sub(pivot);
        b.copy(target).sub(pivot);
        if (a.lengthSq() < 1e-10 || b.lengthSq() < 1e-10) continue;
        r.setFromUnitVectors(a.normalize(), b.normalize());
        for (let k = j; k < chain.length; k++) {
          const bone = this.bones[chain[k]];
          bone.quaternion.premultiply(r);
          if (k > j) bone.position.sub(pivot).applyQuaternion(r).add(pivot);
        }
      }
    }
  }

  /** Close the gap between thumb and index tips (k = 0 none … 1 touching), since your hand and the model differ in size. */
  closePinch(k: number) {
    if (k <= 0.01) return;
    const t = this.chainTip(4, new THREE.Vector3()), i = this.chainTip(7, new THREE.Vector3());
    const gap = t.distanceTo(i);
    const touch = 0.019; // the two round fingertips just touching
    if (gap <= touch) return;
    const mid = t.clone().add(i).multiplyScalar(0.5);
    const close = (from: THREE.Vector3) => from.clone().lerp(mid.clone().addScaledVector(from.clone().sub(mid).normalize(), touch / 2), k);
    this.reach([2, 3, 4], close(t));
    this.reach([5, 6, 7], close(i));
  }

  /** Point the forearm at an elbow somewhere below the screen (in the hand's own space), so the arm comes from your body. */
  aimForearm(elbow: THREE.Vector3, amount = 1) {
    const b = this.bones[0];
    const cur = new THREE.Vector3(0, -1, 0).applyQuaternion(b.quaternion);
    const want = elbow.clone().sub(b.position).normalize();
    const r = new THREE.Quaternion().setFromUnitVectors(cur, want);
    b.quaternion.premultiply(new THREE.Quaternion().slerp(r, amount));
  }

  /** Where the index fingertip is, in world space (spells fly from here). */
  indexTip(out: THREE.Vector3) {
    const b = this.bones[7];
    const L = this.rest;
    out.set(L[8][0] - L[7][0], L[8][1] - L[7][1], L[8][2] - L[7][2]);
    return out.applyMatrix4(b.matrixWorld);
  }
  palmCenter(out: THREE.Vector3) {
    out.set(0, 0.05, -0.012);
    return out.applyMatrix4(this.bones[1].matrixWorld);
  }

  setTime(t: number) {
    this.material.userData.uniforms.uTime.value = t;
  }
}

// ---------------------------------------------------------------- the hand in front of you
const lerp3 = (a: V3, b: V3, k: number) => {
  a[0] += (b[0] - a[0]) * k;
  a[1] += (b[1] - a[1]) * k;
  a[2] += (b[2] - a[2]) * k;
};

/**
 * The tracker tends to report straight fingers as slightly bent at the tip. If a finger is nearly
 * straight, make it fully straight (keeping each bone's length); clearly bent fingers are left alone.
 */
export const STRAIGHTEN = { from: 0.82, to: 0.97 };
function straighten(J: V3[]) {
  for (const base of [5, 9, 13, 17]) {
    const ids = [base, base + 1, base + 2, base + 3];
    const seg = (a: number, b: number) => [J[b][0] - J[a][0], J[b][1] - J[a][1], J[b][2] - J[a][2]];
    const d0 = seg(ids[0], ids[1]);
    const l0 = Math.hypot(d0[0], d0[1], d0[2]) || 1e-6;
    const u0 = d0.map((v) => v / l0);
    // How straight: the first bone against the line from the knuckle to the tip
    const all = seg(ids[0], ids[3]);
    const la = Math.hypot(all[0], all[1], all[2]) || 1e-6;
    const cos = (u0[0] * all[0] + u0[1] * all[1] + u0[2] * all[2]) / la;
    const k = Math.min(1, Math.max(0, (cos - STRAIGHTEN.from) / (STRAIGHTEN.to - STRAIGHTEN.from)));
    if (k <= 0) continue;
    let at = J[ids[1]];
    for (let i = 1; i < 3; i++) {
      const d = seg(ids[i], ids[i + 1]);
      const l = Math.hypot(d[0], d[1], d[2]) || 1e-6;
      const dir = d.map((v, c) => (v / l) * (1 - k) + u0[c] * k);
      const dl = Math.hypot(dir[0], dir[1], dir[2]) || 1e-6;
      const next: V3 = [at[0] + (dir[0] / dl) * l, at[1] + (dir[1] / dl) * l, at[2] + (dir[2] / dl) * l];
      J[ids[i + 1]] = next;
      at = next;
    }
  }
}

/** View-model placement: where the hand floats in front of the camera. */
export const VIEW_HAND = {
  offset: new THREE.Vector3(0.15, -0.19, -0.36),
  follow: new THREE.Vector2(0.13, 0.09),
  scale: 1,
  /** How far past your index fingertip (m) the aiming ring sits, along the finger (small = right at the tip). */
  pointReach: 0.045,
  /** Camera mode: how far in front of your eyes the hand floats (m). */
  trackDepth: 0.42,
  /** Camera mode: the palm sits this far (share of the screen) below the reticle. */
  trackDrop: 0.17,
};

export class ViewHand {
  readonly scene = new THREE.Scene();
  private readonly holder = new THREE.Group();
  private readonly mirror = new THREE.Group();
  private model: HandModel | null = null;
  private tier: HandTier = 'human';
  private readonly cur: V3[];
  private readonly key = new THREE.DirectionalLight(0xffffff, 2);
  private readonly fillLight = new THREE.HemisphereLight(0xffffff, 0x444444, 0.8);
  private readonly glowLight = new THREE.PointLight(0xffffff, 0, 0.6, 2);
  /** Glowing light at the fingertip / the ball of energy in your palm while charging. */
  private readonly orbMat = new THREE.SpriteMaterial({ map: glowTex, color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, toneMapped: false });
  private readonly orb = new THREE.Sprite(this.orbMat);
  private readonly coreMat = new THREE.SpriteMaterial({ map: glowTex, color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, toneMapped: false });
  private readonly core = new THREE.Sprite(this.coreMat);
  private poseName = 'relaxed';
  private poseBlend: PoseAngles = POSES.relaxed.map((r) => [...r]);
  private recoil = 0;
  /** The camera's view matrix when the hand was last placed (the hand is glued to that view). */
  private readonly viewOf = new THREE.Matrix4();
  private lean = 0;
  private readonly anchor = new THREE.Vector3();
  private anchored = false;
  private pinchK = 0;
  private depth = 1;
  /** The booger, stuck to your fingertip. */
  private readonly booger = new THREE.Mesh(
    (() => {
      const g = new THREE.SphereGeometry(0.0085, 20, 14);
      const p = g.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const k = 1 + Math.sin(x * 900) * 0.12 + Math.cos(y * 700 + z * 500) * 0.12;
        p.setXYZ(i, x * k * 1.2, y * k * 0.8, z * k);
      }
      g.computeVertexNormals();
      return g;
    })(),
    new THREE.MeshPhysicalMaterial({ color: 0x9cc23a, emissive: 0x1a2a04, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.05, sheen: 0.5, sheenColor: new THREE.Color(0xd8ff80) }),
  );
  private t = 0;
  visible = true;
  ready = false;

  constructor() {
    this.scene.add(this.holder, this.key, this.key.target, this.fillLight, this.glowLight, this.orb, this.core, this.booger);
    this.booger.visible = false;
    this.orb.renderOrder = this.core.renderOrder = 10;
    this.holder.add(this.mirror);
    this.cur = restLandmarks('human').map((p) => [...p] as V3);
  }

  async setTier(tier: HandTier) {
    this.tier = tier;
    const data = await loadHand(tier);
    if (this.tier !== tier) return;
    if (this.model) {
      this.mirror.remove(this.model.root);
      this.model.root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          m.geometry.dispose();
          (m.material as THREE.Material).dispose();
        }
      });
    }
    this.model = new HandModel(tier, data);
    this.mirror.add(this.model.root);
    this.ready = true;
  }

  /** Match the world's lighting. */
  setLighting(sunDir: THREE.Vector3, sunColor: THREE.Color, sunIntensity: number, sky: THREE.Color, ground: THREE.Color, hemi: number, env: THREE.Texture | null, envIntensity: number) {
    // Mostly neutral light, only a hint of the world's colour, so the skin keeps its own tone
    this.key.position.copy(sunDir).multiplyScalar(10);
    this.key.color.set(0xffffff).lerp(sunColor, 0.25);
    this.key.intensity = THREE.MathUtils.clamp(sunIntensity, 1.4, 2.2) * 0.85;
    this.fillLight.color.set(0xffffff).lerp(sky, 0.2);
    this.fillLight.groundColor.set(0x9a9090).lerp(ground, 0.15);
    this.fillLight.intensity = THREE.MathUtils.clamp(hemi, 0.8, 1.2) * 1.0;
    this.scene.environment = env;
    this.scene.environmentIntensity = Math.min(envIntensity, 0.7);
  }

  /** Recoil when a spell leaves the hand. */
  kick(amount = 1) {
    this.recoil = Math.max(this.recoil, amount);
  }

  /**
   * Each frame. `joints` = tracked joints (null when playing with the mouse); `aim` = where on
   * screen you're aiming (0..1); `glow` = element colour; `tipGlow` 0..1; `charge` 0..1.
   */
  /**
   * `depth` = how far your hand is from you compared with your calibrated spot (1 = same,
   * >1 = pushed toward the camera, so the hand on screen moves away). `booger` = something is on
   * your fingertip.
   */
  update(dt: number, camera: THREE.PerspectiveCamera, gesture: Gesture, joints: V3[] | null, isLeft: boolean, aim: THREE.Vector2, glow: THREE.Color, tipGlow: number, charge: number, bob: number, depth = 1, booger = false) {
    this.t += dt;
    const model = this.model;
    this.holder.visible = this.visible && !!model;
    if (!model) return;
    model.setTime(this.t);
    // Tracked joints are already filtered (see hands.ts), so follow them closely
    const k = 1 - Math.exp(-dt * (joints ? 35 : 20));
    let target: V3[];
    if (joints) {
      // Your real hand: mirror a left hand onto the right-hand model (and flip the model back)
      target = joints.map((j) => [isLeft ? -j[0] : j[0], j[1], j[2]] as V3);
      straighten(target);
      this.mirror.scale.x = isLeft ? -1 : 1;
    } else {
      // Mouse: act out the gesture
      this.mirror.scale.x = 1;
      const want = POSES[gesture === 'none' || gesture === 'open' ? 'ready' : gesture] ?? POSES.ready;
      if (this.poseName !== gesture) this.poseName = gesture;
      const pk = 1 - Math.exp(-dt * 14);
      for (let f = 0; f < 5; f++) for (let j = 0; j < 3; j++) this.poseBlend[f][j] += (want[f][j] - this.poseBlend[f][j]) * pk;
      const pose = poseLandmarks(this.tier, this.poseBlend, gesture === 'open' ? 1.3 : 1);
      // Present the hand: reaching forward, back of the hand toward you
      // Lean the hand forward toward the target when pointing or striking
      const lean = gesture === 'point' ? -0.55 : gesture === 'peace' || gesture === 'three' ? -0.3 : gesture === 'fist' ? -0.15 : 0;
      this.lean += (lean - this.lean) * (1 - Math.exp(-dt * 10));
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.78 + this.lean + Math.sin(this.t * 1.3) * 0.025, -0.32, 0.42 + Math.sin(this.t * 0.9) * 0.02, 'YXZ'));
      const v = new THREE.Vector3();
      target = pose.map((p) => {
        v.set(p[0], p[1], p[2]).applyQuaternion(q);
        return [v.x, v.y, v.z] as V3;
      });
    }
    for (let i = 0; i < 21; i++) lerp3(this.cur[i], target[i], k);
    model.applyLandmarks(this.cur);
    // Pinch: if your thumb and index are (nearly) touching, make the model's touch too
    const c = this.cur;
    const span = Math.hypot(c[9][0] - c[0][0], c[9][1] - c[0][1], c[9][2] - c[0][2]) || 1;
    const pinchGap = Math.hypot(c[4][0] - c[8][0], c[4][1] - c[8][1], c[4][2] - c[8][2]) / span;
    // Only when you're really pinching (fingertips nearly touching): otherwise a straight finger would get bent
    const wantPinch = gesture === 'pinch' ? 1 : gesture === 'fist' || gesture === 'point' ? 0 : THREE.MathUtils.smoothstep(0.3, 0.18, pinchGap);
    this.pinchK += (wantPinch - this.pinchK) * (1 - Math.exp(-dt * 18));
    model.closePinch(this.pinchK);

    this.recoil = Math.max(0, this.recoil - dt * 6);
    this.holder.quaternion.setFromRotationMatrix(camera.matrixWorld);
    this.viewOf.copy(camera.matrixWorldInverse);
    this.holder.scale.setScalar(VIEW_HAND.scale);
    if (joints) {
      // Your real hand: put the on-screen palm where your palm is, a little below the aiming
      // reticle so the fingers reach up to it. Move your hand and the hand on screen moves with it.
      const sx = THREE.MathUtils.clamp(aim.x, 0.06, 0.94);
      const sy = THREE.MathUtils.clamp(aim.y + VIEW_HAND.trackDrop, 0.12, 0.98);
      this.depth += (THREE.MathUtils.clamp(depth, 0.55, 1.9) - this.depth) * (1 - Math.exp(-dt * 10));
      const D = VIEW_HAND.trackDepth * this.depth;
      const ty = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      const want = new THREE.Vector3((sx * 2 - 1) * ty * camera.aspect * D, -(sy * 2 - 1) * ty * D, -D + this.recoil * 0.04);
      if (!this.anchored) this.anchor.copy(want);
      this.anchor.lerp(want, 1 - Math.exp(-dt * 22));
      this.anchored = true;
      // Find where the palm sits relative to the hand's origin, then shift so the palm lands on the anchor
      this.holder.position.set(0, 0, 0);
      this.holder.updateMatrixWorld(true);
      const palm = model.palmCenter(new THREE.Vector3()).applyMatrix4(new THREE.Matrix4().copy(this.holder.matrixWorld).invert());
      this.holder.position.copy(this.anchor).sub(palm).applyMatrix4(camera.matrixWorld);
    } else {
      // Mouse: the hand rests at the lower right, swaying a little as you aim and walk
      this.anchored = false;
      const off = VIEW_HAND.offset.clone();
      off.x += (aim.x - 0.5) * VIEW_HAND.follow.x;
      off.y += -(aim.y - 0.5) * VIEW_HAND.follow.y + Math.sin(bob * 2) * 0.006 + Math.sin(this.t * 1.6) * 0.002;
      off.z += this.recoil * 0.045;
      this.holder.position.copy(off).applyMatrix4(camera.matrixWorld);
    }
    this.holder.updateMatrixWorld(true);
    // The forearm runs from the wrist down and back toward you (toward your elbow), so it comes in
    // from the bottom of the screen and looks as thick as a real arm
    const side = joints && isLeft ? -1 : 1;
    const wristView = model.bones[0].getWorldPosition(new THREE.Vector3()).applyMatrix4(camera.matrixWorldInverse);
    const elbowView = wristView.clone().add(new THREE.Vector3(0.22 * side, -0.62, 0.75).normalize().multiplyScalar(0.27));
    const elbow = model.root.worldToLocal(elbowView.applyMatrix4(camera.matrixWorld));
    model.aimForearm(elbow, joints ? 0.9 : 0.5);
    model.root.updateMatrixWorld(true);

    // Something green on your fingertip
    this.booger.visible = booger && this.holder.visible;
    if (this.booger.visible) {
      // Sitting on the pad of the fingertip, a touch past the end
      model.indexTip(this.booger.position);
      const b7 = model.bones[7].getWorldPosition(new THREE.Vector3());
      this.booger.position.addScaledVector(this.booger.position.clone().sub(b7).normalize(), 0.006);
      const wob = 1 + Math.sin(this.t * 9) * 0.08;
      this.booger.scale.set(wob, 1 / wob, wob);
      this.booger.rotation.y = this.t * 0.7;
    }

    // Glow at the fingertip and in the palm
    const u = model.material.userData.uniforms;
    u.uTipColor.value.copy(glow);
    u.uTipGlow.value = tipGlow;
    u.uCharge.value = charge;
    const L = model.rest;
    u.uTip.value.set(L[8][0], L[8][1], L[8][2]);
    model.indexTip(this.glowLight.position);
    this.glowLight.color.copy(glow);
    this.glowLight.intensity = (tipGlow * 0.3 + charge * 1.5) * 0.4;
    // A spark on the fingertip, or a growing ball of energy above the palm while charging
    const flick = 0.85 + Math.sin(this.t * 31) * 0.08 + Math.sin(this.t * 17) * 0.07;
    if (charge > 0.01) {
      model.palmCenter(this.orb.position);
      this.orb.position.addScaledVector(new THREE.Vector3(0, 0, -1).applyQuaternion(this.holder.quaternion), 0.035);
      this.orb.scale.setScalar((0.05 + charge * 0.11) * flick);
      this.orbMat.color.copy(glow).multiplyScalar(1.4 + charge);
    } else {
      this.orb.position.copy(this.glowLight.position);
      this.orb.scale.setScalar((0.018 + tipGlow * 0.035) * flick);
      this.orbMat.color.copy(glow).multiplyScalar(0.6 + tipGlow * 1.2);
    }
    this.core.position.copy(this.orb.position);
    this.core.scale.copy(this.orb.scale).multiplyScalar(0.35);
    this.coreMat.color.setRGB(1.6, 1.6, 1.6).lerp(glow, 0.3);
    // The fingertip glow would hide a booger
    this.orb.visible = this.core.visible = this.holder.visible && (!this.booger.visible || charge > 0.01);
  }

  indexTip(out: THREE.Vector3) {
    return this.model ? this.model.indexTip(out) : null;
  }

  /**
   * Where your index finger points, as a screen position (0..1): a spot a little way out along the
   * finger's last bone. Returns false if there's no hand.
   */
  pointingAt(camera: THREE.Camera, out: THREE.Vector2, reach = VIEW_HAND.pointReach) {
    if (!this.model || !this.holder.visible) return false;
    // Measured in view space with the view the hand was placed in: the hand is placed once per
    // frame, after aiming, so using this frame's camera would put the point a frame behind the
    // hand (well off to the side while you turn)
    const tip = this.model.indexTip(new THREE.Vector3()).applyMatrix4(this.viewOf);
    const knuckle = this.model.bones[6].getWorldPosition(new THREE.Vector3()).applyMatrix4(this.viewOf);
    const dir = tip.clone().sub(knuckle).normalize();
    const p = tip.addScaledVector(dir, reach).applyMatrix4(camera.projectionMatrix);
    if (p.z > 1) return false;
    out.set(p.x * 0.5 + 0.5, -p.y * 0.5 + 0.5);
    return true;
  }
  palmCenter(out: THREE.Vector3) {
    return this.model ? this.model.palmCenter(out) : null;
  }
}

// ---------------------------------------------------------------- display hands (shop)

/** A posed, non-animated copy of a hand (for pedestals and pictures). */
export function displayHand(tier: HandTier, data: HandMeshData, pose: keyof typeof POSES = 'open'): THREE.Group {
  const model = new HandModel(tier, data);
  model.applyLandmarks(poseLandmarks(tier, POSES[pose], 1.2));
  model.root.updateMatrixWorld(true);
  return model.root;
}

/** Render a hand to a picture (data URL) for the shop cards. */
export function handPicture(renderer: THREE.WebGLRenderer, tier: HandTier, data: HandMeshData, env: THREE.Texture | null): string {
  const size = 320;
  const rt = new THREE.WebGLRenderTarget(size, size, { samples: 4 });
  const scene = new THREE.Scene();
  scene.environment = env;
  scene.add(new THREE.HemisphereLight(0xfff0e8, 0x403050, 1.2));
  const key = new THREE.DirectionalLight(0xffffff, 2.4);
  key.position.set(1, 2, 3);
  const rim = new THREE.DirectionalLight(0xb08aff, 2.2);
  rim.position.set(-2, 1, -2);
  scene.add(key, rim);
  const hand = displayHand(tier, data, 'open');
  hand.rotation.set(-0.15, 0.35, -0.1);
  scene.add(hand);
  const cam = new THREE.PerspectiveCamera(30, 1, 0.01, 5);
  cam.position.set(0.02, 0.03, 0.62);
  cam.lookAt(0.0, 0.03, 0);
  const prevTarget = renderer.getRenderTarget();
  const prevTone = renderer.toneMapping;
  renderer.setRenderTarget(rt);
  renderer.setClearColor(0x000000, 0);
  renderer.clear();
  renderer.render(scene, cam);
  const px = new Uint8Array(size * size * 4);
  renderer.readRenderTargetPixels(rt, 0, 0, size, size, px);
  renderer.setRenderTarget(prevTarget);
  renderer.toneMapping = prevTone;
  rt.dispose();
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const img = g.createImageData(size, size);
  // Flip vertically (GL rows start at the bottom) and apply the sRGB curve
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const s = ((size - 1 - y) * size + x) * 4, d = (y * size + x) * 4;
      for (let k = 0; k < 3; k++) {
        const lin = px[s + k] / 255;
        img.data[d + k] = Math.round(255 * Math.pow(lin, 1 / 2.2));
      }
      img.data[d + 3] = px[s + 3];
    }
  }
  g.putImageData(img, 0, 0);
  hand.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  });
  return c.toDataURL('image/png');
}

export { ELBOW };
