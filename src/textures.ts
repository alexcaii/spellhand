import * as THREE from 'three';
import { mulberry32 } from './rng';

/**
 * Procedural, tileable detail textures (drawn on canvases at startup, no image files).
 * They're greyscale "detail" maps: the material's own colour still decides the hue,
 * the texture adds stone joints, wood grain, roof tiles, bark, leaf clumps, ground grit…
 */

const S = 256;
type Draw = (g: CanvasRenderingContext2D, r: () => number) => void;

function make(seed: number, draw: Draw): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  draw(g, mulberry32(seed));
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = 8;
  return t;
}

const grey = (v: number, a = 1) => `rgba(${v | 0},${v | 0},${v | 0},${a})`;

/** Soft blob drawn so it wraps around the edges (keeps the texture seamless). */
function blob(g: CanvasRenderingContext2D, x: number, y: number, r: number, v: number, a: number) {
  for (const dx of [-S, 0, S]) {
    for (const dy of [-S, 0, S]) {
      const cx = x + dx, cy = y + dy;
      if (cx + r < 0 || cx - r > S || cy + r < 0 || cy - r > S) continue;
      const grd = g.createRadialGradient(cx, cy, 0, cx, cy, r);
      grd.addColorStop(0, grey(v, a));
      grd.addColorStop(1, grey(v, 0));
      g.fillStyle = grd;
      g.fillRect(cx - r, cy - r, r * 2, r * 2);
    }
  }
}

function noise(g: CanvasRenderingContext2D, r: () => number, n: number, rMin: number, rMax: number, lo: number, hi: number, a: number) {
  for (let i = 0; i < n; i++) blob(g, r() * S, r() * S, rMin + r() * (rMax - rMin), lo + r() * (hi - lo), a);
}

function specks(g: CanvasRenderingContext2D, r: () => number, n: number, lo: number, hi: number, size = 1.5) {
  for (let i = 0; i < n; i++) {
    g.fillStyle = grey(lo + r() * (hi - lo), 0.5);
    g.fillRect(r() * S, r() * S, size, size);
  }
}

let cache: Record<string, THREE.CanvasTexture> | null = null;

export function getTextures() {
  if (cache) return cache;
  cache = {
    // Cut stone blocks with mortar joints (4 courses per tile)
    stone: make(1, (g, r) => {
      g.fillStyle = grey(110);
      g.fillRect(0, 0, S, S);
      const rowH = S / 4;
      for (let row = 0; row < 4; row++) {
        let x = row % 2 ? -40 : 0;
        while (x < S) {
          const w = 70 + r() * 50;
          const v = 175 + r() * 55;
          for (const dx of [0, S]) {
            g.fillStyle = grey(v);
            g.fillRect(x + 3 - dx, row * rowH + 3, w - 6, rowH - 6);
          }
          x += w;
        }
      }
      noise(g, r, 160, 6, 26, 120, 255, 0.18);
      specks(g, r, 1500, 60, 255);
    }),
    // Lime plaster: soft blotches, a few hairline cracks
    plaster: make(2, (g, r) => {
      g.fillStyle = grey(215);
      g.fillRect(0, 0, S, S);
      noise(g, r, 220, 10, 50, 170, 255, 0.16);
      specks(g, r, 900, 150, 255, 1);
      g.strokeStyle = grey(140, 0.35);
      g.lineWidth = 1;
      for (let i = 0; i < 5; i++) {
        let x = r() * S, y = r() * S;
        g.beginPath();
        g.moveTo(x, y);
        for (let k = 0; k < 6; k++) g.lineTo((x += (r() - 0.5) * 30), (y += r() * 14));
        g.stroke();
      }
    }),
    // Planks with grain running horizontally
    wood: make(3, (g, r) => {
      g.fillStyle = grey(175);
      g.fillRect(0, 0, S, S);
      for (let i = 0; i < 140; i++) {
        const y = r() * S, v = 120 + r() * 120;
        g.strokeStyle = grey(v, 0.35);
        g.lineWidth = 0.5 + r() * 2;
        g.beginPath();
        for (let x = 0; x <= S; x += 16) g.lineTo(x, y + Math.sin(x * 0.05 + i) * 2);
        g.stroke();
      }
      g.fillStyle = grey(70, 0.8);
      for (let k = 0; k < 4; k++) g.fillRect(0, k * 64, S, 2);
      for (let i = 0; i < 6; i++) blob(g, r() * S, r() * S, 4 + r() * 5, 80, 0.6);
    }),
    // Overlapping roof tiles / shingles
    roof: make(4, (g, r) => {
      g.fillStyle = grey(80);
      g.fillRect(0, 0, S, S);
      const rowH = 32, w = 32;
      for (let row = 0; row < S / rowH; row++) {
        for (let k = -1; k <= S / w; k++) {
          const x = k * w + (row % 2 ? w / 2 : 0), y = row * rowH;
          const v = 170 + r() * 70;
          const grd = g.createLinearGradient(0, y, 0, y + rowH);
          grd.addColorStop(0, grey(v * 0.75));
          grd.addColorStop(1, grey(v));
          g.fillStyle = grd;
          g.beginPath();
          g.moveTo(x + 1, y);
          g.lineTo(x + w - 1, y);
          g.lineTo(x + w - 1, y + rowH - 6);
          g.quadraticCurveTo(x + w / 2, y + rowH + 2, x + 1, y + rowH - 6);
          g.fill();
        }
      }
      specks(g, r, 800, 90, 240);
    }),
    // Vertical bark ridges
    bark: make(5, (g, r) => {
      g.fillStyle = grey(150);
      g.fillRect(0, 0, S, S);
      for (let i = 0; i < 90; i++) {
        const x = r() * S, v = 90 + r() * 150;
        g.strokeStyle = grey(v, 0.5);
        g.lineWidth = 2 + r() * 6;
        g.beginPath();
        for (let y = -10; y <= S + 10; y += 20) g.lineTo(x + Math.sin(y * 0.04 + i) * 4, y);
        g.stroke();
      }
      specks(g, r, 600, 60, 200, 2);
    }),
    // Craggy rock
    rock: make(6, (g, r) => {
      g.fillStyle = grey(180);
      g.fillRect(0, 0, S, S);
      noise(g, r, 120, 20, 70, 110, 255, 0.25);
      noise(g, r, 300, 3, 12, 80, 255, 0.3);
      g.strokeStyle = grey(70, 0.4);
      for (let i = 0; i < 12; i++) {
        let x = r() * S, y = r() * S;
        g.lineWidth = 1 + r();
        g.beginPath();
        g.moveTo(x, y);
        for (let k = 0; k < 5; k++) g.lineTo((x += (r() - 0.5) * 50), (y += (r() - 0.5) * 50));
        g.stroke();
      }
    }),
    // Clumps of leaves
    leaves: make(7, (g, r) => {
      g.fillStyle = grey(150);
      g.fillRect(0, 0, S, S);
      for (let i = 0; i < 900; i++) {
        const x = r() * S, y = r() * S, v = 90 + r() * 165;
        g.fillStyle = grey(v, 0.8);
        g.beginPath();
        g.ellipse(x, y, 3 + r() * 4, 1.5 + r() * 2, r() * Math.PI, 0, Math.PI * 2);
        g.fill();
      }
    }),
    // Ground grit for the terrain
    ground: make(8, (g, r) => {
      g.fillStyle = grey(200);
      g.fillRect(0, 0, S, S);
      noise(g, r, 260, 8, 40, 140, 255, 0.2);
      specks(g, r, 2500, 90, 255, 1.5);
    }),
  };
  return cache;
}

/** Tileable ripple normal map for water, made from soft noise. */
export function waterNormals(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const r = mulberry32(9);
  g.fillStyle = grey(128);
  g.fillRect(0, 0, S, S);
  noise(g, r, 260, 6, 30, 40, 220, 0.35);
  const src = g.getImageData(0, 0, S, S);
  const out = g.createImageData(S, S);
  const h = (x: number, y: number) => src.data[(((y + S) % S) * S + ((x + S) % S)) * 4] / 255;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = (h(x + 1, y) - h(x - 1, y)) * 2.5, dy = (h(x, y + 1) - h(x, y - 1)) * 2.5;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * S + x) * 4;
      out.data[i] = ((-dx / len) * 0.5 + 0.5) * 255;
      out.data[i + 1] = ((-dy / len) * 0.5 + 0.5) * 255;
      out.data[i + 2] = ((1 / len) * 0.5 + 0.5) * 255;
      out.data[i + 3] = 255;
    }
  }
  g.putImageData(out, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

/**
 * Wrap a material so it picks up a detail texture projected from three sides ("triplanar").
 * Works on instanced, stretched boxes without needing UVs, and the pattern stays the same
 * size whatever the piece's scale.
 */
export function triplanar(mat: THREE.Material, tex: THREE.Texture, tilesPerMetre: number, strength = 1) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    prev?.call(mat, shader, renderer);
    shader.uniforms.tpMap = { value: tex };
    shader.uniforms.tpScale = { value: tilesPerMetre };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTpPos;\nvarying vec3 vTpNrm;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
#ifdef USE_INSTANCING
  vec3 tpS = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
#else
  vec3 tpS = vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), length(modelMatrix[2].xyz));
#endif
  vTpPos = position * tpS;
  vTpNrm = normal;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D tpMap;\nuniform float tpScale;\nvarying vec3 vTpPos;\nvarying vec3 vTpNrm;')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
  {
    vec3 bw = pow(abs(normalize(vTpNrm)), vec3(4.0));
    bw /= (bw.x + bw.y + bw.z);
    vec3 tp3 = vTpPos * tpScale;
    float tp = texture2D(tpMap, tp3.zy).r * bw.x + texture2D(tpMap, tp3.xz).r * bw.y + texture2D(tpMap, tp3.xy).r * bw.z;
    diffuseColor.rgb *= mix(1.0, tp * 1.28, ${strength.toFixed(2)});
  }`,
      );
  };
  // Every wrapped material gets its own shader program (its uniforms/strength differ)
  mat.customProgramCacheKey = () => `tp-${mat.uuid}`;
  return mat;
}
