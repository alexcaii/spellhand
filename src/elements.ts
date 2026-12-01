/**
 * The four elements and their spell books. Every spell belongs to an element:
 *   ☝️ point          -> bolt
 *   ✌️ peace sign     -> strike (lands on the ground target circle)
 *   ✊ → ✋           -> big spell
 *   🤏 draw a rune    -> ◯ / ☆ / ꩜: three rune spells per element (unlocked by better hands)
 */
export type Element = 'fire' | 'ice' | 'water' | 'wind';
export const ELEMENTS: Element[] = ['fire', 'ice', 'water', 'wind'];

/** Rune shapes, from easiest to hardest. Better hands unlock harder runes (see progress.ts). */
export type RuneShape = 'circle' | 'star' | 'spiral';
export const RUNE_SHAPES: RuneShape[] = ['circle', 'star', 'spiral'];
export const SHAPE_GLYPH: Record<RuneShape, string> = { circle: '◯', star: '☆', spiral: '🌀' };
export const SHAPE_NAME: Record<RuneShape, string> = { circle: 'a circle', star: 'a star', spiral: 'a spiral' };
/** Rune tier each shape needs (1 = Goblin Hand, 2 = Wizard Hand, 3 = Demon Hand). */
export const SHAPE_TIER: Record<RuneShape, number> = { circle: 1, star: 2, spiral: 3 };

export type StrikeSpell = 'flamePillar' | 'icicle' | 'geyser' | 'lightning';
export type RuneSpell = 'sunbeam' | 'meteor' | 'glacier' | 'blizzard' | 'tidalwave' | 'rain' | 'gale' | 'thunderstorm' | 'inferno' | 'absolutezero' | 'tsunami' | 'tempest';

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
  /** ◯, ☆, ꩜ runes in that order. */
  runes: [RuneDef, RuneDef, RuneDef];
  effect: string;
}

export const ELEMENT_INFO: Record<Element, ElementInfo> = {
  fire: {
    icon: '🔥', name: 'Fire', color: 0xff8a3a, css: '#ff9a4a',
    bolt: 'Fire Bolt', orb: 'Fireball',
    strike: 'flamePillar', strikeName: 'Flame Pillar',
    runes: [
      { shape: 'circle', spell: 'sunbeam', name: 'Sun Beam', cooldown: 2 },
      { shape: 'star', spell: 'meteor', name: 'Meteor', cooldown: 4 },
      { shape: 'spiral', spell: 'inferno', name: 'Inferno', cooldown: 14 },
    ],
    effect: 'Burns monsters, sets grass and wood alight, melts ice',
  },
  ice: {
    icon: '❄️', name: 'Ice', color: 0x9fe6ff, css: '#a8ecff',
    bolt: 'Ice Shard', orb: 'Frost Nova',
    strike: 'icicle', strikeName: 'Icicle Drop',
    runes: [
      { shape: 'circle', spell: 'glacier', name: 'Glacier', cooldown: 2.5 },
      { shape: 'star', spell: 'blizzard', name: 'Blizzard', cooldown: 6 },
      { shape: 'spiral', spell: 'absolutezero', name: 'Absolute Zero', cooldown: 14 },
    ],
    effect: 'Chills, then freezes monsters in ice; frozen ones shatter for double damage; puts out fire',
  },
  water: {
    icon: '💧', name: 'Water', color: 0x4fb3ff, css: '#6cc0ff',
    bolt: 'Water Jet', orb: 'Tidal Burst',
    strike: 'geyser', strikeName: 'Geyser',
    runes: [
      { shape: 'circle', spell: 'tidalwave', name: 'Tidal Wave', cooldown: 3 },
      { shape: 'star', spell: 'rain', name: 'Rain Storm', cooldown: 7 },
      { shape: 'spiral', spell: 'tsunami', name: 'Tsunami', cooldown: 14 },
    ],
    effect: 'Soaks and slows monsters, knocks them back; wet monsters take double lightning and freeze instantly',
  },
  wind: {
    icon: '🌪️', name: 'Wind', color: 0xc8ffe0, css: '#c8ffe0',
    bolt: 'Wind Blade', orb: 'Tornado',
    strike: 'lightning', strikeName: 'Lightning',
    runes: [
      { shape: 'circle', spell: 'gale', name: 'Gale', cooldown: 2.5 },
      { shape: 'star', spell: 'thunderstorm', name: 'Thunderstorm', cooldown: 7 },
      { shape: 'spiral', spell: 'tempest', name: 'Tempest', cooldown: 14 },
    ],
    effect: 'Blows monsters away, tornadoes fling them into the air, storms rain lightning; fans flames',
  },
};

/** Bolt cooldown per element (seconds). */
export const BOLT_COOLDOWN: Record<Element, number> = { fire: 0.25, ice: 0.35, water: 0.1, wind: 0.45 };
/** Strike (peace sign) cooldown per element. */
export const STRIKE_COOLDOWN: Record<Element, number> = { fire: 1.1, ice: 1.2, water: 1.2, wind: 1.0 };

