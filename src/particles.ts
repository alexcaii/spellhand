import * as THREE from 'three';

export interface EmitOptions {
  count: number;
  color: THREE.ColorRepresentation;
  /** Second color: each particle picks a random blend between color and color2. */
  color2?: THREE.ColorRepresentation;
  /** Brightness multiplier. Values above ~1 glow through the bloom pass (additive systems). */
  intensity?: number;
  speed?: number;
  /** If set, particles go roughly this way; spread (0..1) widens the cone. */
  dir?: THREE.Vector3;
  spread?: number;
  /** Only spread horizontally (shockwave rings). */
  flat?: boolean;
  life?: number;
  size?: number;
  gravity?: number;
  drag?: number;
  posJitter?: number;
  /** Size change over life: -0.7 = shrink to 30% (sparks), +2 = grow to 3× (smoke). */
  grow?: number;
  /** Opacity multiplier (alpha systems). */
  alpha?: number;
  /** Draw as real-looking flame tongues (sent to the linked flame system, if any). */
  flame?: boolean;
}

const NOISE_GLSL = /* glsl */ `
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
  }`;

const tmp = new THREE.Vector3();
function randomUnit(out: THREE.Vector3): THREE.Vector3 {
  const u = Math.random() * 2 - 1;
  const a = Math.random() * Math.PI * 2;
  const s = Math.sqrt(1 - u * u);
  return out.set(Math.cos(a) * s, u, Math.sin(a) * s);
}

/**
 * One big pooled point cloud.
 *  'add'   = glowing light (sparks, magic) — brightens what's behind it.
 *  'alpha' = soft matter (smoke, dust, steam, water spray) — can be darker than the background.
 *  'flame' = licking flame tongues: white-hot at the base, orange, then dark red as they rise and die.
 */
export class ParticleSystem {
  readonly points: THREE.Points;
  private readonly max: number;
  private cursor = 0;
  private readonly pos: Float32Array;
  private readonly vel: Float32Array;
  private readonly col: Float32Array;
  private readonly size: Float32Array;
  private readonly baseSize: Float32Array;
  private readonly grow: Float32Array;
  private readonly amul: Float32Array;
  private readonly alpha: Float32Array;
  private readonly seed: Float32Array;
  private readonly life: Float32Array;
  private readonly maxLife: Float32Array;
  private readonly grav: Float32Array;
  private readonly drag: Float32Array;
  private readonly age: Float32Array;
  private time = 0;
  /** Emits with `flame: true` go here instead (set this on the glow system). */
  flames: ParticleSystem | null = null;
  private readonly geo: THREE.BufferGeometry;
  private readonly mat: THREE.ShaderMaterial;

  constructor(max = 6000, private readonly mode: 'add' | 'alpha' | 'flame' = 'add') {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.baseSize = new Float32Array(max);
    this.grow = new Float32Array(max);
    this.amul = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.seed = Float32Array.from({ length: max }, () => Math.random());
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    this.grav = new Float32Array(max);
    this.drag = new Float32Array(max);
    this.age = new Float32Array(max);

    this.geo = new THREE.BufferGeometry();
    const attr = (arr: Float32Array, n: number) => new THREE.BufferAttribute(arr, n).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', attr(this.pos, 3));
    this.geo.setAttribute('aColor', attr(this.col, 3));
    this.geo.setAttribute('aSize', attr(this.size, 1));
    this.geo.setAttribute('aAlpha', attr(this.alpha, 1));
    this.geo.setAttribute('aSeed', new THREE.BufferAttribute(this.seed, 1));
    this.geo.setAttribute('aAge', attr(this.age, 1));

    const alphaMode = mode === 'alpha';
    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      // Flames: premultiplied blend, so the bright core adds light but the dark-red edges still read in daylight
      blending: alphaMode ? THREE.NormalBlending : mode === 'flame' ? THREE.CustomBlending : THREE.AdditiveBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: { uScale: { value: 500 }, uTime: { value: 0 } },
      vertexShader: /* glsl */ `
        uniform float uScale;
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        attribute float aSeed;
        attribute float aAge;
        varying vec3 vColor;
        varying float vAlpha;
        varying float vSeed;
        varying float vAge;
        void main() {
          vAge = aAge;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aAlpha <= 0.0 ? 0.0 : aSize * uScale / -mv.z;
          vColor = aColor;
          vSeed = aSeed;
          // Fade out particles right in front of the camera so effects don't cover the screen
          vAlpha = aAlpha * smoothstep(0.6, 3.5, -mv.z);
        }`,
      fragmentShader: mode === 'alpha'
        ? /* glsl */ `
        uniform float uTime;
        varying vec3 vColor;
        varying float vAlpha;
        varying float vSeed;
        varying float vAge;
        ${NOISE_GLSL}
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float ang = atan(c.y, c.x);
          // Lumpy, cloud-like outline that's different for every particle
          float wobble = 1.0 + 0.16 * sin(ang * 5.0 + vSeed * 40.0) + 0.09 * sin(ang * 9.0 - vSeed * 23.0);
          float d = length(c) * wobble;
          // Billowing puffs inside the cloud that slowly churn
          vec2 q = c * 3.2 + vec2(vSeed * 31.0, vSeed * 17.0 - uTime * 0.25 - vAge * 1.5);
          float n = noise(q) * 0.65 + noise(q * 2.3 + 7.0) * 0.35;
          float a = smoothstep(0.5, 0.1, d) * mix(0.45, 1.25, n) * vAlpha;
          if (a < 0.004) discard;
          // Lit from above: lighter top, darker underside, darker folds
          vec3 col = vColor * (0.78 + 0.36 * (0.5 - c.y)) * mix(0.82, 1.1, n);
          gl_FragColor = vec4(col, min(a, 1.0));
        }`
        : mode === 'flame'
        ? /* glsl */ `
        uniform float uTime;
        varying vec3 vColor;
        varying float vAlpha;
        varying float vSeed;
        varying float vAge;
        ${NOISE_GLSL}
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          c.y = -c.y; // +y = up
          float up = clamp(c.y + 0.5, 0.0, 1.0); // 0 at the base, 1 at the tip
          // Two layers of noise scrolling upward = flickering, licking tongues
          float t = uTime * 3.2 + vSeed * 20.0;
          float n1 = noise(vec2(c.x * 4.0 + vSeed * 13.0, c.y * 3.0 - t));
          float n2 = noise(vec2(c.x * 9.0 - vSeed * 7.0, c.y * 7.0 - t * 1.7));
          float n = n1 * 0.65 + n2 * 0.35;
          // Teardrop: wide round base, narrowing to a wavering tip; the tip sways more than the base
          float x = c.x + (n1 - 0.5) * 0.34 * up;
          float width = mix(0.44, 0.1, pow(up, 1.25)) * (0.7 + 0.6 * n);
          float body = smoothstep(width, width * 0.1, abs(x));
          body *= smoothstep(0.0, 0.22, up);                     // soft round bottom
          body *= smoothstep(1.0, 0.45, up + (n - 0.5) * 0.5);   // ragged, flickering top
          float a = body * vAlpha;
          if (a < 0.01) discard;
          // Heat: only the young flame's lower core is yellow-white; most of it is orange, edges and tips red
          float core = 1.0 - abs(x) / max(width, 0.001);
          float heat = clamp(core * 0.55 + (1.0 - up) * 0.38 - vAge * 0.9 + (n - 0.5) * 0.35, 0.0, 1.0);
          vec3 col = mix(vec3(0.45, 0.04, 0.0), vec3(1.0, 0.3, 0.02), smoothstep(0.02, 0.35, heat));
          col = mix(col, vec3(1.0, 0.62, 0.12), smoothstep(0.38, 0.7, heat));
          col = mix(col, vec3(1.0, 0.9, 0.62), smoothstep(0.78, 1.0, heat));
          col *= 0.85;
          gl_FragColor = vec4(col * vColor * a, a * 0.55);
        }`
        : /* glsl */ `
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          if (d > 0.5) discard;
          // Hot pin-point core with a soft halo
          float a = (exp(-d * d * 40.0) * 0.75 + smoothstep(0.5, 0.0, d) * 0.4) * vAlpha;
          gl_FragColor = vec4(vColor * a, a);
        }`,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = alphaMode ? 9 : mode === 'flame' ? 10 : 11;
  }

  /** Pixels-per-world-unit factor; call on resize. */
  setScale(v: number) {
    this.mat.uniforms.uScale.value = v;
  }

  emit(at: THREE.Vector3, o: EmitOptions): void {
    if (o.flame && this.flames) return this.flames.emit(at, o);
    const k = o.intensity ?? 1;
    // Flames get their colour from heat; the emit colour only sets brightness
    const c1 = this.mode === 'flame' ? new THREE.Color(1, 1, 1).multiplyScalar(0.55 + k * 0.35) : new THREE.Color(o.color).multiplyScalar(k);
    const c2 = this.mode === 'flame' ? c1 : new THREE.Color(o.color2 ?? o.color).multiplyScalar(k);
    const c = new THREE.Color();
    const speed = o.speed ?? 2;
    const life = o.life ?? 0.8;
    const size = o.size ?? 0.3;
    const jit = o.posJitter ?? 0;
    const grow = o.grow ?? (this.mode === 'alpha' ? 1.2 : -0.7);
    const amul = o.alpha ?? 1;
    for (let n = 0; n < o.count; n++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % this.max;
      randomUnit(tmp);
      if (o.flat) {
        tmp.y = 0;
        tmp.normalize();
      }
      if (o.dir) tmp.multiplyScalar(o.spread ?? 0.3).add(o.dir).normalize();
      const sp = speed * (0.4 + Math.random() * 0.6);
      this.vel[i * 3] = tmp.x * sp;
      this.vel[i * 3 + 1] = tmp.y * sp;
      this.vel[i * 3 + 2] = tmp.z * sp;
      this.pos[i * 3] = at.x + (Math.random() - 0.5) * jit;
      this.pos[i * 3 + 1] = at.y + (Math.random() - 0.5) * jit;
      this.pos[i * 3 + 2] = at.z + (Math.random() - 0.5) * jit;
      c.copy(c1).lerp(c2, Math.random());
      this.col[i * 3] = c.r;
      this.col[i * 3 + 1] = c.g;
      this.col[i * 3 + 2] = c.b;
      this.life[i] = this.maxLife[i] = life * (0.6 + Math.random() * 0.8);
      this.baseSize[i] = size * (0.6 + Math.random() * 0.8);
      this.grow[i] = grow;
      this.amul[i] = amul;
      this.grav[i] = o.gravity ?? 0;
      this.drag[i] = o.drag ?? 1.5;
    }
  }

  update(dt: number) {
    const alphaMode = this.mode === 'alpha';
    const flame = this.mode === 'flame';
    this.time += dt;
    this.mat.uniforms.uTime.value = this.time;
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) {
        this.alpha[i] = 0;
        continue;
      }
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        this.alpha[i] = 0;
        continue;
      }
      const d = Math.max(0, 1 - this.drag[i] * dt);
      const j = i * 3;
      if (flame) {
        // Hot air swirls: flames weave side to side as they rise
        const sd = this.seed[i] * 40;
        this.vel[j] += Math.sin(this.time * 4.3 + sd) * 2.2 * dt;
        this.vel[j + 2] += Math.cos(this.time * 3.7 + sd * 1.3) * 2.2 * dt;
      }
      this.vel[j] *= d;
      this.vel[j + 1] = this.vel[j + 1] * d - this.grav[i] * dt;
      this.vel[j + 2] *= d;
      this.pos[j] += this.vel[j] * dt;
      this.pos[j + 1] += this.vel[j + 1] * dt;
      this.pos[j + 2] += this.vel[j + 2] * dt;
      const r = this.life[i] / this.maxLife[i];
      const a = 1 - r;
      this.age[i] = a;
      if (flame) {
        // Puff up quickly, then shrink and fade as the flame burns out
        this.alpha[i] = Math.min(1, a * 10, r * 1.8) * this.amul[i];
        this.size[i] = this.baseSize[i] * (0.5 + 0.8 * Math.min(1, a * 4)) * (1 - 0.6 * a);
        continue;
      }
      // Alpha particles fade in quickly and out slowly; glow particles just fade out
      this.alpha[i] = (alphaMode ? Math.min(1, r * 1.4, a * 8) : Math.min(1, r * 1.5)) * this.amul[i];
      this.size[i] = this.baseSize[i] * Math.max(0.05, 1 + this.grow[i] * a);
    }
    for (const name of ['position', 'aColor', 'aSize', 'aAlpha', 'aAge']) this.geo.getAttribute(name).needsUpdate = true;
  }

  clear() {
    this.life.fill(0);
  }
}
