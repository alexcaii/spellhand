import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { VignetteShader } from 'three/examples/jsm/shaders/VignetteShader.js';
import './style.css';
import { shards, warmupObjects } from './fxkit';
import { createWorld } from './world';
import { heightAt, WORLD_R, WATER_LEVEL } from './terrain';
import { ParticleSystem } from './particles';
import { EnemySystem, type Enemy, type EnemyKind } from './enemies';
import { SpellSystem, SPELLS } from './spells';
import { HandTracker } from './hands';
import type { Gesture } from './gestures';
import { Hud, GESTURE_COLOR, type SpellId } from './hud';
import { sfx, unlockAudio, audioContext } from './sfx';
import { music } from './music';
import { Player } from './player';
import { RuneRecognizer, RuneOverlay, pathLength, type Pt } from './runes';
import { GroundTarget, TARGET } from './target';
import { windUniforms } from './grass';
import { FireSystem } from './fire';
import { ELEMENTS, ELEMENT_INFO, BOLT_COOLDOWN, STRIKE_COOLDOWN, SHAPE_GLYPH, elementsForShape, type Element, type RuneShape } from './elements';
import type { DamageType } from './enemies';
import { QUALITY, QUALITY_LEVELS, QUALITY_PREFS, FpsWatch, loadQualityPref, saveQualityPref, autoStartLevel, type QualityLevel, type QualityPref } from './quality';

// ---------------------------------------------------------------- renderer & world
let qualityPref: QualityPref = loadQualityPref();
let qualityLevel: QualityLevel = qualityPref === 'auto' ? autoStartLevel() : qualityPref;
const fpsWatch = new FpsWatch();
const canvas = document.getElementById('game') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, QUALITY[qualityLevel].pixelRatio));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;

const particles = new ParticleSystem(12000); // glowing: sparks, flames, magic
const smoke = new ParticleSystem(6000, 'alpha'); // soft: smoke, dust, steam, water spray
const world = createWorld(particles, smoke, QUALITY[qualityLevel]);
const { scene, terrain, destructibles: D } = world;
const flames = new ParticleSystem(5000, 'flame'); // real-looking fire (emits with flame: true)
particles.flames = flames;
scene.add(particles.points, smoke.points, flames.points);
shards.init(scene);
// Light the world with the sky itself (soft ambient light + reflections on shiny things)
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(world.envScene, 0.02).texture;
scene.environmentIntensity = 0.9;

const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.1, 1200);
{
  // Compile the spell-effect shaders now rather than mid-fight
  const warm = warmupObjects();
  scene.add(...warm);
  renderer.compile(scene, camera);
  scene.remove(...warm);
}
camera.rotation.order = 'YXZ';
const player = new Player(world.start);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.75, 0.5, 1.3);
bloom.enabled = QUALITY[qualityLevel].bloom;
composer.addPass(bloom);
composer.addPass(new OutputPass());
const vignette = new ShaderPass(VignetteShader);
vignette.uniforms.offset.value = 0.95;
vignette.uniforms.darkness.value = 1.05;
composer.addPass(vignette);

const enemies = new EnemySystem(scene, particles, smoke);
const spells = new SpellSystem(scene, particles, smoke, enemies, terrain, D);
const hud = new Hud();
const tracker = new HandTracker(document.getElementById('camVideo') as HTMLVideoElement, document.getElementById('camOverlay') as HTMLCanvasElement);
const runes = new RuneRecognizer();
const runeOverlay = new RuneOverlay(document.getElementById('runes') as HTMLCanvasElement);
const groundTarget = new GroundTarget(scene);
const fire = new FireSystem(scene, terrain, D, particles, world.grass, smoke);
spells.onIgnite = (at, r) => fire.ignite(at, r);
spells.onExtinguish = (at, r) => fire.extinguish(at, r);
spells.onFan = (at, dir, r) => fire.fan(at, dir, r);
spells.isBurning = (x, z) => fire.burningAt(x, z);
spells.onImpact = (at, r) => {
  windUniforms.uBlast.value.set(at.x, at.y, at.z, 1);
  windUniforms.uBlastR.value = r * 2.5 + 3;
};
let burnFlashCd = 0;

// The glowing "hand orb" that floats where you aim; spells launch from it.
const handOrbMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2, 2, 2.4), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false });
const handOrb = new THREE.Mesh(new THREE.IcosahedronGeometry(0.06, 2), handOrbMat);
scene.add(handOrb);

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h);
  composer.setSize(w, h);
  bloom.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  const ps = (renderer.getPixelRatio() * h) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
  particles.setScale(ps);
  smoke.setScale(ps);
  flames.setScale(ps);
  runeOverlay.resize();
}
addEventListener('resize', resize);
resize();

// ---------------------------------------------------------------- music
/** Browsers only allow sound after the first click/key press, so the music starts then. */
function startAudio() {
  unlockAudio();
  music.start(audioContext());
}
addEventListener('pointerdown', startAudio, { once: true });
addEventListener('keydown', startAudio, { once: true });
const btnMusic = document.getElementById('btnMusic') as HTMLButtonElement;
function updateMusicButton() {
  btnMusic.textContent = music.enabled ? '🎵 Music: On' : '🔇 Music: Off';
  btnMusic.classList.toggle('on', music.enabled);
}
btnMusic.addEventListener('click', () => {
  startAudio();
  music.setEnabled(!music.enabled);
  updateMusicButton();
});
updateMusicButton();
/** Danger level for the music: rises with kills, hits and round starts, fades over time. */
let combatHeat = 0;
const musicProbe = new THREE.Vector3();

// ---------------------------------------------------------------- graphics quality
function applyQuality(level: QualityLevel) {
  qualityLevel = level;
  const q = QUALITY[level];
  const pr = Math.min(devicePixelRatio, q.pixelRatio);
  renderer.setPixelRatio(pr);
  composer.setPixelRatio(pr);
  bloom.enabled = q.bloom;
  world.grass.setPatches(q.grass);
  world.decor.setDensity(q.decor);
  world.ambientFx = q.ambientFx;
  const sh = world.sun.shadow;
  if (sh.mapSize.x !== q.shadowMap) {
    sh.mapSize.set(q.shadowMap, q.shadowMap);
    sh.map?.dispose();
    sh.map = null;
  }
  resize();
  fpsWatch.reset();
  updateQualityButtons();
}
function setQualityPref(p: QualityPref) {
  qualityPref = p;
  saveQualityPref(p);
  applyQuality(p === 'auto' ? autoStartLevel() : p);
}
const qualityName = () => (qualityPref === 'auto' ? `Auto (${QUALITY[qualityLevel].label})` : QUALITY[qualityLevel].label);
const qualityButtons = [...document.querySelectorAll<HTMLButtonElement>('#quality button[data-q]')];
function updateQualityButtons() {
  for (const b of qualityButtons) {
    b.classList.toggle('on', b.dataset.q === qualityPref);
    if (b.dataset.q === 'auto') b.textContent = qualityPref === 'auto' ? `Auto · ${QUALITY[qualityLevel].label}` : 'Auto';
  }
}
for (const b of qualityButtons) b.addEventListener('click', () => setQualityPref(b.dataset.q as QualityPref));
updateQualityButtons();

// ---------------------------------------------------------------- input
const keys = new Set<string>();
const mouse = { x: 0.5, y: 0.5, left: false, right: false, middle: false, drag: 0 };
const pen = { x: 0.5, y: 0.5 }; // virtual pen while drawing with a locked mouse
let mouseMode = false;
let locked = false;
let peacePulse = 0;

addEventListener('keydown', (e) => {
  keys.add(e.code);
  if (e.code === 'Space') e.preventDefault();
  if (e.code === 'KeyF') peacePulse = 0.12;
  const n = ['Digit1', 'Digit2', 'Digit3', 'Digit4'].indexOf(e.code);
  if (n >= 0) setElement(ELEMENTS[n]);
  if (e.code === 'Tab') { e.preventDefault(); cycleElement(1); }
  if (e.code === 'KeyM') {
    music.setEnabled(!music.enabled);
    updateMusicButton();
    hud.toast(music.enabled ? '🎵 Music on' : '🔇 Music off', true);
  }
  if (e.code === 'KeyG') {
    setQualityPref(QUALITY_PREFS[(QUALITY_PREFS.indexOf(qualityPref) + 1) % QUALITY_PREFS.length]);
    hud.toast(`🎨 Graphics: ${qualityName()} · ${Math.round(fpsWatch.fps)} fps`, true);
  }
  if (e.code === 'KeyC' && tracker.ready && tracker.present) {
    tracker.setNeutral();
    hud.toast('✋ Hand centre set', true);
  }
});
addEventListener('wheel', (e) => {
  if (state === 'playing') cycleElement(e.deltaY > 0 ? 1 : -1);
}, { passive: true });
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());
document.addEventListener('pointerlockchange', () => {
  locked = document.pointerLockElement === canvas;
  if (!locked) mouse.left = mouse.right = mouse.middle = false;
});
addEventListener('pointermove', (e) => {
  if (locked) {
    if (mouse.right) {
      pen.x = THREE.MathUtils.clamp(pen.x + e.movementX / innerWidth, 0, 1);
      pen.y = THREE.MathUtils.clamp(pen.y + e.movementY / innerHeight, 0, 1);
      mouse.drag += Math.hypot(e.movementX, e.movementY);
    } else if (state === 'playing') {
      player.yaw -= e.movementX * 0.0022;
      player.pitch = THREE.MathUtils.clamp(player.pitch - e.movementY * 0.0022, -1.2, 1.2);
    }
  } else {
    if (mouse.right) mouse.drag += Math.hypot(e.clientX / innerWidth - mouse.x, e.clientY / innerHeight - mouse.y) * innerWidth;
    mouse.x = e.clientX / innerWidth;
    mouse.y = e.clientY / innerHeight;
  }
});
/** Mouse-look needs pointer lock; if the browser refuses, the game still works with a normal cursor. */
let lockFailed = false;
function requestLock() {
  if (lockFailed || locked) return;
  try {
    Promise.resolve(canvas.requestPointerLock() as unknown).catch(() => (lockFailed = true));
  } catch {
    lockFailed = true;
  }
}
document.addEventListener('pointerlockerror', () => (lockFailed = true));

canvas.addEventListener('pointerdown', (e) => {
  if (mouseMode && !locked && state === 'playing' && e.button === 0) requestLock();
  if (!locked) {
    mouse.x = e.clientX / innerWidth;
    mouse.y = e.clientY / innerHeight;
  }
  if (e.button === 0) mouse.left = true;
  if (e.button === 1) { mouse.middle = true; e.preventDefault(); }
  if (e.button === 2) {
    mouse.right = true;
    mouse.drag = 0;
    pen.x = locked ? 0.5 : mouse.x;
    pen.y = locked ? 0.5 : mouse.y;
  }
});
addEventListener('pointerup', (e) => {
  if (e.button === 0) mouse.left = false;
  if (e.button === 1) mouse.middle = false;
  if (e.button === 2) mouse.right = false;
});
addEventListener('contextmenu', (e) => e.preventDefault());

// ---------------------------------------------------------------- game state
type State = 'menu' | 'playing' | 'over';
let state: State = 'menu';
/** Player health: max, and regeneration after a few seconds without taking damage. */
const HEALTH = { max: 200, regenDelay: 4, regenPerSec: 8 };
let lastHurtAt = -99;
let hp = HEALTH.max, score = 0, spawnTimer = 3;
/** Rounds: kill enough monsters to move on. Each round adds a new kind of monster. Tweak freely. */
const ROUNDS: { kinds: Partial<Record<EnemyKind, number>>; goal: number; population: number; title: string; tip: string }[] = [
  { kinds: { blob: 1 }, goal: 8, population: 10, title: 'Gloomlings', tip: 'They wander the island. Get close and they chase you.' },
  { kinds: { blob: 0.5, wisp: 0.5 }, goal: 12, population: 13, title: 'Wisps join in', tip: 'Fast floating spirits that see you from further away.' },
  { kinds: { blob: 0.4, wisp: 0.35, brute: 0.25 }, goal: 15, population: 15, title: 'Brutes arrive', tip: 'Big, tough, and they smash through houses.' },
];
/** Monsters appear at least this far from you, so you can practise in peace. */
const SPAWN_MIN_DIST = 26;
let round = 0, roundKills = 0, roundBreak = 0, won = false;
let shake = 0, restartHold = 0, elapsed = 0, crumbleCd = 0;
let prevGesture: Gesture = 'none';
let wasUsingHand = false;
let charging = false, charge = 0;
let drawing = false;
let stroke: Pt[] = [];
const cd: Record<SpellId, number> = { bolt: 0, strike: 0, orb: 0, runeA: 0, runeB: 0 };
const CD_MAX: Record<SpellId, number> = {
  bolt: SPELLS.bolt.cooldown, strike: 1, orb: SPELLS.orb.cooldown, runeA: 1, runeB: 1,
};
const aim = new THREE.Vector2(0.5, 0.5);

// ---------------------------------------------------------------- elements
let element: Element = 'fire';
let elementSwitchCd = 0;
function setElement(el: Element) {
  if (el === element) return;
  element = el;
  charging = false;
  charge = 0;
  hud.setElement(el);
  hud.toast(`${ELEMENT_INFO[el].icon} ${ELEMENT_INFO[el].name}`, true);
  sfx.element();
  particles.emit(handOrb.position, { count: 24, color: ELEMENT_INFO[el].color, intensity: 2, speed: 2, life: 0.5, size: 0.08 });
}
function cycleElement(dir: number) {
  setElement(ELEMENTS[(ELEMENTS.indexOf(element) + dir + ELEMENTS.length) % ELEMENTS.length]);
}

/** Hand/mouse steering feel. Tweak to taste. */
const TURN = {
  deadZone: 0.14, // hand within ±14% of screen centre = no turning
  mouseDeadZone: 0.32, // free (unlocked) mouse cursor turns only near the edges
  curve: 1.5, // >1 = gentle start, faster near the edge
  maxSpeed: 1.3, // × the player's base turn rate (2 rad/s)
  smoothing: 6, // how quickly turning speed follows your hand
};
let steer = 0;

function startGame() {
  state = 'playing';
  hp = HEALTH.max; score = 0; lastHurtAt = -99; spawnTimer = 3;
  round = 0; roundKills = 0; roundBreak = 0; won = false;
  kills = 0; combo = 0;
  hud.setKills(0);
  charging = false; charge = 0; drawing = false; stroke = [];
  for (const k of Object.keys(cd) as SpellId[]) cd[k] = 0;
  enemies.clear();
  spells.clear();
  player.reset(world.start);
  hud.hideMenu();
  hud.hideGameOver();
  hud.setHp(hp, HEALTH.max);
  hud.setScore(0);
  startRound(0, false);
  if (mouseMode) requestLock();
}

function gameOver() {
  state = 'over';
  restartHold = 0;
  document.exitPointerLock();
  hud.showGameOver(score, round + 1, D.destroyedCount, tracker.ready, won);
}

// ---------------------------------------------------------------- kill feedback
let kills = 0, combo = 0, lastKillAt = -99, hitStop = 0, hitSoundCd = 0;
const KILL_COLOR: Record<DamageType, string> = {
  fire: '#ffb04a', ice: '#bff0ff', water: '#7cc8ff', wind: '#d8ffe8', lightning: '#cfe0ff', physical: '#ffd77a',
};
enemies.onKill = (e, type) => {
  combatHeat = Math.min(1, combatHeat + 0.12);
  combo = elapsed - lastKillAt < 2.5 ? combo + 1 : 1;
  lastKillAt = elapsed;
  const points = e.stats.score * Math.min(combo, 5);
  score += points;
  kills++;
  hud.setScore(score);
  hud.setKills(kills);
  if (state === 'playing' && roundBreak <= 0) {
    roundKills++;
    hud.setRound(round + 1, ROUNDS.length, roundKills, ROUNDS[round].goal);
    if (roundKills >= ROUNDS[round].goal) roundCleared();
  }
  // Where on screen did it die?
  const p = e.center.clone().project(camera);
  if (p.z < 1) hud.killPopup((p.x * 0.5 + 0.5) * innerWidth, (-p.y * 0.5 + 0.5) * innerHeight, `+${points}`, KILL_COLOR[e.diedFrozen ? 'ice' : type], e.kind === 'brute');
  if (combo >= 2) hud.combo(combo);
  hud.killMarker();
  // A tiny freeze-frame makes every kill feel weighty (longer for big ones)
  hitStop = e.kind === 'brute' ? 0.12 : 0.06;
  shake = Math.max(shake, e.kind === 'brute' ? 0.45 : 0.18);
  sfx.kill(combo);
};
enemies.onHit = () => {
  hud.hitMarker();
  if (hitSoundCd <= 0) {
    sfx.hit();
    hitSoundCd = 0.06;
  }
};
enemies.onNotice = () => {
  if (noticeSoundCd <= 0) {
    sfx.notice();
    noticeSoundCd = 0.4;
  }
};
let noticeSoundCd = 0;
enemies.onSmash = (e) => {
  const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(e.group.quaternion);
  D.damageSphere(e.center.clone().addScaledVector(fwd, e.radius + 0.6), 1.6, 2.5, 5);
};
spells.onShake = (s) => (shake = Math.max(shake, s));
D.onDestroy = () => {
  if (state === 'playing') {
    score += 1;
    hud.setScore(score);
  }
  hud.setRubble(D.destroyedCount);
  if (crumbleCd <= 0) {
    sfx.crumble();
    crumbleCd = 0.08;
  }
};

function onEnemyReach(e: Enemy) {
  if (state !== 'playing') return;
  hp -= e.stats.damage;
  lastHurtAt = elapsed;
  shake = Math.max(shake, 0.5);
  hud.setHp(hp, HEALTH.max);
  hud.hurt();
  sfx.hurt();
  combatHeat = Math.min(1, combatHeat + 0.35);
  if (hp <= 0) gameOver();
}

const spawnProbe = new THREE.Vector3();
/** A free spot on dry land, well away from the player (or out of the portal, if that's far enough away). */
function spawnPoint(): THREE.Vector3 | null {
  if (Math.random() < 0.25 && world.portal.distanceTo(player.pos) > SPAWN_MIN_DIST) {
    const p = new THREE.Vector3(world.portal.x + (Math.random() - 0.5) * 4, 0, world.portal.z + Math.random() * 1.5);
    p.y = heightAt(p.x, p.z);
    return p;
  }
  for (let i = 0; i < 30; i++) {
    const p = world.randomGroundPoint();
    if (Math.hypot(p.x - player.pos.x, p.z - player.pos.z) < SPAWN_MIN_DIST) continue;
    if (p.y < WATER_LEVEL + 0.3 || Math.hypot(p.x, p.z) > WORLD_R - 6) continue;
    spawnProbe.set(p.x, p.y, p.z);
    if (D.collideCircle(spawnProbe, 1.2, p.y, p.y + 2)) continue;
    return p;
  }
  return null;
}

function pickKind(): EnemyKind {
  const kinds = Object.entries(ROUNDS[round].kinds) as [EnemyKind, number][];
  let r = Math.random() * kinds.reduce((t, [, w]) => t + w, 0);
  for (const [k, w] of kinds) if ((r -= w) <= 0) return k;
  return kinds[0][0];
}

function spawnOne(kind = pickKind()) {
  const pos = spawnPoint();
  if (pos) enemies.spawn(kind, pos, 1 + round * 0.06);
}

function startRound(r: number, announce = true) {
  round = r;
  roundKills = 0;
  roundBreak = 0;
  const R = ROUNDS[r];
  hud.setRound(r + 1, ROUNDS.length, 0, R.goal);
  hud.toast(`Round ${r + 1}: ${R.title} · defeat ${R.goal}`, false, 3.2);
  setTimeout(() => state === 'playing' && round === r && hud.toast(R.tip, true, 3.5), 3300);
  // Fill the island up, introducing the new kind first
  const newKinds = Object.keys(R.kinds).filter((k) => r === 0 || !(k in ROUNDS[r - 1].kinds)) as EnemyKind[];
  const want = R.population - enemies.list.length;
  for (let i = 0; i < want; i++) spawnOne(i < 4 && newKinds.length ? newKinds[i % newKinds.length] : undefined);
  if (announce) combatHeat = Math.min(1, combatHeat + 0.3);
  spawnTimer = 3;
}

function roundCleared() {
  if (round >= ROUNDS.length - 1) {
    won = true;
    hud.toast('🏆 You saved the isle!', false, 3);
    sfx.fanfare();
    setTimeout(() => state === 'playing' && gameOver(), 1800);
    return;
  }
  roundBreak = 5;
  hp = HEALTH.max; // a breather: full health between rounds
  hud.setHp(hp, HEALTH.max);
  hud.toast(`Round ${round + 1} cleared! ❤️ Health restored`, false, 3);
  sfx.fanfare();
}

function spawnTick(dt: number) {
  if (won) return;
  if (roundBreak > 0) {
    roundBreak -= dt;
    if (roundBreak <= 0) startRound(round + 1);
    return;
  }
  // Keep the island stocked so there's always something to hunt
  spawnTimer -= dt;
  if (spawnTimer > 0) return;
  spawnTimer = 2.5 + Math.random() * 2;
  if (enemies.list.length < ROUNDS[round].population) spawnOne();
}

// ---------------------------------------------------------------- aiming
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const tmp = new THREE.Vector3();
interface AimInfo { point: THREE.Vector3; enemy: Enemy | null }

/** Turn a screen position (0..1) into a 3D target: enemy (with soft aim assist), building, or ground. */
function aimAt(ax: number, ay: number): AimInfo {
  ndc.set(ax * 2 - 1, -(ay * 2 - 1));
  raycaster.setFromCamera(ndc, camera);
  let enemy: Enemy | null = null;
  let best = 0.14;
  for (const e of enemies.list) {
    tmp.copy(e.center).project(camera);
    if (tmp.z > 1) continue;
    const d = Math.hypot((tmp.x - ndc.x) * camera.aspect, tmp.y - ndc.y);
    if (d < best) { best = d; enemy = e; }
  }
  if (enemy) return { point: enemy.center.clone(), enemy };
  const ray = raycaster.ray;
  const tGround = terrain.rayMarch(ray.origin, ray.direction, 140);
  const hit = D.raycast(ray.origin, ray.direction, tGround ?? 140);
  const t = hit ? hit.t : tGround;
  return { point: t !== null ? ray.at(t, new THREE.Vector3()) : ray.at(90, new THREE.Vector3()), enemy: null };
}

// ---------------------------------------------------------------- casting
function updateCasting(g: Gesture, usingHand: boolean, dt: number, info: AimInfo) {
  if (wasUsingHand && !usingHand) { charging = false; charge = 0; }

  if (g === 'point' && cd.bolt <= 0) {
    spells.castBolt(handOrb.position, info.point, info.enemy, element);
    cd.bolt = CD_MAX.bolt = BOLT_COOLDOWN[element];
  }
  // Three fingers: next element
  if (g === 'three' && prevGesture !== 'three' && elementSwitchCd <= 0) {
    cycleElement(1);
    elementSwitchCd = 0.7;
  }
  if (g === 'peace' && prevGesture !== 'peace' && cd.strike <= 0) castStrike();
  if (g === 'fist' && cd.orb <= 0) {
    charging = true;
    charge = Math.min(1, charge + dt / SPELLS.orb.chargeTime);
    const from = tmp.copy(handOrb.position).add(new THREE.Vector3((Math.random() - 0.5) * 1.2, (Math.random() - 0.5) * 1.2, (Math.random() - 0.5) * 1.2));
    particles.emit(from, { count: 1, color: ELEMENT_INFO[element].color, intensity: 2.5, speed: 3, dir: handOrb.position.clone().sub(from).normalize(), spread: 0.05, life: 0.3, size: 0.06 });
  } else if (charging) {
    if (charge > 0.2) {
      spells.castOrb(handOrb.position, info.point, info.enemy, charge, element);
      cd.orb = CD_MAX.orb;
    }
    charging = false;
    charge = 0;
  }
  prevGesture = g;
  wasUsingHand = usingHand;
}

/** Called when the pen lifts: a tiny mouse flick is a quick Lightning, otherwise read the rune. */
function castStrike() {
  spells.castStrike(element, groundTarget.strikePoint, groundTarget.enemy);
  cd.strike = CD_MAX.strike = STRIKE_COOLDOWN[element];
  hud.flashSpell('strike');
}

/** Called when the pen lifts: a tiny mouse flick is a quick strike, otherwise read the rune. */
function finishStroke(fromHand: boolean) {
  const px = stroke.map((p) => ({ x: p.x * innerWidth, y: p.y * innerHeight }));
  const len = pathLength(px);
  if (!fromHand && mouse.drag < 18) {
    if (cd.strike <= 0) castStrike();
    return;
  }
  if (px.length < 6 || len < 90) {
    runeOverlay.release(stroke, false);
    return;
  }
  const result = runes.recognize(px);
  if (result.score < 0.78) {
    runeOverlay.release(stroke, false);
    hud.toast('The rune fizzles…', true);
    sfx.fizzle();
    return;
  }
  const shape = result.name as RuneShape;
  const info = ELEMENT_INFO[element];
  const idx = info.runes.findIndex((r) => r.shape === shape);
  if (idx < 0) {
    // Right shape, wrong element: tell the player where it belongs
    runeOverlay.release(stroke, false);
    const owners = elementsForShape(shape).map((el) => `${ELEMENT_INFO[el].icon} ${ELEMENT_INFO[el].name}`).join(' / ');
    hud.toast(`${SHAPE_GLYPH[shape]} is a ${owners} rune`, true);
    sfx.fizzle();
    return;
  }
  const rune = info.runes[idx];
  const slot: SpellId = idx === 0 ? 'runeA' : 'runeB';
  if (cd[slot] > 0) {
    runeOverlay.release(stroke, false);
    hud.toast(`${rune.name} is recharging`, true);
    return;
  }
  runeOverlay.release(stroke, true);
  sfx.rune();
  hud.flashSpell(slot);
  hud.toast(`${SHAPE_GLYPH[shape]} ${rune.name}`, true);
  // Lands on the ground circle (frozen in place while you drew)
  spells.castRune(rune.spell, player.pos, handOrb.position.clone(), groundTarget.point, groundTarget.strikePoint, groundTarget.enemy);
  cd[slot] = CD_MAX[slot] = rune.cooldown;
}

// ---------------------------------------------------------------- ambient life
function ambient(dt: number) {
  if (Math.random() < dt * 18) {
    const p = tmp.set(player.pos.x + (Math.random() - 0.5) * 50, 0, player.pos.z + (Math.random() - 0.5) * 50);
    p.y = heightAt(p.x, p.z) + 0.5 + Math.random() * 2;
    particles.emit(p, { count: 1, color: 0xfff27a, color2: 0x9cff8a, intensity: 2.2, speed: 0.35, life: 4, size: 0.12, drag: 0 });
  }
  for (let i = 0; i < 2; i++) {
    const a = Math.random() * Math.PI * 2;
    const p = world.portal.clone().add(new THREE.Vector3(Math.cos(a) * 2.8, Math.sin(a) * 2.8, 0.1));
    particles.emit(p, { count: 1, color: 0xff7ae0, color2: 0x9b5bff, intensity: 2.5, speed: 2, dir: world.portal.clone().sub(p).normalize(), spread: 0.2, life: 0.9, size: 0.18, drag: 0.5 });
  }
}

// ---------------------------------------------------------------- main loop
const clock = new THREE.Clock();
const eye = new THREE.Vector3();

function frame() {
  requestAnimationFrame(frame);
  step();
}

/** One game tick: input, simulation, rendering. */
function step() {
  const rawDt = clock.getDelta();
  const realDt = Math.min(rawDt, 1 / 20);
  // Auto quality: if the game has been running slowly for a few seconds, step the graphics down
  if (fpsWatch.sample(rawDt, qualityPref === 'auto' && state === 'playing' && !document.hidden) && qualityLevel !== 'low') {
    applyQuality(QUALITY_LEVELS[QUALITY_LEVELS.indexOf(qualityLevel) - 1]);
    hud.toast(`🎨 Graphics lowered to ${QUALITY[qualityLevel].label} for smoother play (G to change)`, true);
  }
  hitStop = Math.max(0, hitStop - realDt);
  hitSoundCd -= realDt;
  noticeSoundCd -= realDt;
  const dt = hitStop > 0 ? realDt * 0.08 : realDt;
  elapsed += dt;
  crumbleCd -= dt;
  for (const k of Object.keys(cd) as SpellId[]) cd[k] = Math.max(0, cd[k] - dt);
  elementSwitchCd -= dt;

  if (tracker.ready) tracker.update(performance.now());
  const usingHand = tracker.ready && tracker.present;
  let gesture: Gesture;
  let penPt: Pt;
  if (usingHand) {
    gesture = tracker.gesture;
    const k = 1 - Math.exp(-dt * 16);
    aim.x += (tracker.aim.x - aim.x) * k;
    aim.y += (tracker.aim.y - aim.y) * k;
    penPt = tracker.pen;
  } else {
    gesture = keys.has('KeyR') || mouse.middle ? 'fist' : peacePulse > 0 ? 'peace' : mouse.right ? 'pinch' : mouse.left ? 'point' : 'open';
    if (locked) aim.set(0.5, 0.5);
    else aim.set(mouse.x, mouse.y);
    penPt = locked ? pen : { x: mouse.x, y: mouse.y };
  }
  peacePulse = Math.max(0, peacePulse - dt);

  // Rune drawing (pinch in the air, or right-drag with the mouse)
  if (gesture === 'pinch' && state === 'playing') {
    if (!drawing) { drawing = true; stroke = []; }
    const last = stroke[stroke.length - 1];
    if (!last || Math.hypot(penPt.x - last.x, penPt.y - last.y) > 0.003) stroke.push({ x: penPt.x, y: penPt.y });
  } else if (drawing) {
    drawing = false;
    finishStroke(usingHand);
    stroke = [];
  }

  // Movement
  if (state === 'playing') {
    const k = (c: string) => (keys.has(c) ? 1 : 0);
    let turn = k('KeyQ') + k('ArrowLeft') - k('KeyE') - k('ArrowRight');
    // Hand steering: the middle of the screen is a calm "dead zone" for aiming. Past it, turning
    // ramps up smoothly the further your hand goes, so small wobbles never spin the camera.
    let target = 0;
    if (!locked && !drawing) {
      const dx = aim.x - 0.5;
      const dead = usingHand ? TURN.deadZone : TURN.mouseDeadZone;
      const over = Math.max(0, Math.abs(dx) - dead) / (0.5 - dead);
      target = -Math.sign(dx) * Math.pow(Math.min(1, over), TURN.curve) * TURN.maxSpeed;
    }
    steer += (target - steer) * (1 - Math.exp(-dt * TURN.smoothing));
    turn += steer;
    player.update(dt, { forward: k('KeyW') + k('ArrowUp') - k('KeyS') - k('ArrowDown'), strafe: k('KeyD') - k('KeyA'), turn, sprint: keys.has('ShiftLeft') || keys.has('ShiftRight'), jump: keys.has('Space') }, D);
    // Hand height mostly picks the target distance (see GroundTarget), so the camera only tilts a little
    if (!locked) player.pitch += (-0.05 + (0.5 - aim.y) * 0.16 - player.pitch) * (1 - Math.exp(-dt * 3));
  } else {
    player.yaw = Math.sin(elapsed * 0.1) * 0.25;
  }

  shake = Math.max(0, shake - dt * 1.6);
  player.eye(eye);
  camera.position.set(eye.x + (Math.random() - 0.5) * shake * 0.35, eye.y + (Math.random() - 0.5) * shake * 0.35, eye.z + (Math.random() - 0.5) * shake * 0.35);
  camera.rotation.set(player.pitch, player.yaw, 0);
  camera.updateMatrixWorld();

  const info = aimAt(aim.x, aim.y);
  // Ground target circle: frozen while drawing a rune so the spell lands where you chose
  if (!drawing && state === 'playing') {
    const ray = raycaster.ray;
    let mode: Parameters<GroundTarget['update']>[2];
    if (usingHand) mode = { hand: true, aimY: aim.y };
    else {
      const t = terrain.rayMarch(ray.origin, ray.direction, TARGET.far * 2);
      mode = { hand: false, groundDist: t === null ? null : t * Math.hypot(ray.direction.x, ray.direction.z) };
    }
    groundTarget.update(player.pos, ray.direction, mode, enemies.list, D);
  }
  groundTarget.draw(elapsed, drawing ? 'locked' : gesture === 'peace' ? 'armed' : 'idle', state === 'playing');
  handOrb.position.copy(raycaster.ray.at(1.6, tmp));
  handOrb.scale.setScalar(1 + charge * 1.8);
  const orbColor = charging || gesture === 'point' || gesture === 'open' ? ELEMENT_INFO[element].css : GESTURE_COLOR[gesture];
  handOrbMat.color.set(orbColor).multiplyScalar(1.1 + charge * 1.5);
  if (Math.random() < 0.5) particles.emit(handOrb.position, { count: 1, color: GESTURE_COLOR[gesture], intensity: 2, speed: 0.2, life: 0.4, size: 0.03 + charge * 0.08, gravity: -0.5 });

  if (state === 'playing') {
    if (hp < HEALTH.max && elapsed - lastHurtAt > HEALTH.regenDelay) {
      hp = Math.min(HEALTH.max, hp + HEALTH.regenPerSec * dt);
      hud.setHp(hp, HEALTH.max);
    }
    if (!drawing) updateCasting(gesture, usingHand, dt, info);
    spawnTick(dt);
    enemies.update(dt, player.pos, onEnemyReach, (p, r) => D.collideCircle(p, r, p.y + 0.2, p.y + 1.6));
  } else if (state === 'over') {
    restartHold = usingHand && gesture === 'open' ? restartHold + dt : 0;
    hud.setRestartProgress(restartHold / 1.5);
    if (restartHold > 1.5) startGame();
  }

  // Wind, grass bending around the player, explosion shockwaves fading out
  windUniforms.uTime.value = elapsed;
  windUniforms.uPlayer.value.copy(player.pos);
  windUniforms.uBlast.value.w *= Math.exp(-dt * 1.8);
  const tor = spells.tornadoInfo();
  windUniforms.uTornado.value.set(tor?.pos.x ?? 0, tor?.pos.y ?? -999, tor?.pos.z ?? 0, tor?.strength ?? 0);
  const gust = spells.gust;
  windUniforms.uGust.value.set(gust?.pos.x ?? 0, 0, gust?.pos.z ?? 0, gust?.strength ?? 0);
  if (gust) {
    windUniforms.uGustDir.value.set(gust.dir.x, gust.dir.z);
    windUniforms.uGustR.value = gust.r;
  }
  burnFlashCd -= dt;
  fire.update(dt, enemies, player.pos, (dmg) => {
    if (state !== 'playing') return;
    hp -= dmg;
    lastHurtAt = elapsed;
    hud.setHp(hp, HEALTH.max);
    if (burnFlashCd <= 0) {
      hud.hurt();
      hud.toast('🔥 You are burning!', true);
      burnFlashCd = 1.2;
    }
    if (hp <= 0) gameOver();
  });

  // Music follows the danger: monsters close by plus recent fighting
  combatHeat = Math.max(0, combatHeat - realDt * 0.06);
  let near = 0;
  for (const e of enemies.list) if (e.chasing && musicProbe.copy(e.group.position).distanceToSquared(player.pos) < 28 * 28) near++;
  music.update(realDt, state === 'menu' ? 'menu' : state === 'over' ? 'over' : 'play', near / 5 + combatHeat);

  spells.eye.copy(camera.position);
  spells.update(dt);
  shards.update(dt);
  D.update(dt);
  particles.update(dt);
  flames.update(dt);
  smoke.update(dt);
  world.update(elapsed, dt, player.pos);
  ambient(dt);
  runeOverlay.render(dt, drawing ? stroke : null);

  const active: SpellId | null = drawing ? null : charging ? 'orb' : gesture === 'point' ? 'bolt' : gesture === 'peace' ? 'strike' : null;
  hud.setActive(state === 'playing' ? active : null);
  hud.setCooldowns(Object.fromEntries((Object.keys(cd) as SpellId[]).map((k) => [k, cd[k] / CD_MAX[k]])) as Record<SpellId, number>);
  hud.setGesture(gesture, usingHand, tracker.ready);
  hud.setReticle(aim.x * innerWidth, aim.y * innerHeight, !!info.enemy, charge, orbColor, !drawing);
  hud.showLockHint(state === 'playing' && mouseMode && !locked && !lockFailed);

  composer.render();
}
requestAnimationFrame(frame);

// Handy in the browser console while developing: window.spellhand.enemies.list, etc.
if (import.meta.env.DEV) Object.assign(window, { spellhand: { THREE, scene, camera, world, D, enemies, spells, tracker, player, runes, fire, groundTarget, renderer, composer, step, applyQuality, setQualityPref, fpsWatch, music } });

// ---------------------------------------------------------------- menu buttons
const btnCamera = document.getElementById('btnCamera') as HTMLButtonElement;
const btnMouse = document.getElementById('btnMouse') as HTMLButtonElement;

btnCamera.addEventListener('click', async () => {
  startAudio();
  btnCamera.disabled = btnMouse.disabled = true;
  try {
    await tracker.start((msg) => hud.setMenuStatus(msg));
    mouseMode = false;
    hud.setMode(true);
    hud.hideMenu();
    await calibrate();
    startGame();
  } catch (err) {
    console.error(err);
    const msg = err instanceof Error ? err.message : String(err);
    hud.setMenuStatus(`Couldn't start the camera (${msg}). You can still play with the mouse.`);
    btnCamera.disabled = btnMouse.disabled = false;
  }
});
btnMouse.addEventListener('click', () => {
  startAudio();
  mouseMode = true;
  hud.setMode(false);
  startGame();
});
document.getElementById('btnRetry')!.addEventListener('click', () => startGame());
hud.setMode(false);
hud.setElement(element);

/**
 * Hand calibration: hold your open hand wherever it's comfortable for a moment.
 * That spot becomes "centre" — no turning, aim straight ahead, mid-distance target.
 */
function calibrate(): Promise<void> {
  return new Promise((resolve) => {
    hud.showCalib(true);
    let hold = 0;
    let last = { x: tracker.raw.x, y: tracker.raw.y };
    const sum = { x: 0, y: 0, n: 0 };
    const finish = (set: boolean) => {
      clearInterval(timer);
      if (set && sum.n) tracker.setNeutral(sum.x / sum.n, sum.y / sum.n);
      hud.showCalib(false);
      resolve();
    };
    const timer = window.setInterval(() => {
      const still = Math.hypot(tracker.raw.x - last.x, tracker.raw.y - last.y) < 0.02;
      last = { x: tracker.raw.x, y: tracker.raw.y };
      if (tracker.present && tracker.gesture === 'open' && still) {
        hold += 0.05;
        sum.x += tracker.raw.x;
        sum.y += tracker.raw.y;
        sum.n++;
      } else {
        hold = Math.max(0, hold - 0.1);
        if (hold === 0) sum.x = sum.y = sum.n = 0;
      }
      hud.setCalibProgress(hold / 1.2, tracker.present);
      if (hold >= 1.2) {
        sfx.rune();
        finish(true);
      }
    }, 50);
    document.getElementById('btnSkipCalib')!.onclick = () => finish(false);
  });
}
