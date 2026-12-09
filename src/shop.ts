import { HANDS, HAND_ORDER, UPGRADES, UPGRADE_ORDER, upgradeCost, writeSave, type HandId, type Save, type UpgradeId } from './progress';
import { sfx } from './sfx';

const $ = (id: string) => document.getElementById(id)!;

const QUOTES = [
  '"Fine hands, barely used. Bring coins, take power."',
  '"A goblin\'s grip, a wizard\'s touch, a demon\'s claw. All for sale."',
  '"Every finger guaranteed. Mostly."',
  '"Harder runes, stronger magic. That\'s the deal."',
];

/** The Hand Emporium's trading window: buy and equip hands, buy upgrades. */
export class Shop {
  isOpen = false;
  /** Something was bought or equipped. */
  onChange: () => void = () => {};
  /** Pictures of each hand (rendered from the real 3D models). */
  readonly pictures: Partial<Record<HandId, string>> = {};
  private readonly el = $('shop');
  private readonly cursor = $('handCursor');
  private wasPinch = false;
  private hover: HTMLElement | null = null;
  private hoverBtn: HTMLButtonElement | null = null;

  /** Called when the shop closes (by any button). */
  onClose: () => void = () => {};

  constructor(private readonly save: Save) {
    $('shopClose').addEventListener('click', () => this.close());
    $('shopLeave').addEventListener('click', () => this.close());
  }

  /** `handMode`: playing with the camera, so show how to click with a pinch. */
  open(handMode = false) {
    this.isOpen = true;
    $('shopHandHelp').classList.toggle('hidden', !handMode);
    $('shopQuote').textContent = QUOTES[Math.floor(Math.random() * QUOTES.length)];
    this.render();
    this.el.classList.remove('hidden');
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.el.classList.add('hidden');
    this.cursor.classList.add('hidden');
    this.onClose();
  }

  render() {
    const s = this.save;
    $('shopCoins').textContent = `${s.coins}`;
    const hands = $('shopHands');
    hands.innerHTML = '';
    for (const id of HAND_ORDER) {
      const h = HANDS[id];
      const owned = s.owned.includes(id);
      const card = document.createElement('div');
      card.className = `card${s.hand === id ? ' equipped' : ''}`;
      const pic = this.pictures[id] ? `<img src="${this.pictures[id]}" alt="">` : `<span>${{ human: '🖐', goblin: '👺', wizard: '🧙', demon: '😈' }[id]}</span>`;
      const runes = ['none', '◯', '◯ ☆', '◯ ☆ 🌀'][h.runeTier];
      card.innerHTML = `<div class="pic">${pic}</div><b style="color:${h.color}">${h.name}</b>
        <div class="stats">💥 ×${h.power} power · runes: ${runes}</div><small>${h.blurb}</small>`;
      const btn = document.createElement('button');
      if (s.hand === id) {
        btn.textContent = 'Equipped';
        btn.disabled = true;
      } else if (owned) {
        btn.textContent = 'Equip';
        btn.className = 'equip';
        btn.onclick = () => this.equip(id);
      } else {
        btn.innerHTML = `Buy · <span class="coin"></span> ${h.price}`;
        btn.className = 'buy';
        btn.disabled = s.coins < h.price;
        btn.onclick = () => this.buyHand(id);
      }
      card.appendChild(btn);
      hands.appendChild(card);
    }
    const ups = $('shopUps');
    ups.innerHTML = '';
    for (const id of UPGRADE_ORDER) {
      const u = UPGRADES[id];
      const lvl = s.up[id];
      const cost = upgradeCost(s, id);
      const card = document.createElement('div');
      card.className = 'card';
      card.innerHTML = `<div class="pic"><span>${u.icon}</span></div><b>${u.name}</b>
        <div class="pips">${u.costs.map((_, i) => `<i class="${i < lvl ? 'on' : ''}"></i>`).join('')}</div><small>${u.per} per level</small>`;
      const btn = document.createElement('button');
      if (cost === null) {
        btn.textContent = 'Maxed';
        btn.disabled = true;
      } else {
        btn.innerHTML = `Upgrade · <span class="coin"></span> ${cost}`;
        btn.className = 'buy';
        btn.disabled = s.coins < cost;
        btn.onclick = () => this.buyUpgrade(id);
      }
      card.appendChild(btn);
      ups.appendChild(card);
    }
  }

  private buyHand(id: HandId) {
    const h = HANDS[id];
    if (this.save.coins < h.price) return sfx.deny();
    this.save.coins -= h.price;
    this.save.owned.push(id);
    this.save.hand = id;
    writeSave(this.save);
    sfx.buy();
    this.render();
    this.onChange();
  }

  private equip(id: HandId) {
    this.save.hand = id;
    writeSave(this.save);
    sfx.element();
    this.render();
    this.onChange();
  }

  private buyUpgrade(id: UpgradeId) {
    const cost = upgradeCost(this.save, id);
    if (cost === null || this.save.coins < cost) return sfx.deny();
    this.save.coins -= cost;
    this.save.up[id]++;
    writeSave(this.save);
    sfx.buy();
    this.render();
    this.onChange();
  }

  /** Hand-camera control: the cursor follows your hand, a pinch clicks. x/y are 0..1 screen coords. */
  handCursor(x: number, y: number, pinch: boolean, visible: boolean) {
    this.cursor.classList.toggle('hidden', !visible);
    if (!visible) return;
    const px = x * innerWidth, py = y * innerHeight;
    this.cursor.style.transform = `translate(${px}px, ${py}px)`;
    this.cursor.classList.toggle('pinch', pinch);
    const under = document.elementFromPoint(px, py) as HTMLElement | null;
    // Pointing anywhere on a card means its button; also any loose button (Leave, ✕)
    const card = under?.closest('.card') as HTMLElement | null;
    const btn = ((under?.closest('button') as HTMLButtonElement | null) ?? (card?.querySelector('button') as HTMLButtonElement | null)) || null;
    if (card !== this.hover) {
      this.hover?.classList.remove('hover');
      card?.classList.add('hover');
      this.hover = card;
    }
    if (btn !== this.hoverBtn) {
      this.hoverBtn?.classList.remove('hover');
      btn?.classList.add('hover');
      this.hoverBtn = btn;
    }
    this.cursor.classList.toggle('over', !!btn && !btn.disabled);
    // Click when the fingers touch (not while they stay together)
    if (pinch && !this.wasPinch && btn && !btn.disabled) btn.click();
    this.wasPinch = pinch;
  }
}
