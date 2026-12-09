/**
 * Your progress between visits: coins, which hands you own, upgrades, which worlds you've cleared.
 * Saved in the browser (localStorage). Tune prices and power here.
 */

export type HandId = 'human' | 'goblin' | 'wizard' | 'demon';
export const HAND_ORDER: HandId[] = ['human', 'goblin', 'wizard', 'demon'];

export interface HandDef {
  id: HandId;
  name: string;
  price: number;
  /** Damage multiplier for every spell. */
  power: number;
  /** ✊ → ✋ big spell. */
  orb: boolean;
  /** Rune spells you can draw: 0 none, 1 ◯ circle, 2 + ☆ star, 3 + ꩜ spiral. */
  runeTier: number;
  blurb: string;
  color: string;
}

export const HANDS: Record<HandId, HandDef> = {
  human: { id: 'human', name: 'Human Hand', price: 0, power: 1, orb: false, runeTier: 0, color: '#ffd9c0', blurb: 'Your own hand. Bolts and strikes, no rune drawing.' },
  goblin: { id: 'goblin', name: 'Goblin Hand', price: 250, power: 1.7, orb: true, runeTier: 1, color: '#9cdc6a', blurb: 'Knobbly and clawed. Unlocks the big spell (✊→✋) and ◯ circle runes.' },
  wizard: { id: 'wizard', name: 'Wizard Hand', price: 1200, power: 2.8, orb: true, runeTier: 2, color: '#8fb8ff', blurb: 'Ringed fingers humming with power. Unlocks ☆ star runes.' },
  demon: { id: 'demon', name: 'Demon Hand', price: 4000, power: 4.5, orb: true, runeTier: 3, color: '#ff6a4a', blurb: 'Molten veins and black claws. Unlocks 🌀 spiral runes: world-ending spells.' },
};

export type UpgradeId = 'power' | 'vitality' | 'haste' | 'greed';
export const UPGRADE_ORDER: UpgradeId[] = ['power', 'vitality', 'haste', 'greed'];
export const UPGRADES: Record<UpgradeId, { name: string; icon: string; per: string; costs: number[] }> = {
  power: { name: 'Power', icon: '💥', per: '+15% spell damage', costs: [80, 220, 550, 1300, 3000] },
  vitality: { name: 'Vitality', icon: '❤️', per: '+40 max health', costs: [60, 180, 450, 1100, 2600] },
  haste: { name: 'Haste', icon: '⚡', per: '-8% cooldowns', costs: [120, 350, 900, 2200] },
  greed: { name: 'Greed', icon: '🪙', per: '+20% coins, bigger pickup reach', costs: [100, 300, 800, 2000] },
};

export interface Save {
  coins: number;
  hand: HandId;
  owned: HandId[];
  up: Record<UpgradeId, number>;
  /** Highest world tier cleared (0 = none). Clearing a world opens the next portal. */
  cleared: number;
  kills: number;
  trips: number;
}

const KEY = 'spellhand.save.v3';
/** Coins a brand-new save starts with. 9999 while testing the shop; set to 0 for the real game. */
export const START_COINS = 9999;
/** Worlds open from the start (0 = only the first; 4 = all of them). 4 while testing; set to 0 for the real game. */
export const START_CLEARED = 4;
/**
 * Test mode: coins never run out (they top back up to START_COINS after every purchase, and on
 * load for old saves) and every world is open. Set false (and the two values above to 0) for the
 * real game.
 */
export const TEST_MODE = true;

export function freshSave(): Save {
  return { coins: START_COINS, hand: 'human', owned: ['human'], up: { power: 0, vitality: 0, haste: 0, greed: 0 }, cleared: START_CLEARED, kills: 0, trips: 0 };
}

export function loadSave(): Save {
  const s = freshSave();
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (v && typeof v === 'object') {
      if (typeof v.coins === 'number') s.coins = Math.max(0, Math.floor(v.coins));
      if (Array.isArray(v.owned)) s.owned = HAND_ORDER.filter((h) => h === 'human' || v.owned.includes(h));
      if (HAND_ORDER.includes(v.hand) && s.owned.includes(v.hand)) s.hand = v.hand;
      for (const k of UPGRADE_ORDER) if (typeof v.up?.[k] === 'number') s.up[k] = Math.min(UPGRADES[k].costs.length, Math.max(0, v.up[k] | 0));
      if (typeof v.cleared === 'number') s.cleared = Math.max(START_CLEARED, Math.min(4, v.cleared | 0));
      if (typeof v.kills === 'number') s.kills = v.kills | 0;
      if (typeof v.trips === 'number') s.trips = v.trips | 0;
    }
  } catch {
    /* no storage: start fresh */
  }
  if (TEST_MODE) s.coins = Math.max(s.coins, START_COINS);
  return s;
}

export function writeSave(s: Save) {
  if (TEST_MODE) s.coins = Math.max(s.coins, START_COINS);
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable: progress lasts until the tab closes */
  }
}

export const maxHp = (s: Save) => 200 + s.up.vitality * 40;
export const powerMul = (s: Save) => HANDS[s.hand].power * (1 + s.up.power * 0.15);
export const cooldownMul = (s: Save) => 1 - s.up.haste * 0.08;
export const coinMul = (s: Save) => 1 + s.up.greed * 0.2;
export const pickupReach = (s: Save) => 3 + s.up.greed * 1.2;
export const upgradeCost = (s: Save, id: UpgradeId) => UPGRADES[id].costs[s.up[id]] ?? null;
