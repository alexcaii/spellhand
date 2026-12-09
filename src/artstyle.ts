import * as THREE from 'three';

/**
 * The game's painted look. Instead of light fading smoothly across every surface (realistic),
 * sunlight falls off in a soft band, like brush-painted shading: lit sides are bright and even,
 * shaded sides take the cool sky colour. Applies to every lit material, so call it before anything
 * is drawn.
 *
 * band: where the lit side starts and how soft the edge is (dot of normal and light, -1..1).
 * keep: how much of the ordinary smooth falloff is mixed back in (0 = flat bands, 1 = realistic).
 * ambient / sun: sky light is turned up and sunlight a touch down, so shadows stay light and cool.
 * enabled: off for now (normal smooth lighting); set true to bring the painted bands back.
 */
export const ART = { enabled: false, bandStart: -0.04, bandEnd: 0.32, keep: 0.3, ambient: 1.45, sun: 0.92 };

let applied = false;
export function applyArtStyle() {
  if (applied || !ART.enabled) return;
  applied = true;
  const C = THREE.ShaderChunk as Record<string, string>;
  C.common += /* glsl */ `
float paintLight(float nl) {
  float band = smoothstep(${ART.bandStart.toFixed(3)}, ${ART.bandEnd.toFixed(3)}, nl);
  return mix(band, clamp(nl, 0.0, 1.0), ${ART.keep.toFixed(3)});
}`;
  const phys = 'float dotNL = saturate( dot( geometryNormal, directLight.direction ) );\n\n\tvec3 irradiance = dotNL * directLight.color;';
  if (!C.lights_physical_pars_fragment.includes(phys)) console.warn('artstyle: physical lighting chunk changed');
  C.lights_physical_pars_fragment = C.lights_physical_pars_fragment.replace(
    phys,
    'float dotNL = saturate( dot( geometryNormal, directLight.direction ) );\n\n\tvec3 irradiance = paintLight( dot( geometryNormal, directLight.direction ) ) * directLight.color;',
  );
  const lam = 'float dotNL = saturate( dot( geometryNormal, directLight.direction ) );\n\tvec3 irradiance = dotNL * directLight.color;';
  if (!C.lights_lambert_pars_fragment.includes(lam)) console.warn('artstyle: lambert lighting chunk changed');
  C.lights_lambert_pars_fragment = C.lights_lambert_pars_fragment.replace(
    lam,
    'float dotNL = saturate( dot( geometryNormal, directLight.direction ) );\n\tvec3 irradiance = paintLight( dot( geometryNormal, directLight.direction ) ) * directLight.color;',
  );
}

/**
 * Final colour grade (runs after tone mapping): a little richer colour, shadows lifted toward a
 * cool blue and highlights warmed, like a painted landscape. enabled: off (no screen filters);
 * it also switches the dark-corner vignette in main.ts.
 */
export const GRADE = { enabled: false, saturation: 1.14, shadowTint: [0.035, 0.05, 0.09] as [number, number, number], warm: 0.05, contrast: 1.04 };

export const GradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uSat: { value: GRADE.saturation },
    uShadow: { value: new THREE.Vector3(...GRADE.shadowTint) },
    uWarm: { value: GRADE.warm },
    uContrast: { value: GRADE.contrast },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uSat, uWarm, uContrast;
    uniform vec3 uShadow;
    varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      float l = dot(c.rgb, vec3(0.299, 0.587, 0.114));
      vec3 col = mix(vec3(l), c.rgb, uSat);
      col = (col - 0.5) * uContrast + 0.5;
      // Cool shadows, warm highlights
      col += uShadow * (1.0 - smoothstep(0.0, 0.45, l));
      col += vec3(1.0, 0.85, 0.6) * uWarm * smoothstep(0.55, 1.0, l);
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), c.a);
    }`,
};

/**
 * Brush-painted filter (Kuwahara): each pixel takes the average colour of whichever nearby patch
 * is the most even. Edges stay crisp while flat areas turn into soft dabs of paint. It costs GPU
 * time, so it only runs on High graphics (see main.ts). radius = brush size in pixels.
 * Off by default: it also blurs small text (signs) and fine detail in the distance.
 */
export const PAINT = { enabled: false, radius: 3 };

export const PaintShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTexel: { value: new THREE.Vector2(1 / 1280, 1 / 720) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uTexel;
    varying vec2 vUv;
    #define R ${PAINT.radius}
    void main() {
      vec3 m[4];
      vec3 s[4];
      for (int k = 0; k < 4; k++) { m[k] = vec3(0.0); s[k] = vec3(0.0); }
      for (int j = -R; j <= R; j++) {
        for (int i = -R; i <= R; i++) {
          vec3 c = texture2D(tDiffuse, vUv + vec2(float(i), float(j)) * uTexel).rgb;
          vec3 c2 = c * c;
          if (i <= 0 && j <= 0) { m[0] += c; s[0] += c2; }
          if (i >= 0 && j <= 0) { m[1] += c; s[1] += c2; }
          if (i <= 0 && j >= 0) { m[2] += c; s[2] += c2; }
          if (i >= 0 && j >= 0) { m[3] += c; s[3] += c2; }
        }
      }
      float n = float((R + 1) * (R + 1));
      float best = 1e9;
      vec3 col = vec3(0.0);
      for (int k = 0; k < 4; k++) {
        vec3 mean = m[k] / n;
        vec3 v = abs(s[k] / n - mean * mean);
        float sig = v.r + v.g + v.b;
        if (sig < best) { best = sig; col = mean; }
      }
      gl_FragColor = vec4(col, texture2D(tDiffuse, vUv).a);
    }`,
};
