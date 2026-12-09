import * as THREE from 'three';
import { heightAt, WATER_LEVEL } from './terrain';

/** Pond look. Tweak to taste. */
export const WATER = {
  shallow: 0x5f9c8e, // clear, slightly green near the shore (the sandy bottom shows through)
  deep: 0x0b2c3c, // dark blue-green in the middle
  fullDepth: 1.5, // metres of water until it looks fully deep
  rippleSpeed: 1,
};

/**
 * A pond surface that looks like real water:
 *  - colour and see-through-ness follow the actual depth (clear shallows, dark middle)
 *  - two layers of ripples drifting in different directions
 *  - mirror-like sky reflections at glancing angles (Fresnel), sun glints
 *  - lapping foam lines along the shore
 */
export function createPond(normalMap: THREE.Texture, cx: number, cz: number, radius: number, colors?: [number, number]) {
  const size = radius * 2 + 1;
  const seg = 72;
  const geo = new THREE.PlaneGeometry(size, size, seg, seg).rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const depth = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) depth[i] = WATER_LEVEL - heightAt(cx + pos.getX(i), cz + pos.getZ(i));
  geo.setAttribute('aDepth', new THREE.BufferAttribute(depth, 1));

  normalMap.repeat.set(5, 5);
  const uniforms = {
    uTime: { value: 0 },
    uShallow: { value: new THREE.Color(colors?.[0] ?? WATER.shallow) },
    uDeep: { value: new THREE.Color(colors?.[1] ?? WATER.deep) },
    uFullDepth: { value: WATER.fullDepth },
    uRadius: { value: radius },
  };
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff, transparent: true, roughness: 0.13, metalness: 0, envMapIntensity: 1.3,
    normalMap, normalScale: new THREE.Vector2(1.1, 1.1), depthWrite: false,
  });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aDepth;
        varying float vDepth;
        varying vec2 vLocal;
        varying vec2 vWPos;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vDepth = aDepth;
        vLocal = position.xz;
        vWPos = (modelMatrix * vec4(position, 1.0)).xz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uTime;
        uniform vec3 uShallow;
        uniform vec3 uDeep;
        uniform float uFullDepth;
        uniform float uRadius;
        varying float vDepth;
        varying vec2 vLocal;
        varying vec2 vWPos;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float dep = clamp(vDepth / uFullDepth, 0.0, 1.0);
        diffuseColor.rgb = mix(uShallow, uDeep, smoothstep(0.0, 1.0, dep));
        float waterAlpha = mix(0.28, 0.93, smoothstep(0.0, 0.75, dep));`)
      // Blend a second, finer ripple layer moving the other way (breaks up the tiling)
      .replace('vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;', `
        vec3 n1 = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
        vec3 n2 = texture2D( normalMap, vNormalMapUv * 2.7 + vec2(-uTime * 0.021, uTime * 0.016) ).xyz * 2.0 - 1.0;
        vec3 mapN = normalize(vec3(n1.xy + n2.xy * 0.7, n1.z * n2.z));`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        // Glancing angles reflect the sky like a mirror; looking straight down you see into the water
        vec3 toEye = normalize(vViewPosition);
        float fres = pow(1.0 - clamp(dot(toEye, normal), 0.0, 1.0), 4.0);
        // Foam lines lapping at the shore
        float fn = texture2D(normalMap, vWPos * 0.31 + vec2(uTime * 0.03, -uTime * 0.02)).r;
        float lap = 0.5 + 0.5 * sin(vDepth * 30.0 - uTime * 1.7 + fn * 5.0);
        float foam = smoothstep(0.3, 0.02, vDepth) * smoothstep(0.55, 0.85, fn * 0.55 + lap * 0.55);
        foam = clamp(foam + smoothstep(0.07, 0.0, vDepth) * 0.6, 0.0, 1.0);
        diffuseColor.rgb = mix(diffuseColor.rgb * (1.0 - fres * 0.65), vec3(0.93, 0.96, 0.97), foam);
        diffuseColor.a = clamp(max(waterAlpha, fres * 0.97) + foam * 0.55, 0.0, 1.0);
        diffuseColor.a *= 1.0 - smoothstep(uRadius - 0.8, uRadius, length(vLocal));
        roughnessFactor = mix(roughnessFactor, 0.75, foam);`);
  };

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(cx, WATER_LEVEL, cz);
  mesh.renderOrder = 2;
  return {
    mesh,
    update(t: number) {
      uniforms.uTime.value = t * WATER.rippleSpeed;
      normalMap.offset.set(t * 0.012 * WATER.rippleSpeed, t * 0.007 * WATER.rippleSpeed);
      mesh.position.y = WATER_LEVEL + Math.sin(t * 0.8) * 0.012;
    },
  };
}

const NOISE = /* glsl */ `
  float lHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float lNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(lHash(i), lHash(i + vec2(1.0, 0.0)), u.x), mix(lHash(i + vec2(0.0, 1.0)), lHash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float lFbm(vec2 p) {
    float s = 0.0, a = 0.5;
    for (int i = 0; i < 5; i++) { s += a * lNoise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
    return s;
  }`;

/** A liquid that fills every dip below WATER_LEVEL across the whole island (lava rivers, void rifts). */
function sea(fragment: string, radius: number) {
  const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 } }]);
  const mat = new THREE.ShaderMaterial({
    uniforms,
    fog: true,
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      varying vec2 vW;
      varying vec3 vView;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vW = wp.xz;
        vec4 mvPosition = viewMatrix * wp;
        vView = -mvPosition.xyz;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <fog_pars_fragment>
      uniform float uTime;
      varying vec2 vW;
      varying vec3 vView;
      ${NOISE}
      void main() {
        vec3 col;
        ${fragment}
        gl_FragColor = vec4(col, 1.0);
        #include <fog_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.CircleGeometry(radius, 96).rotateX(-Math.PI / 2), mat);
  mesh.position.y = WATER_LEVEL;
  return { mesh, update(t: number) { uniforms.uTime.value = t; } };
}

/** Molten lava: bright churning rivers with dark crust plates drifting on top. */
export function createLavaSea(radius: number) {
  return sea(/* glsl */ `
    vec2 p = vW * 0.16;
    vec2 flow = vec2(uTime * 0.035, uTime * 0.022);
    float warp = lFbm(p * 1.6 - flow * 1.3);
    float n = lFbm(p + flow + warp * 0.7);
    float crust = smoothstep(0.5, 0.64, n);
    float hotspot = smoothstep(0.42, 0.2, n);
    vec3 hot = mix(vec3(1.25, 0.32, 0.04), vec3(1.75, 1.0, 0.3), hotspot);
    float veins = smoothstep(0.03, 0.0, abs(n - 0.52)) * 0.9;
    vec3 crustCol = vec3(0.07, 0.03, 0.025) * (0.7 + lNoise(vW * 2.0) * 0.6) + vec3(1.1, 0.25, 0.03) * veins;
    col = mix(hot, crustCol, crust);
    col *= 0.85 + 0.15 * sin(uTime * 2.0 + n * 12.0);`, radius);
}

/** The void: black, glassy nothing full of drifting stars, glowing violet where it swirls. */
export function createVoidSea(radius: number) {
  return sea(/* glsl */ `
    vec2 p = vW * 0.07;
    float ang = uTime * 0.03;
    mat2 rot = mat2(cos(ang), -sin(ang), sin(ang), cos(ang));
    float swirl = lFbm(rot * p * 2.0 + lFbm(p * 3.0 + uTime * 0.02));
    col = vec3(0.012, 0.006, 0.03) + vec3(0.35, 0.1, 0.8) * pow(swirl, 3.0) * 1.1;
    vec2 sc = floor(vW * 3.0 + vec2(uTime * 0.05, 0.0));
    float star = step(0.996, lHash(sc));
    col += vec3(1.4, 1.2, 2.0) * star * (0.5 + 0.5 * sin(uTime * 4.0 + lHash(sc + 3.0) * 30.0));
    // Glassy rim: brighter at glancing angles
    float fres = pow(1.0 - clamp(normalize(vView).y, 0.0, 1.0), 3.0);
    col += vec3(0.25, 0.12, 0.5) * fres;`, radius);
}

/** A frozen lake: glossy, cracked, slightly see-through ice over dark water. */
export function createIceSheet(cx: number, cz: number, radius: number, crackTex: THREE.Texture) {
  const geo = new THREE.CircleGeometry(radius, 72).rotateX(-Math.PI / 2);
  const bump = crackTex.clone();
  bump.needsUpdate = true;
  bump.repeat.set(radius / 6, radius / 6);
  const mat = new THREE.MeshStandardMaterial({
    color: 0xc4e6f6, roughness: 0.08, metalness: 0.05, transparent: true, opacity: 0.72,
    bumpMap: bump, bumpScale: 0.6, roughnessMap: bump, envMapIntensity: 1.6, depthWrite: false,
  });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uR = { value: radius };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vLocalIce;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLocalIce = position.xz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uR;\nvarying vec2 vLocalIce;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float edge = smoothstep(uR, uR - 2.5, length(vLocalIce));
        diffuseColor.a *= edge;`);
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(cx, WATER_LEVEL + 0.07, cz);
  mesh.renderOrder = 2;
  return { mesh, update(_t: number) {} };
}
