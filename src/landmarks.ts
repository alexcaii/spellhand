import * as THREE from 'three';
import { heightAt } from './terrain';
import * as S from './structures';
import { getTextures, triplanar } from './textures';

/**
 * Hand-built landmarks that are not breakable:
 *  - portal gates (one per outer world in the village, and a way home in every world)
 *  - the hand shop pavilion in the village square
 * Their posts and stones are registered as unbreakable pieces so you can't walk through them.
 */

const NOISE = /* glsl */ `
  float pHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float pNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(pHash(i), pHash(i + vec2(1.0, 0.0)), u.x), mix(pHash(i + vec2(0.0, 1.0)), pHash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float pFbm(vec2 p) {
    float s = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) { s += a * pNoise(p); p = p * 2.1 + 3.7; a *= 0.5; }
    return s;
  }`;

/** Text on a transparent canvas, for floating signs. */
export function labelTexture(lines: { text: string; size: number; color: string; font?: string }[], w = 1024, h = 256) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  const total = lines.reduce((t, l) => t + l.size * 1.2, 0);
  let y = (h - total) / 2;
  g.textAlign = 'center';
  g.textBaseline = 'top';
  for (const l of lines) {
    g.font = `${l.font ?? '900'} ${l.size}px Cinzel, Georgia, serif`;
    g.shadowColor = 'rgba(0,0,0,0.85)';
    g.shadowBlur = l.size * 0.25;
    g.lineWidth = l.size * 0.12;
    g.strokeStyle = 'rgba(10,5,20,0.85)';
    g.strokeText(l.text, w / 2, y);
    g.shadowColor = l.color;
    g.shadowBlur = l.size * 0.5;
    g.fillStyle = l.color;
    g.fillText(l.text, w / 2, y);
    y += l.size * 1.2;
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export interface Gate {
  /** Where the gate leads ('hub' for the way home). */
  dest: string;
  /** Centre of the swirling disc. */
  center: THREE.Vector3;
  /** Local frame for walk-through checks. */
  inverse: THREE.Matrix4;
  locked: boolean;
  setLabel(lines: { text: string; size: number; color: string }[]): void;
  setLocked(locked: boolean): void;
  update(t: number): void;
  /** Spot in front of the gate (facing away from it) to arrive at. */
  arrival: THREE.Vector3;
  arrivalYaw: number;
}

/** A stone arch with a swirling portal in it. Faces local +z. */
export function buildGate(c: S.Ctx, root: THREE.Object3D, x: number, z: number, yaw: number, dest: string, colA: number, colB: number, stone = 0xb4aec0): Gate {
  const { D, rng } = c;
  const g = heightAt(x, z);
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
  const P = (lx: number, ly: number, lz: number) => new THREE.Vector3(lx, ly, lz).applyQuaternion(q).add(new THREE.Vector3(x, g, z));
  const solid = { hp: S.SOLID_HP };
  const rune = new THREE.Color(colA).multiplyScalar(2.2);
  // Base steps
  D.add('stone', P(0, -0.1, 0), new THREE.Vector3(7.6, 0.5, 2.6), { quat: q, color: S.tint(stone, rng, 0.04), grounded: true, ...solid });
  D.add('stone', P(0, 0.2, 0), new THREE.Vector3(6.4, 0.25, 1.9), { quat: q, color: S.tint(stone, rng, 0.04), grounded: true, ...solid });
  // Pillars: stacked blocks with glowing runes carved in them
  for (const sx of [-1, 1]) {
    for (let k = 0; k < 4; k++) {
      const w = 1.15 - k * 0.04;
      D.add('stone', P(sx * 3.0, 0.32 + 0.55 + k * 1.05, 0), new THREE.Vector3(w, 1.02, 1.25), { quat: q, color: S.tint(stone, rng, 0.07), grounded: true, ...solid });
      if (k % 2 === 0) D.add('glow', P(sx * 3.0, 0.32 + 0.55 + k * 1.05, 0.64), new THREE.Vector3(0.22, 0.6, 0.04), { quat: q, color: rune, grounded: true, ...solid });
    }
  }
  // The arch: wedge stones on a half circle, bigger keystone on top
  const archY = 0.32 + 4.2, archR = 3.0;
  const n = 9;
  for (let i = 0; i < n; i++) {
    const a = (i / (n - 1)) * Math.PI;
    const lx = Math.cos(a) * archR, ly = archY + Math.sin(a) * archR * 0.72;
    const key = i === (n - 1) / 2;
    const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), a - Math.PI / 2);
    D.add('stone', P(lx, ly, 0), new THREE.Vector3(key ? 1.3 : 1.05, key ? 1.4 : 1.1, key ? 1.45 : 1.25), {
      quat: q.clone().multiply(tilt), color: S.tint(stone, rng, 0.07), grounded: true, ...solid,
    });
    if (key) D.add('glow', P(lx, ly, 0.75), new THREE.Vector3(0.45, 0.45, 0.04), { quat: q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 4)), color: rune, grounded: true, ...solid });
  }

  // Swirling portal
  const uniforms = { uTime: { value: 0 }, uA: { value: new THREE.Color(colA) }, uB: { value: new THREE.Color(colB) }, uLocked: { value: 0 } };
  const vortex = new THREE.Mesh(
    new THREE.CircleGeometry(1, 64),
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform float uTime, uLocked;
        uniform vec3 uA, uB;
        varying vec2 vUv;
        ${NOISE}
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          float a = atan(p.y, p.x);
          float sp = uTime * mix(2.2, 0.35, uLocked);
          float sw = a * 3.0 + r * 9.0 - sp;
          float n = pFbm(vec2(cos(sw), sin(sw)) * 1.3 + vec2(r * 4.0 - sp * 0.2, a));
          float spiral = 0.5 + 0.5 * sin(sw + n * 5.0);
          vec3 col = mix(uB * 0.6, uA * 1.6, spiral * spiral);
          col *= 0.55 + 1.4 * smoothstep(1.0, 0.1, r);
          col += uA * smoothstep(0.78, 0.98, r) * 2.4;
          col += vec3(1.0) * smoothstep(0.3, 0.0, r) * 0.9 * (1.0 - uLocked);
          float stars = step(0.985, pHash(floor(vec2(a * 30.0, r * 30.0 - sp * 3.0))));
          col += uA * stars * 2.0;
          float grey = dot(col, vec3(0.3, 0.5, 0.2));
          col = mix(col, vec3(grey * 0.35) + uB * 0.06, uLocked * 0.85);
          float alpha = smoothstep(1.0, 0.94, r) * mix(0.95, 0.85, uLocked);
          gl_FragColor = vec4(col, alpha);
        }`,
    }),
  );
  vortex.scale.set(2.35, 3.05, 1);
  const center = P(0, 0.32 + 3.25, 0);
  vortex.position.copy(center);
  vortex.quaternion.copy(q);
  vortex.renderOrder = 4;
  root.add(vortex);
  // A soft glow on the ground in front
  const glowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(colA).multiplyScalar(0.9), transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false });
  const glow = new THREE.Mesh(new THREE.CircleGeometry(3.4, 40).rotateX(-Math.PI / 2), glowMat);
  glow.position.copy(P(0, 0.4, 1.6));
  root.add(glow);

  // Floating name sign
  const signMat = new THREE.SpriteMaterial({ transparent: true, depthWrite: false, fog: false, toneMapped: false });
  const sign = new THREE.Sprite(signMat);
  sign.scale.set(8.4, 2.1, 1);
  sign.position.copy(P(0, 9.3, 0));
  root.add(sign);

  const m = new THREE.Matrix4().compose(center, q, new THREE.Vector3(1, 1, 1));
  const gate: Gate = {
    dest,
    center,
    inverse: m.clone().invert(),
    locked: false,
    arrival: P(0, 0, 5.5).setY(heightAt(P(0, 0, 5.5).x, P(0, 0, 5.5).z)),
    // Player yaw 0 looks toward -z: face away from the gate (local +z)
    arrivalYaw: yaw + Math.PI,
    setLabel(lines) {
      signMat.map?.dispose();
      signMat.map = labelTexture(lines);
      signMat.needsUpdate = true;
    },
    setLocked(locked) {
      gate.locked = locked;
      uniforms.uLocked.value = locked ? 1 : 0;
      glow.visible = !locked;
    },
    update(t) {
      uniforms.uTime.value = t;
      glowMat.opacity = gate.locked ? 0 : 0.28 + Math.sin(t * 2.3) * 0.08;
    },
  };
  return gate;
}

// ================================================================ the hand shop

function stripeTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const g = c.getContext('2d')!;
  for (let i = 0; i < 8; i++) {
    g.fillStyle = i % 2 ? '#3b1d66' : '#5a2a8a';
    g.fillRect((i * 512) / 8, 0, 512 / 8, 256);
    g.fillStyle = '#d8a83a';
    g.fillRect((i * 512) / 8 - 3, 0, 6, 256);
  }
  // Gold stars embroidered on the cloth
  g.fillStyle = '#ffd77a';
  for (let i = 0; i < 40; i++) {
    const x = Math.random() * 512, y = 40 + Math.random() * 180, r = 3 + Math.random() * 4;
    g.beginPath();
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2, rr = k % 2 ? r * 0.45 : r;
      g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    g.fill();
  }
  // Scalloped trim along the bottom edge
  g.fillStyle = '#d8a83a';
  g.fillRect(0, 236, 512, 20);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

export interface ShopPavilion {
  center: THREE.Vector3;
  /** Pedestal tops where the hand previews float. */
  pedestals: THREE.Vector3[];
  /** Group the hand previews get added to. */
  display: THREE.Group;
  update(t: number): void;
}

/** "The Hand Emporium": a striped pavilion with a hooded shopkeeper and hands on display. Front faces local +z. */
export function buildShop(c: S.Ctx, root: THREE.Object3D, x: number, z: number, yaw: number): ShopPavilion {
  const { D, rng } = c;
  const g = heightAt(x, z);
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
  const P = (lx: number, ly: number, lz: number) => new THREE.Vector3(lx, ly, lz).applyQuaternion(q).add(new THREE.Vector3(x, g, z));
  const solid = { hp: S.SOLID_HP, grounded: true };
  const R = 3.0;
  // Platform and posts
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    D.add('wood', P(Math.cos(a) * R * 0.62, 0.12, Math.sin(a) * R * 0.62), new THREE.Vector3(R * 0.82, 0.3, R * 0.82), {
      quat: q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -a)), color: S.tint(0x7a5638, rng), ...solid,
    });
  }
  const postIds: number[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    postIds.push(D.add('wood', P(Math.cos(a) * R, 1.75, Math.sin(a) * R), new THREE.Vector3(0.24, 3.4, 0.24), { quat: q, color: S.tint(0x5a3a26, rng), ...solid }));
    // Lanterns hanging from each post
    D.add('glow', P(Math.cos(a) * (R - 0.25), 2.75, Math.sin(a) * (R - 0.25)), new THREE.Vector3(0.22, 0.32, 0.22), { quat: q, color: new THREE.Color(2.2, 1.2, 2.4), ...solid });
  }
  // Curved counter facing the square
  for (let i = 0; i < 5; i++) {
    const a = Math.PI * 0.5 + ((i - 2) / 5) * Math.PI * 0.9;
    D.add('wood', P(Math.cos(a) * 1.55, 0.75, Math.sin(a) * 1.55), new THREE.Vector3(1.0, 0.95, 0.45), {
      quat: q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2 - a)), color: S.tint(0x8a5f3c, rng), ...solid,
    });
    D.add('trim', P(Math.cos(a) * 1.55, 1.27, Math.sin(a) * 1.55), new THREE.Vector3(1.08, 0.08, 0.6), {
      quat: q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2 - a)), color: 0xc8a050, ...solid,
    });
  }

  // Striped tent roof with a gold finial
  const cloth = new THREE.MeshStandardMaterial({ map: stripeTexture(), roughness: 0.85, side: THREE.DoubleSide });
  const roofGeo = new THREE.ConeGeometry(R + 0.75, 2.4, 48, 6, true);
  {
    // Sag between the posts and a scalloped hem
    const p = roofGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const vx = p.getX(i), vy = p.getY(i), vz = p.getZ(i);
      const a = Math.atan2(vz, vx);
      const t = (1.2 - vy) / 2.4;
      const sag = Math.abs(Math.sin(a * 3)) * 0.22 * Math.sin(t * Math.PI);
      p.setY(i, vy - sag - (t > 0.99 ? Math.abs(Math.sin(a * 12)) * 0.18 : 0));
    }
    roofGeo.computeVertexNormals();
  }
  const roof = new THREE.Mesh(roofGeo, cloth);
  roof.position.copy(P(0, 4.6, 0));
  roof.castShadow = true;
  root.add(roof);
  const gold = new THREE.MeshStandardMaterial({ color: 0xffc85a, metalness: 1, roughness: 0.25 });
  const finial = new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 12), gold);
  finial.position.copy(P(0, 5.95, 0));
  const spike = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.7, 10), gold);
  spike.position.copy(P(0, 6.45, 0));
  root.add(finial, spike);
  // Pennant
  const flagMat = new THREE.MeshStandardMaterial({ color: 0xff5bd6, emissive: 0x3a0a2a, side: THREE.DoubleSide, roughness: 0.8 });
  const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.35, 8, 1).translate(0.45, 0, 0), flagMat);
  flag.position.copy(P(0, 6.55, 0));
  root.add(flag);

  // The shopkeeper: a hooded figure with glowing eyes
  const keeper = new THREE.Group();
  const robe = new THREE.MeshStandardMaterial({ color: 0x2a1a4a, roughness: 0.9 });
  const robeTrim = new THREE.MeshStandardMaterial({ color: 0xc8a050, metalness: 0.8, roughness: 0.35 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.62, 1.7, 20, 4), robe);
  body.position.y = 0.85;
  const hem = new THREE.Mesh(new THREE.TorusGeometry(0.6, 0.04, 6, 28), robeTrim);
  hem.rotation.x = Math.PI / 2;
  hem.position.y = 0.06;
  const hood = new THREE.Mesh(new THREE.SphereGeometry(0.36, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.62), robe);
  hood.position.y = 1.82;
  hood.scale.set(1, 1.15, 1.08);
  const face = new THREE.Mesh(new THREE.SphereGeometry(0.25, 16, 12), new THREE.MeshBasicMaterial({ color: 0x050208 }));
  face.position.set(0, 1.74, 0.12);
  const eyeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 2.2, 0.6) });
  for (const sx of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), eyeMat);
    eye.position.set(sx * 0.08, 1.77, 0.34);
    keeper.add(eye);
  }
  const mantle = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.5, 0.3, 20), robe);
  mantle.position.y = 1.5;
  const amulet = new THREE.Mesh(new THREE.OctahedronGeometry(0.07), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.2, 3.0, 2.6) }));
  amulet.position.set(0, 1.35, 0.36);
  keeper.add(body, hem, hood, face, mantle, amulet);
  keeper.traverse((o) => (o.castShadow = true));
  keeper.position.copy(P(0, 0.27, -0.5));
  keeper.quaternion.copy(q);
  root.add(keeper);

  // Four pedestals for the hands on display, behind the counter
  const pedestals: THREE.Vector3[] = [];
  const stoneMat = triplanar(new THREE.MeshStandardMaterial({ color: 0xd8d0e0, roughness: 0.6 }), getTextures().stone, 1.4, 0.6);
  for (let i = 0; i < 4; i++) {
    const a = Math.PI * 1.5 + ((i - 1.5) / 4) * Math.PI * 0.95;
    const px = Math.cos(a) * 2.1, pz = Math.sin(a) * 2.1;
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 1.1, 12), stoneMat);
    ped.position.copy(P(px, 0.82, pz));
    ped.castShadow = true;
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.24, 0.1, 12), gold);
    cap.position.copy(P(px, 1.42, pz));
    root.add(ped, cap);
    pedestals.push(P(px, 1.95, pz));
  }
  const display = new THREE.Group();
  root.add(display);

  // Sign
  const signMat = new THREE.SpriteMaterial({ map: labelTexture([{ text: 'The Hand Emporium', size: 88, color: '#ffd77a' }, { text: 'hands · upgrades', size: 52, color: '#e8c8ff' }]), transparent: true, depthWrite: false, fog: false, toneMapped: false });
  const sign = new THREE.Sprite(signMat);
  sign.scale.set(6.4, 1.6, 1);
  sign.position.copy(P(0, 7.6, 0));
  root.add(sign);

  const flagPos = flag.geometry.getAttribute('position') as THREE.BufferAttribute;
  const flagX = Float32Array.from({ length: flagPos.count }, (_, i) => flagPos.getX(i));
  return {
    center: P(0, 0, 0),
    pedestals,
    display,
    update(t) {
      keeper.position.y = g + 0.27 + Math.sin(t * 1.6) * 0.03;
      keeper.rotation.y = yaw + Math.sin(t * 0.4) * 0.25;
      amulet.rotation.y = t * 2;
      for (let i = 0; i < flagPos.count; i++) flagPos.setZ(i, Math.sin(t * 5 + flagX[i] * 6) * 0.12 * flagX[i]);
      flagPos.needsUpdate = true;
      flag.rotation.y = yaw + Math.sin(t * 0.7) * 0.3;
    },
  };
}
