/**
 * The four elements and their spell books. Every spell belongs to an element:
 *   ☝️ point          -> bolt
 *   ✌️ peace sign     -> strike (lands on the ground target circle)
 *   ✊ → ✋           -> big spell
 *   🤏 draw a rune    -> two rune spells per element (shape decides which)
 */
export type Element = 'fire' | 'ice' | 'water' | 'wind';
export const ELEMENTS: Element[] = ['fire', 'ice', 'water', 'wind'];

export type RuneShape = 'circle' | 'triangle' | 'zigzag' | 'wave';
export const SHAPE_GLYPH: Record<RuneShape, string> = { circle: '◯', triangle: '△', zigzag: '⚡', wave: '〰' };
export const SHAPE_NAME: Record<RuneShape, string> = { circle: 'a circle', triangle: 'a triangle', zigzag: 'a zig-zag', wave: 'a wave' };

export type StrikeSpell = 'flamePillar' | 'icicle' | 'geyser' | 'lightning';
export type RuneSpell = 'sunbeam' | 'meteor' | 'glacier' | 'blizzard' | 'tidalwave' | 'rain' | 'gale' | 'thunderstorm';

export interface RuneDef {
  shape: RuneShape;
  spell: RuneSpell;
  name: string;
  cooldown: number;
}

export interface ElementInfo {
  icon: string;
  name: string;
  color: number;
  css: string;
  bolt: string;
  orb: string;
  strike: StrikeSpell;
  strikeName: string;
  runes: [RuneDef, RuneDef];
  effect: string;
}

export const ELEMENT_INFO: Record<Element, ElementInfo> = {
  fire: {
    icon: '🔥', name: 'Fire', color: 0xff8a3a, css: '#ff9a4a',
    bolt: 'Fire Bolt', orb: 'Fireball',
    strike: 'flamePillar', strikeName: 'Flame Pillar',
    runes: [
      { shape: 'zigzag', spell: 'sunbeam', name: 'Sun Beam', cooldown: 2 },
      { shape: 'circle', spell: 'meteor', name: 'Meteor', cooldown: 4 },
    ],
    effect: 'Burns monsters, sets grass and wood alight, melts ice',
  },
  ice: {
    icon: '❄️', name: 'Ice', color: 0x9fe6ff, css: '#a8ecff',
    bolt: 'Ice Shard', orb: 'Frost Nova',
    strike: 'icicle', strikeName: 'Icicle Drop',
    runes: [
      { shape: 'zigzag', spell: 'glacier', name: 'Glacier', cooldown: 2.5 },
      { shape: 'circle', spell: 'blizzard', name: 'Blizzard', cooldown: 6 },
    ],
    effect: 'Chills, then freezes monsters in ice; frozen ones shatter for double damage; puts out fire',
  },
  water: {
    icon: '💧', name: 'Water', color: 0x4fb3ff, css: '#6cc0ff',
    bolt: 'Water Jet', orb: 'Tidal Burst',
    strike: 'geyser', strikeName: 'Geyser',
    runes: [
      { shape: 'triangle', spell: 'tidalwave', name: 'Tidal Wave', cooldown: 3 },
      { shape: 'wave', spell: 'rain', name: 'Rain Storm', cooldown: 7 },
    ],
    effect: 'Soaks and slows monsters, knocks them back; wet monsters take double lightning and freeze instantly',
  },
  wind: {
    icon: '🌪️', name: 'Wind', color: 0xc8ffe0, css: '#c8ffe0',
    bolt: 'Wind Blade', orb: 'Tornado',
    strike: 'lightning', strikeName: 'Lightning',
    runes: [
      { shape: 'wave', spell: 'gale', name: 'Gale', cooldown: 2.5 },
      { shape: 'zigzag', spell: 'thunderstorm', name: 'Thunderstorm', cooldown: 7 },
    ],
    effect: 'Blows monsters away, tornadoes fling them into the air, storms rain lightning; fans flames',
  },
};

/** Bolt cooldown per element (seconds). */
export const BOLT_COOLDOWN: Record<Element, number> = { fire: 0.25, ice: 0.35, water: 0.1, wind: 0.45 };
/** Strike (peace sign) cooldown per element. */
export const STRIKE_COOLDOWN: Record<Element, number> = { fire: 1.1, ice: 1.2, water: 1.2, wind: 1.0 };

/** Which element owns a rune shape (for "that's a Water rune" hints). */
export function elementsForShape(shape: RuneShape): Element[] {
  return ELEMENTS.filter((el) => ELEMENT_INFO[el].runes.some((r) => r.shape === shape));
}
