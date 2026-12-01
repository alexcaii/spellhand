/**
 * Graphics quality. "Auto" starts high (medium on phones/small laptops) and steps down by
 * itself if the game runs below ~40 fps. Picking a level by hand turns auto off.
 */
export type QualityLevel = 'low' | 'medium' | 'high';
export type QualityPref = 'auto' | QualityLevel;
export const QUALITY_LEVELS: QualityLevel[] = ['low', 'medium', 'high'];
export const QUALITY_PREFS: QualityPref[] = ['auto', 'low', 'medium', 'high'];

export interface GrassPatch {
  /** Width of the square of grass that follows the player (m). */
  size: number;
  /** Gap between blades (m). Smaller = denser. */
  spacing: number;
  /** Start of this patch (m from player); the patch before it covers the inside. */
  inner: number;
  /** Blade size multiplier (far blades are bigger so the field still looks full). */
  scale: number;
}

export interface QualitySettings {
  label: string;
  /** Max render resolution multiplier (screens are often 2×). */
  pixelRatio: number;
  shadowMap: number;
  bloom: boolean;
  /** Close dense patch, then a sparser far patch. */
  grass: [GrassPatch, GrassPatch];
  /** Share of ground details (flowers, ferns, tufts…) that are drawn. */
  decor: number;
  /** Chimney smoke and other purely decorative effects. */
  ambientFx: boolean;
}

export const QUALITY: Record<QualityLevel, QualitySettings> = {
  low: {
    label: 'Low', pixelRatio: 1, shadowMap: 1024, bloom: false, decor: 0.4, ambientFx: false,
    grass: [
      { size: 36, spacing: 0.21, inner: 0, scale: 1.1 },
      { size: 100, spacing: 0.7, inner: 14, scale: 1.45 },
    ],
  },
  medium: {
    label: 'Medium', pixelRatio: 1.25, shadowMap: 2048, bloom: true, decor: 0.75, ambientFx: true,
    grass: [
      { size: 46, spacing: 0.15, inner: 0, scale: 1 },
      { size: 130, spacing: 0.5, inner: 19, scale: 1.35 },
    ],
  },
  high: {
    label: 'High', pixelRatio: 1.75, shadowMap: 2048, bloom: true, decor: 1, ambientFx: true,
    grass: [
      { size: 52, spacing: 0.115, inner: 0, scale: 1 },
      { size: 160, spacing: 0.4, inner: 21.5, scale: 1.3 },
    ],
  },
};

/** Auto mode: average frame time (ms) above this for a few seconds steps quality down. */
export const AUTO = { slowMs: 25, window: 3, settle: 2.5 };

const KEY = 'spellhand.quality';

export function loadQualityPref(): QualityPref {
  try {
    const v = localStorage.getItem(KEY) as QualityPref | null;
    if (v && QUALITY_PREFS.includes(v)) return v;
  } catch { /* private mode */ }
  return 'auto';
}

export function saveQualityPref(p: QualityPref) {
  try {
    localStorage.setItem(KEY, p);
  } catch { /* private mode */ }
}

/** Where auto mode starts: high on desktops, medium on phones/tablets and low-core machines. */
export function autoStartLevel(): QualityLevel {
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const cores = navigator.hardwareConcurrency || 4;
  return coarse || cores <= 4 ? 'medium' : 'high';
}

/** Watches frame times and asks for a lower level when the game is struggling. */
export class FpsWatch {
  private sum = 0;
  private n = 0;
  private t = 0;
  private settle: number = AUTO.settle;
  fps = 60;

  /** Call every frame with the real frame time in seconds. Returns true when it's too slow. */
  sample(dt: number, measuring: boolean): boolean {
    // Background tabs/hidden panes throttle to a few fps: that's not the game being slow.
    if (dt > 0.2 || dt <= 0) return false;
    this.sum += dt;
    this.n++;
    this.t += dt;
    if (this.t < AUTO.window) return false;
    const avgMs = (this.sum / this.n) * 1000;
    this.fps = 1000 / avgMs;
    this.sum = this.n = this.t = 0;
    if (!measuring) return false;
    if (this.settle > 0) {
      this.settle -= AUTO.window;
      return false;
    }
    return avgMs > AUTO.slowMs;
  }

  /** Ignore the next stretch (just after a change, things are still loading). */
  reset() {
    this.sum = this.n = this.t = 0;
    this.settle = AUTO.settle;
  }
}
