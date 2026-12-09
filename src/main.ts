import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { VignetteShader } from 'three/examples/jsm/shaders/VignetteShader.js';
import './style.css';
import { applyArtStyle, GradeShader, GRADE, ART, PaintShader, PAINT } from './artstyle';
// The painted look has to be in place before any material is compiled
applyArtStyle();
import { shards, warmupObjects } from './fxkit';
import { createHub, createWilds, type World } from './world';
import { heightAt, WORLD_R, WATER_LEVEL } from './terrain';
import { ParticleSystem } from './particles';
import { EnemySystem, type Enemy, type EnemyKind, type DamageType } from './enemies';
import { SpellSystem, SPELLS } from './spells';
import { HandTracker } from './hands';
import { PINCH, type Gesture } from './gestures';
import { Hud, GESTURE_COLOR, SPELL_IDS, type SpellId } from './hud';
import { sfx, unlockAudio, audioContext } from './sfx';
import { music } from './music';
import { Player } from './player';
import { RuneRecognizer, RuneOverlay, pathLength, type Pt } from './runes';
import { GroundTarget, TARGET } from './target';
import { windUniforms } from './grass';
import { FireSystem } from './fire';
import { ELEMENTS, ELEMENT_INFO, BOLT_COOLDOWN, STRIKE_COOLDOWN, SHAPE_GLYPH, SHAPE_TIER, RUNE_SHAPES, type Element, type RuneShape } from './elements';
import { QUALITY, QUALITY_LEVELS, QUALITY_PREFS, FpsWatch, loadQualityPref, saveQualityPref, autoStartLevel, type QualityLevel, type QualityPref } from './quality';
import { WILD_DEFS, WILDS, hazardAt, type WildId, type WorldId } from './biomes';
import type { Look } from './biomes';
import { CoinSystem } from './coins';
import { Shop } from './shop';
import { HANDS, HAND_ORDER, loadSave, writeSave, maxHp, powerMul, cooldownMul, coinMul, pickupReach } from './progress';
import { monsterWarmup } from './monsters';
import { ViewHand, loadHand, displayHand, handPicture } from './viewhand';

// ---------------------------------------------------------------- renderer
let qualityPref: QualityPref = loadQualityPref();
let qualityLevel: QualityLevel = qualityPref === 'auto' ? autoStartLevel() : qualityPref;
const fpsWatch = new FpsWatch();
const canvas = document.getElementById('game') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, QUALITY[qualityLevel].pixelRatio));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;

// ---------------------------------------------------------------- the scene: things that stay while worlds come and go
const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xcfdcea, 70, 270);
// The lights never change in number (adding/removing lights recompiles every shader): each world just recolours them
const hemi = new THREE.HemisphereLight(0xd6e8ff, 0x7a8a5c, 1.0);
const sun = new THREE.DirectionalLight(0xffe0b5, 2.0);
sun.castShadow = true;
sun.shadow.mapSize.set(QUALITY[qualityLevel].shadowMap, QUALITY[qualityLevel].shadowMap);
Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 1, far: 200 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
scene.add(hemi, sun, sun.target);
const sunOffset = new THREE.Vector3();

const particles = new ParticleSystem(12000); // glowing: sparks, magic
const smoke = new ParticleSystem(6000, 'alpha'); // soft: smoke, dust, steam, water spray, snow
const flames = new ParticleSystem(5000, 'flame'); // real-looking fire (emits with flame: true)
particles.flames = flames;
scene.add(particles.points, smoke.points, flames.points);
shards.init(scene);

let world: World = createHub(particles, smoke, QUALITY[qualityLevel]);
scene.add(world.root);
let D = world.destructibles;

const pmrem = new THREE.PMREMGenerator(renderer);
let envRT: THREE.WebGLRenderTarget | null = null;
const composer = new EffectComposer(renderer);
// Anti-aliasing: the renderer's own antialias doesn't apply to post-processing buffers, so the
// buffers get 4x multisampling (smooth edges on far trees, grass and hills instead of shimmer)
composer.renderTarget1.samples = composer.renderTarget2.samples = 4;
const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.05, 1200);
camera.rotation.order = 'YXZ';
composer.addPass(new RenderPass(scene, camera));
// Your hand is drawn last, on top of the world (it never pokes through walls)
const viewHand = new ViewHand();
const handPass = new RenderPass(viewHand.scene, camera);
handPass.clear = false;
handPass.clearDepth = true;
composer.addPass(handPass);
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.75, 0.5, 1.3);
bloom.enabled = QUALITY[qualityLevel].bloom;
composer.addPass(bloom);
composer.addPass(new OutputPass());
// Brush-painted filter (High graphics only), then the colour grade
const paintPass = new ShaderPass(PaintShader);
paintPass.enabled = PAINT.enabled && qualityLevel === 'high';
composer.addPass(paintPass);
// Screen filters (colour grade, dark corners): off, the picture is shown as rendered
const gradePass = new ShaderPass(GradeShader);
gradePass.enabled = GRADE.enabled;
composer.addPass(gradePass);
const vignette = new ShaderPass(VignetteShader);
vignette.uniforms.offset.value = 0.95;
vignette.uniforms.darkness.value = 1.05;
vignette.enabled = GRADE.enabled;
composer.addPass(vignette);

/** Dress the scene for the current world: fog, sky light, sun, reflections, glow. */
function applyLook(look: Look) {
  const fog = scene.fog as THREE.Fog;
  fog.color.set(look.fog);
  fog.near = look.fogNear;
  fog.far = look.fogFar;
  hemi.color.set(look.hemiSky);
  hemi.groundColor.set(look.hemiGround);
  hemi.intensity = look.hemiIntensity * (ART.enabled ? ART.ambient : 1);
  sun.color.set(look.sunColor);
  sun.intensity = look.sunIntensity * (ART.enabled ? ART.sun : 1);
  sunOffset.set(...look.sunDir).normalize().multiplyScalar(90);
  renderer.toneMappingExposure = look.exposure;
  envRT?.dispose();
  envRT = pmrem.fromScene(world.envScene, 0.02);
  scene.environment = envRT.texture;
  scene.environmentIntensity = look.envIntensity;
  bloom.strength = look.bloom;
  viewHand.setLighting(sunOffset.clone().normalize(), sun.color, sun.intensity, hemi.color, hemi.groundColor, hemi.intensity, envRT.texture, look.envIntensity);
}
applyLook(world.look);

const player = new Player(world.start);
const enemies = new EnemySystem(scene, particles, smoke);
const spells = new SpellSystem(scene, particles, smoke, enemies, world.terrain, D);
const hud = new Hud();
const tracker = new HandTracker(document.getElementById('camVideo') as HTMLVideoElement, document.getElementById('camOverlay') as HTMLCanvasElement);
const runes = new RuneRecognizer();
const runeOverlay = new RuneOverlay(document.getElementById('runes') as HTMLCanvasElement);
const groundTarget = new GroundTarget(scene);
const fire = new FireSystem(scene, world.terrain, D, particles, world.grass, smoke);
const coins = new CoinSystem(scene, particles);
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

{
  // Compile the spell-effect and monster shaders now rather than mid-fight
  const warm = [...warmupObjects(), ...monsterWarmup(['gloomling', 'wisp', 'brute'])];
  scene.add(...warm);
  renderer.compile(scene, camera);
  scene.remove(...warm);
}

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
  const pr = renderer.getPixelRatio();
  paintPass.uniforms.uTexel.value.set(1 / (w * pr), 1 / (h * pr));
}
addEventListener('resize', resize);
resize();

// ---------------------------------------------------------------- progress (coins, hands, upgrades)
const save = loadSave();
/** Coins picked up this trip: banked when you get home (half are lost if you fall). */
let carried = 0;
const HEALTH = { max: maxHp(save), regenDelay: 4, regenPerSec: 8 };
const shop = new Shop(save);
function applyProgress() {
  const hand = HANDS[save.hand];
  enemies.powerMul = powerMul(save);
  coins.reach = pickupReach(save);
  HEALTH.max = maxHp(save);
  hp = Math.min(hp, HEALTH.max);
  hud.setHp(hp, HEALTH.max);
  hud.setHand(hand);
  hud.setElement(element, hand);
  hud.setCoins(save.coins, carried);
  void viewHand.setTier(save.hand);
}
shop.onChange = () => {
  applyProgress();
  hud.toast(`${HANDS[save.hand].name}`, true);
};
coins.onCollect = (v) => {
  carried += v;
  hud.setCoins(save.coins, carried);
};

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
/** Danger level for the music: rises with kills, hits and wave starts, fades over time. */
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
  paintPass.enabled = PAINT.enabled && level === 'high';
  world.grass.setPatches(q.grass);
  world.decor.setDensity(q.decor);
  world.ambientFx = q.ambientFx;
  const sh = sun.shadow;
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
let shopKey = false;

addEventListener('keydown', (e) => {
  keys.add(e.code);
  if (e.code === 'Space') e.preventDefault();
  if (e.code === 'KeyF') peacePulse = 0.12;
  if (e.code === 'KeyB' && state === 'playing' && !shop.isOpen) pickNose();
  if (e.code === 'KeyE') {
    if (shop.isOpen) closeShop();
    else shopKey = true;
  }
  if (e.code === 'Escape' && shop.isOpen) closeShop();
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
  if (state === 'playing' && !shop.isOpen) cycleElement(e.deltaY > 0 ? 1 : -1);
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
    } else if (state === 'playing' && !traveling) {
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
let traveling = false;
let lastHurtAt = -99;
let hp = HEALTH.max, score = 0, spawnTimer = 3;
/** Waves in an outer world: walkers, then floaters join, then brutes. */
const WAVE_KINDS: Partial<Record<EnemyKind, number>>[] = [{ blob: 1 }, { blob: 0.55, wisp: 0.45 }, { blob: 0.4, wisp: 0.35, brute: 0.25 }];
/** Coins each kind drops in the first world (later worlds multiply this). */
const BASE_COINS: Record<EnemyKind, number> = { blob: 3, wisp: 4, brute: 12 };
/** Monsters appear at least this far from you, so you can find your feet. */
const SPAWN_MIN_DIST = 26;
let wave = 0, waveKills = 0, waveBreak = 0, cleared = false;
/** Hand Emporium: how close to stand, palm-hold time to open, and when it re-arms after you leave. */
const SHOP = { reach: 5.2, hold: 1.4, leaveDistance: 6.5, rearm: 1.5, fistToLeave: 0.7 };
let shopArmed = true, shopRest = 0, shopFist = 0, castLock = 0;
let shake = 0, restartHold = 0, elapsed = 0, crumbleCd = 0, hazardCd = 0, gateCd = 0, lockToastCd = 0, shopHold = 0;
let prevGesture: Gesture = 'none';
let wasUsingHand = false;
let charging = false, charge = 0;
let drawing = false;
let stroke: Pt[] = [];
/**
 * Drawing runes with your hand, like mouse sensitivity: 1 = the same as aiming, 0.5 = your hand
 * moves twice as far for the same size of rune. Lower = calmer, more precise drawing.
 */
export const RUNE_DRAW = { sensitivity: 0.5, grace: 0.3 };
/** Seconds the pinch has been lost while drawing (the pen stays down for RUNE_DRAW.grace). */
let penUp = 0;
const drawFrom = { x: 0.5, y: 0.5 }, drawRaw = { x: 0.5, y: 0.5 };
const cd = Object.fromEntries(SPELL_IDS.map((k) => [k, 0])) as Record<SpellId, number>;
const CD_MAX = Object.fromEntries(SPELL_IDS.map((k) => [k, 1])) as Record<SpellId, number>;
const aim = new THREE.Vector2(0.5, 0.5);
/** Where you're actually aiming on screen (camera: where your index finger points). */
const pointAim = new THREE.Vector2(0.5, 0.5), pointTmp = new THREE.Vector2();
let pointAimed = false;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- elements
let element: Element = 'fire';
let elementSwitchCd = 0;
function setElement(el: Element) {
  if (el === element) return;
  element = el;
  charging = false;
  charge = 0;
  hud.setElement(el, HANDS[save.hand]);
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

/** From the title screen into the village. */
function startGame() {
  state = 'playing';
  hp = HEALTH.max;
  lastHurtAt = -99;
  resetCasting();
  player.reset(world.start, world.startYaw);
  hud.hideMenu();
  hud.hideGameOver();
  enterPlace();
  if (mouseMode) requestLock();
}

function resetCasting() {
  charging = false; charge = 0; drawing = false; stroke = [];
  booger = false;
  flickArmed = false;
  for (const k of SPELL_IDS) cd[k] = 0;
}

/** Fell in an outer world: keep half your coins and wake up in the village. */
function gameOver() {
  if (state !== 'playing' || !world.def) return;
  state = 'over';
  restartHold = 0;
  const kept = Math.floor(carried / 2), lost = carried - kept;
  save.coins += kept;
  carried = 0;
  writeSave(save);
  hud.setCoins(save.coins, 0);
  document.exitPointerLock();
  hud.showGameOver(
    `You fell in ${world.def.name}`,
    kept + lost > 0
      ? `You crawl home with <b>${kept}</b> ${kept === 1 ? 'coin' : 'coins'}. <b>${lost}</b> ${lost === 1 ? 'was' : 'were'} lost in the fall.<br />Wave ${wave + 1} of 3 · ${kills} monsters defeated · score ${score}`
      : `Wave ${wave + 1} of 3 · ${kills} monsters defeated · score ${score}`,
    tracker.ready,
  );
}
function returnHome() {
  hud.hideGameOver();
  state = 'playing';
  void travel('hub');
}

// ---------------------------------------------------------------- travel between worlds
async function travel(dest: WorldId) {
  if (traveling) return;
  traveling = true;
  const from = world.id;
  const def = dest === 'hub' ? null : WILD_DEFS[dest];
  const bringing = carried;
  document.documentElement.style.setProperty('--place', def?.color ?? '#ffe28a');
  hud.fade(true, def ? def.name : 'The Village', def ? def.tagline : bringing > 0 ? `You bring home ${bringing} coins` : 'Safe and sound');
  hud.prompt(null);
  sfx.portal();
  await wait(650);
  if (dest === 'hub') {
    save.coins += carried;
    carried = 0;
    writeSave(save);
  }
  enemies.clear();
  spells.clear();
  coins.clear();
  resetCasting();
  scene.remove(world.root);
  world.dispose();
  world = dest === 'hub' ? createHub(particles, smoke, QUALITY[qualityLevel]) : createWilds(dest, particles, smoke, QUALITY[qualityLevel], (Math.random() * 1e9) | 0);
  scene.add(world.root);
  D = world.destructibles;
  spells.setWorld(world.terrain, D);
  fire.setWorld(world.terrain, D, world.grass);
  D.onDestroy = onPieceDestroyed;
  applyLook(world.look);
  world.ambientFx = QUALITY[qualityLevel].ambientFx;
  const back = dest === 'hub' ? world.gates.find((g) => g.dest === from) : null;
  if (back) player.reset(back.arrival, back.arrivalYaw);
  else player.reset(world.start, world.startYaw);
  hp = HEALTH.max;
  hud.setHp(hp, HEALTH.max);
  hud.setRubble(0);
  hud.setCoins(save.coins, carried);
  // Compile this world's shaders (and its monsters') while the screen is dark
  const warm = def ? monsterWarmup([def.skins.blob, def.skins.wisp, def.skins.brute]) : [];
  if (warm.length) scene.add(...warm);
  renderer.compile(scene, camera);
  if (warm.length) scene.remove(...warm);
  enterPlace();
  await wait(200);
  hud.fade(false);
  traveling = false;
}

/** The shop shows every hand on a pedestal, slowly turning, and pictures of them on its cards. */
function decorateShop() {
  const shopNow = world.shop;
  if (!shopNow) return;
  HAND_ORDER.forEach((tier, i) => {
    void loadHand(tier).then((data) => {
      if (world.shop !== shopNow) return;
      const hand = displayHand(tier, data, i === 0 ? 'open' : i === 1 ? 'relaxed' : i === 2 ? 'three' : 'open');
      hand.scale.setScalar(2.6);
      hand.position.copy(shopNow.pedestals[i]).y -= 0.18;
      hand.userData.spin = i * 1.7;
      shopNow.display.add(hand);
      if (!shop.pictures[tier]) {
        shop.pictures[tier] = handPicture(renderer, tier, data, scene.environment);
        if (shop.isOpen) shop.render();
      }
    });
  });
}

/** Set up whatever the current world needs: waves out in the wilds, portal signs at home. */
function enterPlace() {
  score = 0; kills = 0; combo = 0;
  hud.setScore(0);
  hud.setKills(0);
  if (world.def) {
    save.trips++;
    writeSave(save);
    cleared = false;
    startWave(0, false);
  } else {
    hud.setPlace('The Village', '#ffe28a', 'Shop · Portals');
    updateGateLabels();
    decorateShop();
  }
}

const STARS = (n: number) => '★'.repeat(n) + '☆'.repeat(4 - n);
function updateGateLabels() {
  for (const g of world.gates) {
    if (g.dest === 'hub') {
      g.setLabel([{ text: 'The Village', size: 92, color: '#ffe28a' }, { text: 'walk in to go home', size: 48, color: '#ffffff' }]);
      continue;
    }
    const def = WILD_DEFS[g.dest as WildId];
    const open = save.cleared >= def.tier - 1;
    g.setLocked(!open);
    const prev = WILDS.filter((w) => WILD_DEFS[w].tier === def.tier - 1).map((w) => WILD_DEFS[w].name).join(' or ');
    g.setLabel([
      { text: def.name, size: 86, color: open ? def.color : '#9a94a8' },
      { text: `${STARS(def.tier)}  ${save.cleared >= def.tier ? '· cleared ✓' : ''}`, size: 48, color: '#ffe28a' },
      { text: open ? `Suggested: ${def.suggested}` : `🔒 Clear ${prev} to open`, size: 40, color: open ? '#ffffff' : '#ffb0b0' },
    ]);
  }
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
  save.kills++;
  hud.setScore(score);
  hud.setKills(kills);
  if (e.coins > 0) coins.drop(e.center.clone(), e.coins);
  if (state === 'playing' && world.def && waveBreak <= 0 && !cleared) {
    waveKills++;
    updateWaveHud();
    if (waveKills >= world.def.waves[wave].goal) waveCleared();
  }
  // Where on screen did it die?
  const p = e.center.clone().project(camera);
  if (p.z < 1) hud.killPopup((p.x * 0.5 + 0.5) * innerWidth, (-p.y * 0.5 + 0.5) * innerHeight, e.coins > 0 ? `+${e.coins} 🪙` : `+${points}`, KILL_COLOR[e.diedFrozen ? 'ice' : type], e.kind === 'brute');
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
function onPieceDestroyed() {
  if (state === 'playing') {
    score += 1;
    hud.setScore(score);
  }
  hud.setRubble(D.destroyedCount);
  if (crumbleCd <= 0) {
    sfx.crumble();
    crumbleCd = 0.08;
  }
}
D.onDestroy = onPieceDestroyed;

function hurt(amount: number, flash = true) {
  if (state !== 'playing' || !world.def || traveling) return;
  hp -= amount;
  lastHurtAt = elapsed;
  hud.setHp(hp, HEALTH.max);
  if (flash) {
    shake = Math.max(shake, 0.5);
    hud.hurt();
    sfx.hurt();
    combatHeat = Math.min(1, combatHeat + 0.35);
  }
  if (hp <= 0) gameOver();
}
function onEnemyReach(e: Enemy) {
  hurt(e.damage);
}

// ---------------------------------------------------------------- waves (outer worlds)
const spawnProbe = new THREE.Vector3();
/** A free spot on dry land, well away from the player. */
function spawnPoint(): THREE.Vector3 | null {
  for (let i = 0; i < 40; i++) {
    const p = world.randomGroundPoint();
    if (Math.hypot(p.x - player.pos.x, p.z - player.pos.z) < SPAWN_MIN_DIST) continue;
    if (p.y < WATER_LEVEL + 0.4 || Math.hypot(p.x, p.z) > WORLD_R - 6) continue;
    spawnProbe.set(p.x, p.y, p.z);
    if (D.collideCircle(spawnProbe, 1.2, p.y, p.y + 2)) continue;
    return p;
  }
  return null;
}

function pickKind(): EnemyKind {
  const kinds = Object.entries(WAVE_KINDS[wave]) as [EnemyKind, number][];
  let r = Math.random() * kinds.reduce((t, [, w]) => t + w, 0);
  for (const [k, w] of kinds) if ((r -= w) <= 0) return k;
  return kinds[0][0];
}

function spawnOne(kind = pickKind()) {
  const def = world.def;
  if (!def) return;
  const pos = spawnPoint();
  if (!pos) return;
  const value = Math.max(1, Math.round(BASE_COINS[kind] * def.coinMul * coinMul(save) * (1 + wave * 0.15) * (0.8 + Math.random() * 0.4)));
  enemies.spawn(kind, pos, {
    skin: def.skins[kind],
    hpMul: def.hpMul * (1 + wave * 0.08),
    dmgMul: def.dmgMul,
    speedMul: def.speedMul * (1 + wave * 0.04),
    coins: value,
  });
}

function updateWaveHud() {
  const def = world.def;
  if (!def) return;
  const text = cleared ? 'cleared ✓ · portal home is open' : `Wave ${wave + 1}/3 · ${Math.min(waveKills, def.waves[wave].goal)}/${def.waves[wave].goal}`;
  hud.setPlace(def.name, def.color, text);
}

function startWave(w: number, announce = true) {
  const def = world.def!;
  wave = w;
  waveKills = 0;
  waveBreak = 0;
  updateWaveHud();
  const names = [def.skins.blob, def.skins.wisp, def.skins.brute];
  const newKind = (['blob', 'wisp', 'brute'] as EnemyKind[])[w];
  hud.toast(`Wave ${w + 1}: defeat ${def.waves[w].goal}`, false, 3);
  const tip = w === 0 ? `${def.name}: ${def.tagline}` : `New here: ${monsterName(names[w])}`;
  setTimeout(() => state === 'playing' && world.def === def && wave === w && hud.toast(tip, true, 3.5), 3100);
  const want = def.waves[w].population - enemies.list.length;
  for (let i = 0; i < want; i++) spawnOne(i < 4 ? newKind : undefined);
  if (announce) combatHeat = Math.min(1, combatHeat + 0.3);
  spawnTimer = 3;
}
function monsterName(skin: string) {
  return skin.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
}

function waveCleared() {
  const def = world.def!;
  if (wave >= 2) {
    cleared = true;
    const first = save.cleared < def.tier;
    save.cleared = Math.max(save.cleared, def.tier);
    writeSave(save);
    hud.toast(`🏆 ${def.name} cleared!`, false, 3.5);
    const next = WILDS.find((w) => WILD_DEFS[w].tier === def.tier + 1);
    setTimeout(() => state === 'playing' && hud.toast(first && next ? `The portal to ${WILD_DEFS[next].name} is open` : 'Head back through the portal to bank your coins', true, 4), 3600);
    sfx.fanfare();
    // A shower of treasure, then every coin on the ground flies to you
    const bonus = Math.round(def.clearBonus * coinMul(save));
    coins.drop(player.pos.clone().setY(player.pos.y + 2.5), bonus);
    setTimeout(() => coins.collectAll(), 1500);
    updateWaveHud();
    return;
  }
  waveBreak = 5;
  hp = HEALTH.max; // a breather: full health between waves
  hud.setHp(hp, HEALTH.max);
  hud.toast(`Wave ${wave + 1} cleared! ❤️ Health restored`, false, 3);
  sfx.fanfare();
}

function spawnTick(dt: number) {
  if (!world.def || cleared) return;
  if (waveBreak > 0) {
    waveBreak -= dt;
    if (waveBreak <= 0) startWave(wave + 1);
    return;
  }
  // Keep the world stocked so there's always something to hunt
  spawnTimer -= dt;
  if (spawnTimer > 0) return;
  spawnTimer = 2.5 + Math.random() * 2;
  if (enemies.list.length < world.def.waves[wave].population) spawnOne();
}

// ---------------------------------------------------------------- portals and the shop
const gateLocal = new THREE.Vector3();
function updateInteractions(dt: number, gesture: Gesture, usingHand: boolean) {
  gateCd -= dt;
  lockToastCd -= dt;
  let prompt: string | null = null;
  let progress = -1;
  // Portals: walk into one to travel
  for (const g of world.gates) {
    gateLocal.set(player.pos.x, player.pos.y + 1.2, player.pos.z).applyMatrix4(g.inverse);
    const near = Math.hypot(gateLocal.x, gateLocal.z);
    if (near < 9 && !g.locked) prompt = g.dest === 'hub' ? (carried > 0 ? `Walk into the portal to bank ${carried} coins at home` : 'Walk into the portal to go home') : `Walk into the portal to enter ${WILD_DEFS[g.dest as WildId].name}`;
    if (Math.abs(gateLocal.x) < 2.1 && Math.abs(gateLocal.z) < 0.7 && Math.abs(gateLocal.y) < 3.2 && gateCd <= 0) {
      if (g.locked) {
        if (lockToastCd <= 0) {
          const def = WILD_DEFS[g.dest as WildId];
          hud.toast(`🔒 Clear ${WILDS.filter((w) => WILD_DEFS[w].tier === def.tier - 1).map((w) => WILD_DEFS[w].name).join(' or ')} first`, true);
          sfx.deny();
          lockToastCd = 1.5;
        }
        // Bounce back out
        const out = new THREE.Vector3(0, 0, Math.sign(gateLocal.z || 1) * 1.2).applyQuaternion(new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().copy(g.inverse).invert()));
        player.pos.add(out.setY(0));
      } else {
        gateCd = 2;
        void travel(g.dest as WorldId);
        return;
      }
    }
  }
  // The shop: E (keyboard) or hold an open palm near the counter. After you leave, it won't pull
  // you back in until you step away or put your hand down for a moment.
  if (world.shop) {
    const d = Math.hypot(player.pos.x - world.shop.center.x, player.pos.z - world.shop.center.z);
    if (!shopArmed) {
      shopRest = !usingHand || gesture !== 'open' ? shopRest + dt : 0;
      if (d > SHOP.leaveDistance || shopRest > SHOP.rearm) shopArmed = true;
    }
    if (d < SHOP.reach) {
      if (usingHand) {
        if (shopArmed) {
          shopHold = gesture === 'open' ? shopHold + dt : Math.max(0, shopHold - dt * 2);
          prompt = 'Hold an open palm ✋ to trade at the Hand Emporium';
          progress = shopHold / SHOP.hold;
          if (shopHold > SHOP.hold) openShop();
        } else prompt = 'Lower your hand (or step away) to trade again';
      } else {
        prompt = 'Press E to trade at the Hand Emporium';
        if (shopKey) openShop();
      }
    } else shopHold = 0;
  }
  shopKey = false;
  hud.prompt(state === 'playing' && !shop.isOpen ? prompt : null, progress);
}
function openShop() {
  shopHold = 0;
  shop.open(tracker.ready);
  hud.prompt(null);
  document.exitPointerLock();
  resetCasting();
}
function closeShop() {
  shop.close();
}
shop.onClose = () => {
  shopKey = false;
  // Don't reopen straight away while you're still standing at the counter with an open palm
  shopHold = 0;
  shopArmed = false;
  shopRest = 0;
  castLock = 0.6; // the fist you left with shouldn't fire a spell
  if (mouseMode) hud.toast('Click to look around', true);
};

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
  const tGround = world.terrain.rayMarch(ray.origin, ray.direction, 140);
  const hit = D.raycast(ray.origin, ray.direction, tGround ?? 140);
  const t = hit ? hit.t : tGround;
  return { point: t !== null ? ray.at(t, new THREE.Vector3()) : ray.at(90, new THREE.Vector3()), enemy: null };
}

// ---------------------------------------------------------------- picking your nose
/** Something is stuck to your fingertip, ready to flick. */
let booger = false;
let noseHold = 0, sinceNose = 99;
/** Seconds of fingertip on the nose to pick one. */
const NOSE_HOLD = 0.35;
let flickArmed = false;
function pickNose() {
  if (booger) return;
  booger = true;
  flickArmed = false;
  noseHold = 0;
  sfx.squelch();
  hud.toast(tracker.ready ? '🟢 Got one! Pinch, then snap your finger open to flick it' : '🟢 Got one! Click to flick it', true, 2.8);
}
function updateNose(dt: number, usingHand: boolean) {
  if (!usingHand) return;
  if (tracker.atNose) {
    sinceNose = 0;
    if (!booger) {
      noseHold += dt;
      if (noseHold > NOSE_HOLD) pickNose();
    }
  } else {
    sinceNose += dt;
    noseHold = Math.max(0, noseHold - dt * 0.6);
  }
}

// ---------------------------------------------------------------- casting
let needCd = 0;
function needHand(msg: string) {
  if (needCd > 0) return;
  needCd = 2.5;
  hud.toast(msg, true, 2.4);
  sfx.fizzle();
}
function updateCasting(g: Gesture, usingHand: boolean, dt: number, info: AimInfo) {
  if (wasUsingHand && !usingHand) { charging = false; charge = 0; }
  const hand = HANDS[save.hand];
  const cdm = cooldownMul(save);

  // A booger on your finger: a flick (or pointing / clicking) sends it flying instead of a bolt
  // Flick like a real flick: hold your index against your thumb (a pinch), then let it snap open.
  // With the mouse, just click.
  let flicked = false;
  if (booger && sinceNose > 0.35) {
    if (!usingHand) flicked = g === 'point';
    else if (g === 'pinch') flickArmed = true;
    else if (flickArmed) flicked = true;
  }
  if (flicked) {
    flickArmed = false;
    spells.castBooger(handOrb.position, info.point, info.enemy);
    booger = false;
    cd.bolt = CD_MAX.bolt = 0.45;
    viewHand.kick(1);
    prevGesture = g;
    wasUsingHand = usingHand;
    return;
  }
  if (g === 'point' && cd.bolt <= 0) {
    spells.castBolt(handOrb.position, info.point, info.enemy, element);
    cd.bolt = CD_MAX.bolt = BOLT_COOLDOWN[element] * cdm;
    viewHand.kick(0.6);
  }
  // Three fingers: next element
  if (g === 'three' && prevGesture !== 'three' && elementSwitchCd <= 0) {
    cycleElement(1);
    elementSwitchCd = 0.7;
  }
  if (g === 'peace' && prevGesture !== 'peace' && cd.strike <= 0) castStrike();
  if (g === 'fist' && !hand.orb) needHand('✊ Big spells need a Goblin Hand (Hand Emporium in the village)');
  if (g === 'fist' && hand.orb && cd.orb <= 0) {
    charging = true;
    charge = Math.min(1, charge + dt / SPELLS.orb.chargeTime);
    const from = tmp.copy(handOrb.position).add(new THREE.Vector3((Math.random() - 0.5) * 1.2, (Math.random() - 0.5) * 1.2, (Math.random() - 0.5) * 1.2));
    particles.emit(from, { count: 1, color: ELEMENT_INFO[element].color, intensity: 2.5, speed: 3, dir: handOrb.position.clone().sub(from).normalize(), spread: 0.05, life: 0.3, size: 0.06 });
  } else if (charging) {
    if (charge > 0.2) {
      spells.castOrb(handOrb.position, info.point, info.enemy, charge, element);
      cd.orb = CD_MAX.orb = SPELLS.orb.cooldown * cdm;
      viewHand.kick(1.2);
    }
    charging = false;
    charge = 0;
  }
  prevGesture = g;
  wasUsingHand = usingHand;
}

function castStrike() {
  spells.castStrike(element, groundTarget.strikePoint, groundTarget.enemy);
  cd.strike = CD_MAX.strike = STRIKE_COOLDOWN[element] * cooldownMul(save);
  viewHand.kick(0.8);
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
  const hand = HANDS[save.hand];
  if (hand.runeTier === 0) {
    runeOverlay.release(stroke, false);
    needHand('🤏 Your human hand can\'t hold a rune yet. Buy a Goblin Hand at the Hand Emporium');
    return;
  }
  const result = runes.recognize(px);
  if (result.score < 0.78) {
    runeOverlay.release(stroke, false);
    hud.toast(`The rune fizzles… ${result.why ?? ''}`, true, 2.2);
    sfx.fizzle();
    return;
  }
  const shape = result.name as RuneShape;
  const tier = SHAPE_TIER[shape];
  if (hand.runeTier < tier) {
    runeOverlay.release(stroke, false);
    const needed = HANDS[HAND_ORDER.find((h) => HANDS[h].runeTier >= tier)!];
    hud.toast(`${SHAPE_GLYPH[shape]} is too strong for your hand: needs the ${needed.name}`, true, 2.4);
    sfx.fizzle();
    return;
  }
  const idx = RUNE_SHAPES.indexOf(shape);
  const rune = ELEMENT_INFO[element].runes[idx];
  const slot: SpellId = (['runeA', 'runeB', 'runeC'] as SpellId[])[idx];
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
  viewHand.kick(1);
  cd[slot] = CD_MAX[slot] = rune.cooldown * cooldownMul(save);
}

// ---------------------------------------------------------------- ambient life
const GATE_SPARK = new THREE.Color();
function ambient(dt: number) {
  const id = world.id;
  const around = (r: number, h0: number, h1: number) => {
    const p = tmp.set(player.pos.x + (Math.random() - 0.5) * r, 0, player.pos.z + (Math.random() - 0.5) * r);
    p.y = Math.max(heightAt(p.x, p.z), WATER_LEVEL) + h0 + Math.random() * (h1 - h0);
    return p;
  };
  if (id === 'hub' || id === 'woods' || id === 'highlands') {
    if (Math.random() < dt * (id === 'hub' ? 18 : 26)) particles.emit(around(50, 0.5, 2.5), { count: 1, color: 0xfff27a, color2: 0x9cff8a, intensity: 2.2, speed: 0.35, life: 4, size: 0.12, drag: 0 });
  } else if (id === 'frost') {
    for (let i = 0; i < 6; i++) if (Math.random() < dt * 30) smoke.emit(around(46, 6, 14), { count: 1, color: 0xffffff, color2: 0xdfeeff, alpha: 0.9, speed: 0.6, dir: new THREE.Vector3(0.4, -1, 0.2), spread: 0.3, life: 7, size: 0.07, gravity: 0.6, drag: 1.6, grow: 0 });
  } else if (id === 'ember') {
    for (let i = 0; i < 3; i++) if (Math.random() < dt * 20) smoke.emit(around(46, 5, 14), { count: 1, color: 0x2a2624, color2: 0x6a625e, alpha: 0.8, speed: 0.4, life: 7, size: 0.08, gravity: 0.35, drag: 1.4, grow: 0 });
    if (Math.random() < dt * 16) particles.emit(around(40, 0, 1), { count: 1, color: 0xffb050, color2: 0xff4a0a, intensity: 3, speed: 0.8, dir: new THREE.Vector3(0, 1, 0), spread: 0.5, life: 3.5, size: 0.07, gravity: -0.6, drag: 0.3 });
  } else if (id === 'void') {
    if (Math.random() < dt * 22) particles.emit(around(44, 0, 3), { count: 1, color: 0xb07aff, color2: 0x6af0ff, intensity: 2.4, speed: 0.3, dir: new THREE.Vector3(0, 1, 0), spread: 0.4, life: 5, size: 0.1, gravity: -0.25, drag: 0.2 });
  }
  // Sparks spiralling into every open portal
  for (const g of world.gates) {
    if (g.locked || g.center.distanceToSquared(player.pos) > 60 * 60) continue;
    const a = Math.random() * Math.PI * 2;
    const p = new THREE.Vector3(Math.cos(a) * 2.4, Math.sin(a) * 3.1, 0.15).applyQuaternion(new THREE.Quaternion().setFromRotationMatrix(g.inverse).invert()).add(g.center);
    GATE_SPARK.set(g.dest === 'hub' ? 0xffe28a : WILD_DEFS[g.dest as WildId].portal[0]);
    particles.emit(p, { count: 1, color: GATE_SPARK, color2: 0xffffff, intensity: 2.5, speed: 1.6, dir: g.center.clone().sub(p).normalize(), spread: 0.2, life: 0.9, size: 0.16, drag: 0.5 });
  }
}

// ---------------------------------------------------------------- main loop
const clock = new THREE.Clock();
const eye = new THREE.Vector3();
const handGlow = new THREE.Color();

function frame() {
  requestAnimationFrame(frame);
  step();
}

/** One game tick: input, simulation, rendering. */
function step() {
  const rawDt = clock.getDelta();
  const realDt = Math.min(rawDt, 1 / 20);
  // Auto quality: if the game has been running slowly for a few seconds, step the graphics down
  if (fpsWatch.sample(rawDt, qualityPref === 'auto' && state === 'playing' && !document.hidden && !traveling) && qualityLevel !== 'low') {
    applyQuality(QUALITY_LEVELS[QUALITY_LEVELS.indexOf(qualityLevel) - 1]);
    hud.toast(`🎨 Graphics lowered to ${QUALITY[qualityLevel].label} for smoother play (G to change)`, true);
  }
  hitStop = Math.max(0, hitStop - realDt);
  hitSoundCd -= realDt;
  noticeSoundCd -= realDt;
  needCd -= realDt;
  const dt = hitStop > 0 ? realDt * 0.08 : realDt;
  elapsed += dt;
  crumbleCd -= dt;
  for (const k of SPELL_IDS) cd[k] = Math.max(0, cd[k] - dt);
  elementSwitchCd -= dt;

  if (tracker.ready) tracker.update(performance.now());
  const usingHand = tracker.ready && tracker.present;
  const busy = shop.isOpen || traveling;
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
  // In the shop the cursor follows your palm (steady while you pinch to click)
  shop.handCursor(aim.x, aim.y, gesture === 'pinch', shop.isOpen && usingHand);
  // In the shop: make a fist for a moment to leave
  shopFist = shop.isOpen && usingHand && gesture === 'fist' ? shopFist + dt : 0;
  if (shopFist > SHOP.fistToLeave) {
    shopFist = 0;
    closeShop();
  }
  if (busy) gesture = 'open';

  // Rune drawing (pinch in the air, or right-drag with the mouse)
  // With the camera, a pinch lost for a moment (fast move, tracking hiccup) doesn't end the stroke
  // (no rune drawing while you're picking your nose or holding a booger: that pinch is the flick)
  const noseBusy = usingHand && !drawing && (booger || tracker.atNose || noseHold > 0.05);
  const pinching = gesture === 'pinch' && state === 'playing' && !noseBusy;
  penUp = pinching ? 0 : penUp + dt;
  const camDrawing = tracker.ready && !mouse.right;
  const holdingPen = drawing && camDrawing && !pinching && penUp < RUNE_DRAW.grace && state === 'playing';
  if (holdingPen) {
    // Pen still down: wait for the pinch to come back (the stroke joins up across the gap)
  } else if (pinching) {
    if (!drawing) {
      drawing = true;
      stroke = [];
      // Remember where the pen went down: the stroke grows from here at the drawing sensitivity
      drawFrom.x = penPt.x; drawFrom.y = penPt.y;
      drawRaw.x = tracker.penRaw.x; drawRaw.y = tracker.penRaw.y;
    }
    if (usingHand) {
      const gx = (RUNE_DRAW.sensitivity * 0.5) / HandTracker.REACH_X, gy = (RUNE_DRAW.sensitivity * 0.5) / HandTracker.REACH_Y;
      penPt = {
        x: THREE.MathUtils.clamp(drawFrom.x + (tracker.penRaw.x - drawRaw.x) * gx, 0, 1),
        y: THREE.MathUtils.clamp(drawFrom.y + (tracker.penRaw.y - drawRaw.y) * gy, 0, 1),
      };
    }
    // Only ink while the fingertips really touch: as they open to stop, the pen point slides,
    // and drawing that would leave a tail at the end of the rune
    const inking = !usingHand || tracker.pinchGap < PINCH.start;
    const last = stroke[stroke.length - 1];
    if (inking && (!last || Math.hypot(penPt.x - last.x, penPt.y - last.y) > 0.003)) stroke.push({ x: penPt.x, y: penPt.y });
  } else if (drawing) {
    drawing = false;
    finishStroke(usingHand || camDrawing);
    stroke = [];
  }

  // Movement
  if (state === 'playing' && !busy) {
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
  } else if (state === 'menu') {
    player.yaw = Math.sin(elapsed * 0.1) * 0.25;
  }

  shake = Math.max(0, shake - dt * 1.6);
  player.eye(eye);
  camera.position.set(eye.x + (Math.random() - 0.5) * shake * 0.35, eye.y + (Math.random() - 0.5) * shake * 0.35, eye.z + (Math.random() - 0.5) * shake * 0.35);
  camera.rotation.set(player.pitch, player.yaw, 0);
  camera.updateMatrixWorld();

  // With the camera, you aim where your index finger points (the palm still moves the hand and
  // turns you); with the mouse, at the cursor
  if (usingHand && viewHand.ready && viewHand.pointingAt(camera, pointTmp)) {
    if (!pointAimed) pointAim.copy(pointTmp);
    pointAim.lerp(pointTmp, 1 - Math.exp(-dt * 18));
    pointAim.set(THREE.MathUtils.clamp(pointAim.x, 0.02, 0.98), THREE.MathUtils.clamp(pointAim.y, 0.02, 0.98));
    pointAimed = true;
  } else {
    pointAim.copy(aim);
    pointAimed = false;
  }
  const info = aimAt(pointAim.x, pointAim.y);
  // Ground target circle: frozen while drawing a rune so the spell lands where you chose
  if (!drawing && state === 'playing') {
    const ray = raycaster.ray;
    let mode: Parameters<GroundTarget['update']>[2];
    if (usingHand) mode = { hand: true, aimY: aim.y };
    else {
      const t = world.terrain.rayMarch(ray.origin, ray.direction, TARGET.far * 2);
      mode = { hand: false, groundDist: t === null ? null : t * Math.hypot(ray.direction.x, ray.direction.z) };
    }
    groundTarget.update(player.pos, ray.direction, mode, enemies.list, D);
  }
  groundTarget.draw(elapsed, drawing ? 'locked' : gesture === 'peace' ? 'armed' : 'idle', state === 'playing' && !busy);
  const orbColor = charging || gesture === 'point' || gesture === 'open' ? ELEMENT_INFO[element].css : GESTURE_COLOR[gesture];
  // Your hand: copies your real hand, or acts out the gesture with the mouse
  handGlow.set(ELEMENT_INFO[element].color);
  const tipGlow = state !== 'playing' || busy ? 0.15 : gesture === 'point' ? 1 : gesture === 'peace' ? 0.8 : drawing ? 0.9 : 0.35;
  viewHand.visible = state !== 'menu' && !shop.isOpen;
  viewHand.update(dt, camera, gesture, usingHand ? tracker.joints : null, tracker.isLeft, aim, handGlow, tipGlow, charge, player.walkPhase, usingHand ? tracker.handSize / tracker.neutralSize : 1, booger && state === 'playing');
  // Spells leave from your index fingertip: on screen they start right at it, but a little further
  // out along the same line of sight so their glow doesn't blind you
  if (viewHand.ready && viewHand.visible && viewHand.indexTip(tmp)) handOrb.position.copy(camera.position).addScaledVector(tmp.sub(camera.position).normalize(), 1.4);
  else handOrb.position.copy(raycaster.ray.at(1.6, tmp));
  handOrb.visible = !viewHand.ready;
  handOrb.scale.setScalar(1 + charge * 1.8);
  handOrbMat.color.set(orbColor).multiplyScalar(1.1 + charge * 1.5);
  if (!viewHand.ready && Math.random() < 0.5) particles.emit(handOrb.position, { count: 1, color: GESTURE_COLOR[gesture], intensity: 2, speed: 0.2, life: 0.4, size: 0.03 + charge * 0.08, gravity: -0.5 });

  if (state === 'playing' && !traveling) {
    if (hp < HEALTH.max && elapsed - lastHurtAt > HEALTH.regenDelay) {
      hp = Math.min(HEALTH.max, hp + HEALTH.regenPerSec * dt);
      hud.setHp(hp, HEALTH.max);
    }
    if (!busy) updateNose(dt, usingHand);
    castLock -= dt;
    if (!drawing && !busy && castLock <= 0) updateCasting(gesture, usingHand, dt, info);
    if (!shop.isOpen) updateInteractions(dt, usingHand ? tracker.gesture : gesture, usingHand);
    spawnTick(dt);
    enemies.update(dt, player.pos, onEnemyReach, (p, r) => D.collideCircle(p, r, p.y + 0.2, p.y + 1.6));
    // Lava and the void hurt
    hazardCd -= dt;
    if (player.onGround && hazardAt(world.def, player.pos.x, player.pos.z, heightAt(player.pos.x, player.pos.z))) {
      const lava = world.def!.liquid === 'lava';
      hurt((lava ? 30 : 22) * dt, false);
      if (Math.random() < 0.6) particles.emit(player.pos, lava ? { flame: true, count: 1, color: 0xffb03a, intensity: 1.2, speed: 0.6, life: 0.6, size: 1.2, gravity: -3, posJitter: 0.4 } : { count: 2, color: 0xb07aff, color2: 0x2a0a6a, intensity: 2.5, speed: 1.5, life: 0.6, size: 0.15, gravity: -2, posJitter: 0.4 });
      if (hazardCd <= 0) {
        hazardCd = 1.3;
        hud.hurt();
        sfx.hurt();
        hud.toast(lava ? '🔥 Lava! Get out!' : '🌀 The void is eating you!', true);
      }
    }
  } else if (state === 'over') {
    restartHold = usingHand && gesture === 'open' ? restartHold + dt : 0;
    hud.setRestartProgress(restartHold / 1.5);
    if (restartHold > 1.5) returnHome();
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
    if (state !== 'playing' || !world.def) return;
    hurt(dmg, false);
    if (burnFlashCd <= 0) {
      hud.hurt();
      hud.toast('🔥 You are burning!', true);
      burnFlashCd = 1.2;
    }
  });

  // Music follows the danger: monsters close by plus recent fighting
  combatHeat = Math.max(0, combatHeat - realDt * 0.06);
  let near = 0;
  for (const e of enemies.list) if (e.chasing && musicProbe.copy(e.group.position).distanceToSquared(player.pos) < 28 * 28) near++;
  music.update(realDt, state === 'menu' ? 'menu' : state === 'over' ? 'over' : 'play', near / 5 + combatHeat);

  // Shadows follow the player so they stay sharp in a big world
  sun.target.position.set(Math.round(player.pos.x), 0, Math.round(player.pos.z));
  sun.position.copy(sun.target.position).add(sunOffset);
  spells.eye.copy(camera.position);
  spells.update(dt);
  shards.update(dt);
  D.update(dt);
  coins.update(dt, player.pos, elapsed);
  particles.update(dt);
  flames.update(dt);
  smoke.update(dt);
  world.update(elapsed, dt, player.pos);
  if (world.shop) for (const h of world.shop.display.children) h.rotation.y = elapsed * 0.6 + h.userData.spin;
  ambient(dt);
  runeOverlay.render(dt, drawing ? stroke : null);

  const active: SpellId | null = drawing ? null : charging ? 'orb' : gesture === 'point' ? 'bolt' : gesture === 'peace' ? 'strike' : null;
  hud.setActive(state === 'playing' ? active : null);
  hud.setCooldowns(Object.fromEntries(SPELL_IDS.map((k) => [k, cd[k] / CD_MAX[k]])) as Record<SpellId, number>);
  const noseNote = !usingHand ? null : booger ? (flickArmed ? '🟢 Let go to flick!' : '🟢 Booger ready · pinch, then let go') : tracker.atNose || noseHold > 0.05 ? `👃 Picking… ${Math.round(Math.min(1, noseHold / NOSE_HOLD) * 100)}%` : null;
  hud.setGesture(gesture, usingHand, tracker.ready, noseNote);
  hud.setReticle(pointAim.x * innerWidth, pointAim.y * innerHeight, !!info.enemy, charge, orbColor, !drawing && !busy);
  hud.showLockHint(state === 'playing' && mouseMode && !locked && !lockFailed && !busy);

  composer.render();
}
requestAnimationFrame(frame);

// Handy in the browser console while developing: window.spellhand.enemies.list, etc.
if (import.meta.env.DEV) {
  Object.assign(window, {
    spellhand: {
      pointAim, aim, THREE, scene, camera, enemies, spells, tracker, player, runes, fire, groundTarget, renderer, composer, step, applyQuality, setQualityPref, fpsWatch, music, coins, save, shop, travel, viewHand, applyProgress,
      get world() { return world; },
      get D() { return D; },
      give(n: number) { save.coins += n; writeSave(save); hud.setCoins(save.coins, carried); },
    },
  });
}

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
document.getElementById('btnRetry')!.addEventListener('click', () => returnHome());
hud.setMode(false);
applyProgress();
hud.setPlace('The Village', '#ffe28a', 'Shop · Portals');
updateGateLabels();
decorateShop();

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
