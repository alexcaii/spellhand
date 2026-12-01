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
export function createPond(normalMap: THREE.Texture, cx: number, cz: number, radius: number) {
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
    uShallow: { value: new THREE.Color(WATER.shallow) },
    uDeep: { value: new THREE.Color(WATER.deep) },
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
