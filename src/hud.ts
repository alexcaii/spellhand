import type { Gesture } from './gestures';
import { ELEMENTS, ELEMENT_INFO, SHAPE_GLYPH, SHAPE_TIER, type Element } from './elements';
import { HANDS, HAND_ORDER, type HandDef } from './progress';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export type SpellId = 'bolt' | 'strike' | 'orb' | 'runeA' | 'runeB' | 'runeC';
export const SPELL_IDS: SpellId[] = ['bolt', 'strike', 'orb', 'runeA', 'runeB', 'runeC'];

const GESTURE_TEXT: Record<Gesture, string> = {
  none: '…',
  open: '✋ Open palm · aiming',
  point: '☝️ Point · casting',
  peace: '✌️ Peace · strike',
  fist: '✊ Fist · charging',
  pinch: '🤏 Pinch · drawing a rune',
  three: '3 fingers · switch element',
};

export const GESTURE_COLOR: Record<Gesture, string> = {
  none: '#ffffff',
  open: '#ffffff',
  point: '#ffab40',
  peace: '#8fd8ff',
  fist: '#c38bff',
  pinch: '#9fe8ff',
  three: '#9dffb0',
};

export class Hud {
  private hpFill = $('hpFill');
  private hpText = $('hpText');
  private score = $('score');
  private rubble = $('rubble');
  private wave = $('wave');
  private label = $('gestureLabel');
  private reticle = $('reticle');
  private toastEl = $('toast');
  private vignette = $('vignette');
  private menu = $('menu');
  private menuStatus = $('menuStatus');
  private over = $('gameover');
  private overText = $('overText');
  private overTitle = document.querySelector('#gameover h1') as HTMLElement;
  private restart = $('restartProgress');
  private cam = $('cam');
  private hint = $('hint');
  private lockHint = $('lockHint');
  private spells = Object.fromEntries(
    SPELL_IDS.map((id) => [id, document.querySelector(`[data-spell="${id}"]`) as HTMLElement]),
  ) as Record<SpellId, HTMLElement>;
  private toastTimer = 0;
  private calib = $('calib');
  private calibFill = $('calibFill');
  private calibText = $('calibText');
  private elementChips = Object.fromEntries(
    ELEMENTS.map((el) => [el, document.querySelector(`[data-element="${el}"]`) as HTMLElement]),
  ) as Record<Element, HTMLElement>;

  /** Highlight the active element and fill the spell bar with its spells (locked ones greyed out). */
  setElement(el: Element, hand: HandDef = HANDS.human) {
    const info = ELEMENT_INFO[el];
    for (const e of ELEMENTS) this.elementChips[e].classList.toggle('active', e === el);
    const set = (id: SpellId, icon: string, name: string, how: string, locked: string | null) => {
      this.spells[id].querySelector('.icon')!.textContent = locked ? '🔒' : icon;
      this.spells[id].querySelector('.name')!.textContent = name;
      this.spells[id].querySelector('.how')!.textContent = locked ?? how;
      this.spells[id].classList.toggle('locked', !!locked);
    };
    const needs = (tier: number) => `Needs ${HANDS[HAND_ORDER.find((h) => HANDS[h].runeTier >= tier)!].name}`;
    set('bolt', `${info.icon}☝️`, info.bolt, 'Point', null);
    set('strike', `${info.icon}✌️`, info.strikeName, 'Peace sign', null);
    set('orb', `${info.icon}✊`, info.orb, 'Fist, then open', hand.orb ? null : 'Needs Goblin Hand');
    (['runeA', 'runeB', 'runeC'] as SpellId[]).forEach((id, i) => {
      const r = info.runes[i];
      const tier = SHAPE_TIER[r.shape];
      set(id, SHAPE_GLYPH[r.shape], r.name, `Draw ${SHAPE_GLYPH[r.shape]}`, hand.runeTier >= tier ? null : needs(tier));
    });
    document.documentElement.style.setProperty('--element', info.css);
  }

  private coinsEl = $('coins');
  private carriedEl = $('carried');
  private placeEl = $('place');
  private handName = $('handName');
  private handIcon = $('handIcon');
  private promptEl = $('prompt');
  private fadeEl = $('fade');
  setCoins(total: number, carried: number) {
    const prev = this.coinsEl.textContent;
    this.coinsEl.textContent = `${total}`;
    this.carriedEl.textContent = carried > 0 ? `+${carried}` : '';
    if (prev !== this.coinsEl.textContent || carried > 0) {
      const chip = this.coinsEl.parentElement!;
      chip.classList.remove('bump');
      void chip.offsetWidth;
      chip.classList.add('bump');
    }
  }
  setPlace(name: string, color: string, wave = '') {
    this.placeEl.textContent = name;
    document.documentElement.style.setProperty('--place', color);
    this.wave.textContent = wave ? ` · ${wave}` : '';
  }
  setHand(h: HandDef) {
    this.handName.textContent = h.name;
    this.handName.style.color = h.color;
    this.handIcon.textContent = { human: '🖐', goblin: '👺', wizard: '🧙', demon: '😈' }[h.id];
  }
  /** Interaction hint above the spell bar (null hides it); progress 0..1 shows a hold bar. */
  prompt(text: string | null, progress = -1) {
    if (!text) {
      this.promptEl.classList.add('hidden');
      return;
    }
    this.promptEl.classList.remove('hidden');
    const html = progress >= 0 ? `${text}<div class="bar"><i style="width:${Math.round(progress * 100)}%"></i></div>` : text;
    if (this.promptEl.innerHTML !== html) this.promptEl.innerHTML = html;
  }
  /** Black travel screen with a title card. */
  fade(show: boolean, title = '', sub = '') {
    if (show) {
      $('fadeTitle').textContent = title;
      $('fadeSub').textContent = sub;
      this.fadeEl.classList.remove('hidden');
      void this.fadeEl.offsetWidth;
      this.fadeEl.classList.add('show');
    } else {
      this.fadeEl.classList.remove('show');
      setTimeout(() => !this.fadeEl.classList.contains('show') && this.fadeEl.classList.add('hidden'), 600);
    }
  }

  showCalib(show: boolean) {
    this.calib.classList.toggle('hidden', !show);
  }
  setCalibProgress(p: number, handSeen: boolean) {
    this.calibFill.style.width = `${Math.min(1, p) * 100}%`;
    this.calibText.textContent = handSeen ? (p > 0 ? 'Hold still…' : 'Open your hand ✋ and hold it still') : 'Show your hand to the camera';
  }

  setHp(hp: number, max = 100) {
    const v = Math.max(0, Math.round(hp));
    this.hpFill.style.width = `${(100 * v) / max}%`;
    this.hpText.textContent = `${v}`;
  }
  setScore(s: number) {
    this.score.textContent = `${s}`;
  }
  private kills = $('kills');
  private popups = $('popups');
  private comboEl = $('combo');
  private comboTimer = 0;

  setKills(n: number) {
    this.kills.textContent = `${n}`;
  }

  /** Floating "+points" where a monster died. */
  killPopup(x: number, y: number, text: string, color: string, big: boolean) {
    const el = document.createElement('div');
    el.className = `killpop${big ? ' big' : ''}`;
    el.textContent = text;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.style.color = color;
    this.popups.appendChild(el);
    setTimeout(() => el.remove(), 1100);
  }

  combo(n: number) {
    this.comboEl.innerHTML = `<b>${n}×</b> COMBO`;
    this.comboEl.classList.remove('show');
    void this.comboEl.offsetWidth;
    this.comboEl.classList.add('show');
    clearTimeout(this.comboTimer);
    this.comboTimer = window.setTimeout(() => this.comboEl.classList.remove('show'), 1600);
  }

  /** Small tick on the crosshair when a spell connects. */
  hitMarker() {
    this.reticle.classList.remove('hit');
    void this.reticle.offsetWidth;
    this.reticle.classList.add('hit');
  }

  /** Big X on the crosshair for a kill. */
  killMarker() {
    this.reticle.classList.remove('kill');
    void this.reticle.offsetWidth;
    this.reticle.classList.add('kill');
  }

  setRubble(n: number) {
    this.rubble.textContent = `${n}`;
  }

  /** cooldown fractions: 1 = just used, 0 = ready */
  setCooldowns(c: Record<SpellId, number>) {
    for (const id of Object.keys(c) as SpellId[]) this.spells[id].style.setProperty('--cd', `${Math.round(c[id] * 100)}%`);
  }
  setActive(id: SpellId | null) {
    for (const k of Object.keys(this.spells) as SpellId[]) this.spells[k].classList.toggle('active', k === id);
  }
  flashSpell(id: SpellId) {
    const el = this.spells[id];
    el.classList.remove('cast');
    void el.offsetWidth;
    el.classList.add('cast');
  }

  /** `note` overrides the label (e.g. while picking your nose). */
  setGesture(g: Gesture, usingHand: boolean, cameraOn: boolean, note: string | null = null) {
    if (!cameraOn) return;
    this.label.textContent = note ?? (usingHand ? GESTURE_TEXT[g] : 'Show your hand to the camera');
    this.label.style.color = note ? '#9dff6a' : usingHand ? GESTURE_COLOR[g] : '#ffd0d0';
  }

  setReticle(x: number, y: number, locked: boolean, charge: number, color: string, visible: boolean) {
    const r = this.reticle.style;
    r.transform = `translate(${x}px, ${y}px)`;
    r.setProperty('--charge', `${charge * 360}deg`);
    r.setProperty('--c', color);
    r.opacity = visible ? '1' : '0';
    this.reticle.classList.toggle('locked', locked);
  }

  toast(msg: string, small = false, seconds = 1.6) {
    this.toastEl.textContent = msg;
    this.toastEl.classList.toggle('small', small);
    this.toastEl.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove('show'), seconds * 1000);
  }

  hurt() {
    this.vignette.classList.remove('hit');
    void this.vignette.offsetWidth;
    this.vignette.classList.add('hit');
  }

  setMenuStatus(msg: string) {
    this.menuStatus.textContent = msg;
  }
  hideMenu() {
    this.menu.classList.add('hidden');
  }
  showGameOver(title: string, text: string, cameraOn: boolean) {
    this.overTitle.textContent = title;
    this.overText.innerHTML = text;
    this.restart.parentElement!.style.display = cameraOn ? '' : 'none';
    this.over.classList.remove('hidden');
  }
  hideGameOver() {
    this.over.classList.add('hidden');
  }
  setRestartProgress(p: number) {
    this.restart.style.width = `${Math.min(1, p) * 100}%`;
  }
  showLockHint(show: boolean) {
    this.lockHint.classList.toggle('hidden', !show);
  }

  setMode(camera: boolean) {
    this.cam.classList.toggle('hidden', !camera);
    this.hint.textContent = camera
      ? 'WASD move · Space jump · Palm left/right of your centre = turn · Raise/lower hand = target near/far · 3 fingers = next element · C = re-centre · 🤏 pinch & draw runes · ✋ hold at the shop to trade · 👃 pick your nose, then flick'
      : 'WASD move · Space jump · Mouse look · 1–4 / wheel = element · Click = bolt · Right-click = strike · Hold R / middle mouse = big spell · Right-drag = draw a rune · E = shop · B = pick your nose';
  }
}
