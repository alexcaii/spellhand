/**
 * Rune drawing: recognise shapes drawn in the air (or with the mouse).
 * Three runes, from simple to hard, unlocked by better hands:
 *   ◯ circle  (Goblin Hand)  one smooth loop
 *   ☆ star    (Wizard Hand)  a five-pointed star in one stroke
 *   ꩜ spiral  (Demon Hand)   two turns winding in (or out)
 * Instead of matching templates, the stroke is measured: how much it turns in total,
 * how many sharp corners it has, whether it ends where it began, and whether it winds
 * in toward its centre. That makes it forgiving of wobbly hand-tracking and any size,
 * rotation or drawing direction.
 */

export interface Pt {
  x: number;
  y: number;
}
export interface RuneResult {
  name: string;
  score: number; // 0..1, higher is a better match
  /** Why it was rejected (for hints). */
  why?: string;
}

/** Tuning for the rune reader. */
export const RUNE = {
  cornerTurn: 1.35, // radians turned within a few samples to count as a sharp corner (~77°)
  circleTurns: [0.72, 1.45], // full turns a circle may make
  spiralTurns: 1.3, // at least this many turns for a spiral
  spiralRatio: 1.7, // outer radius ÷ inner radius
  closeGap: 0.45, // ends this close (× size) count as closed
};

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
export function pathLength(pts: Pt[]) {
  let d = 0;
  for (let i = 1; i < pts.length; i++) d += dist(pts[i - 1], pts[i]);
  return d;
}
function resample(input: Pt[], n: number): Pt[] {
  const pts = input.map((p) => ({ ...p }));
  const I = pathLength(pts) / (n - 1);
  let D = 0;
  const out: Pt[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const d = dist(pts[i - 1], pts[i]);
    if (D + d >= I && d > 0) {
      const q = { x: pts[i - 1].x + ((I - D) / d) * (pts[i].x - pts[i - 1].x), y: pts[i - 1].y + ((I - D) / d) * (pts[i].y - pts[i - 1].y) };
      out.push(q);
      pts.splice(i, 0, q);
      D = 0;
    } else D += d;
  }
  while (out.length < n) out.push(pts[pts.length - 1]);
  return out.slice(0, n);
}
/** Light smoothing so hand-tracking jitter doesn't count as corners. */
function smooth(pts: Pt[], k = 2): Pt[] {
  return pts.map((_, i) => {
    let x = 0, y = 0, n = 0;
    for (let j = Math.max(0, i - k); j <= Math.min(pts.length - 1, i + k); j++) { x += pts[j].x; y += pts[j].y; n++; }
    return { x: x / n, y: y / n };
  });
}
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export interface StrokeInfo {
  /** Signed total turning, in full turns. */
  turns: number;
  corners: number;
  closed: boolean;
  /** Radius at the wide end ÷ radius at the narrow end (spirals wind in). */
  ratio: number;
}

/** Measure a stroke (exported for the dev console / tests). */
export function measure(raw: Pt[]): StrokeInfo {
  const N = 72;
  const pts = smooth(resample(smooth(raw, 1), N), 1);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of pts) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  }
  const size = Math.max(maxX - minX, maxY - minY, 1e-6);
  const dirs: number[] = [];
  for (let i = 0; i < N - 1; i++) dirs.push(Math.atan2(pts[i + 1].y - pts[i].y, pts[i + 1].x - pts[i].x));
  const turn: number[] = [];
  for (let i = 0; i < dirs.length - 1; i++) turn.push(wrap(dirs[i + 1] - dirs[i]));
  const total = turn.reduce((a, b) => a + b, 0);
  const sum = (a: number, b: number) => {
    let t = 0;
    for (let i = Math.max(0, a); i <= Math.min(turn.length - 1, b); i++) t += turn[i];
    return t;
  };
  // A corner turns a lot in a few samples, with straight-ish stroke on both sides of it
  // (that's what separates a star's points from the tight middle of a spiral).
  let corners = 0;
  let last = -99;
  for (let i = 0; i < turn.length; i++) {
    const w = Math.abs(sum(i - 2, i + 2));
    if (w < RUNE.cornerTurn) continue;
    const sides = (Math.abs(sum(i - 8, i - 3)) + Math.abs(sum(i + 3, i + 8))) / 2;
    if (sides > w * 0.45) continue;
    // Only the strongest sample of each corner counts
    if (Math.abs(sum(i - 3, i + 1)) > w || Math.abs(sum(i - 1, i + 3)) > w) continue;
    if (i - last < 4) continue;
    corners++;
    last = i;
  }
  let cx = 0, cy = 0;
  for (const p of pts) { cx += p.x; cy += p.y; }
  cx /= N; cy /= N;
  const r = pts.map((p) => Math.hypot(p.x - cx, p.y - cy));
  const k = Math.round(N * 0.15);
  const head = r.slice(0, k).reduce((a, b) => a + b, 0) / k;
  const tail = r.slice(-k).reduce((a, b) => a + b, 0) / k;
  return {
    turns: total / (Math.PI * 2),
    corners,
    closed: dist(pts[0], pts[N - 1]) < RUNE.closeGap * size,
    ratio: Math.max(head, tail) / Math.max(1e-6, Math.min(head, tail)),
  };
}

export class RuneRecognizer {
  recognize(raw: Pt[]): RuneResult {
    if (raw.length < 6) return { name: 'none', score: 0 };
    const m = measure(raw);
    const turns = Math.abs(m.turns);
    // ☆ five sharp points; a perfect star turns twice around
    if (m.corners >= 4 && turns > 1.4 && turns < 2.8) return { name: 'star', score: m.corners === 5 ? 0.95 : 0.85 };
    // ꩜ winds around and in toward the middle
    if (m.corners <= 2 && turns >= RUNE.spiralTurns && m.ratio >= RUNE.spiralRatio) return { name: 'spiral', score: 0.9 };
    // ◯ one smooth loop that comes back to the start
    if (m.corners <= 1 && turns >= RUNE.circleTurns[0] && turns <= RUNE.circleTurns[1] && (m.closed || turns >= 0.95) && m.ratio < RUNE.spiralRatio + 0.4) return { name: 'circle', score: 0.92 };
    let why = 'Try again';
    if (m.corners >= 3 && turns < 1.4) why = m.corners === 3 ? 'That looks like a triangle — draw a five-pointed star ☆' : 'Not quite a star — keep the points sharp';
    else if (turns > RUNE.circleTurns[1] && m.ratio < RUNE.spiralRatio) why = 'Spiral inward — make each loop smaller';
    else if (turns < RUNE.circleTurns[0]) why = 'Close the loop all the way round';
    return { name: 'none', score: 0, why };
  }
}

/** Draws the glowing stroke on a 2D canvas laid over the game. Points are 0..1 screen coords. */
export class RuneOverlay {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly fading: { pts: Pt[]; t: number; color: string }[] = [];

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    this.resize();
  }

  resize() {
    const dpr = Math.min(devicePixelRatio, 2);
    this.canvas.width = innerWidth * dpr;
    this.canvas.height = innerHeight * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  release(pts: Pt[], ok: boolean) {
    this.fading.push({ pts, t: 1, color: ok ? '#ffe28a' : '#ff6b7a' });
  }

  render(dt: number, live: Pt[] | null) {
    const { ctx } = this;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (let i = this.fading.length - 1; i >= 0; i--) {
      const f = this.fading[i];
      f.t -= dt * 1.6;
      if (f.t <= 0) { this.fading.splice(i, 1); continue; }
      this.stroke(f.pts, f.color, f.t, 1 + (1 - f.t) * 0.6);
    }
    if (live && live.length > 1) {
      this.stroke(live, '#bfe8ff', 1, 1);
      const p = live[live.length - 1];
      ctx.fillStyle = '#ffffff';
      ctx.shadowBlur = 24;
      ctx.shadowColor = '#9fdcff';
      ctx.beginPath();
      ctx.arc(p.x * innerWidth, p.y * innerHeight, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    }
  }

  private stroke(pts: Pt[], color: string, alpha: number, widthScale: number) {
    const { ctx } = this;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.shadowColor = color;
    ctx.shadowBlur = 22;
    for (const [w, c] of [[14 * widthScale, color], [5 * widthScale, '#ffffff']] as const) {
      ctx.strokeStyle = c;
      ctx.lineWidth = w;
      ctx.beginPath();
      pts.forEach((p, i) => (i ? ctx.lineTo(p.x * innerWidth, p.y * innerHeight) : ctx.moveTo(p.x * innerWidth, p.y * innerHeight)));
      ctx.stroke();
    }
    ctx.restore();
  }
}
