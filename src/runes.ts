/**
 * Rune drawing: recognise shapes drawn in the air (or with the mouse).
 * Uses the "$1 Unistroke Recognizer" (Wobbrock et al.): resample the stroke,
 * rotate/scale/centre it, then compare against templates.
 * To add a rune, add a template in addDefaults() and handle its name in main.ts.
 */

export interface Pt {
  x: number;
  y: number;
}
export interface RuneResult {
  name: string;
  score: number; // 0..1, higher is a better match
}

const NUM = 64;
const SQ = 250;
const HALF_DIAG = 0.5 * Math.sqrt(2 * SQ * SQ);
const RANGE = (45 * Math.PI) / 180;
const PREC = (2 * Math.PI) / 180;
const PHI = 0.5 * (-1 + Math.sqrt(5));

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
export function pathLength(pts: Pt[]) {
  let d = 0;
  for (let i = 1; i < pts.length; i++) d += dist(pts[i - 1], pts[i]);
  return d;
}
function centroid(pts: Pt[]): Pt {
  let x = 0, y = 0;
  for (const p of pts) { x += p.x; y += p.y; }
  return { x: x / pts.length, y: y / pts.length };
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
function rotateBy(pts: Pt[], a: number): Pt[] {
  const c = centroid(pts), cos = Math.cos(a), sin = Math.sin(a);
  return pts.map((p) => ({ x: (p.x - c.x) * cos - (p.y - c.y) * sin + c.x, y: (p.x - c.x) * sin + (p.y - c.y) * cos + c.y }));
}
function normalize(raw: Pt[]): Pt[] {
  let pts = resample(raw, NUM);
  const c = centroid(pts);
  pts = rotateBy(pts, -Math.atan2(c.y - pts[0].y, c.x - pts[0].x));
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of pts) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  }
  const big = Math.max(maxX - minX, maxY - minY, 1e-6);
  const w = Math.max(maxX - minX, big * 0.3), h = Math.max(maxY - minY, big * 0.3);
  pts = pts.map((p) => ({ x: (p.x * SQ) / w, y: (p.y * SQ) / h }));
  const c2 = centroid(pts);
  return pts.map((p) => ({ x: p.x - c2.x, y: p.y - c2.y }));
}
function pathDistance(a: Pt[], b: Pt[]) {
  let d = 0;
  for (let i = 0; i < a.length; i++) d += dist(a[i], b[i]);
  return d / a.length;
}
function distanceAtAngle(pts: Pt[], t: Pt[], a: number) {
  return pathDistance(rotateBy(pts, a), t);
}
function distanceAtBestAngle(pts: Pt[], t: Pt[]) {
  let a = -RANGE, b = RANGE;
  let x1 = PHI * a + (1 - PHI) * b, f1 = distanceAtAngle(pts, t, x1);
  let x2 = (1 - PHI) * a + PHI * b, f2 = distanceAtAngle(pts, t, x2);
  while (Math.abs(b - a) > PREC) {
    if (f1 < f2) {
      b = x2; x2 = x1; f2 = f1;
      x1 = PHI * a + (1 - PHI) * b; f1 = distanceAtAngle(pts, t, x1);
    } else {
      a = x1; x1 = x2; f1 = f2;
      x2 = (1 - PHI) * a + PHI * b; f2 = distanceAtAngle(pts, t, x2);
    }
  }
  return Math.min(f1, f2);
}

/** Turn a polyline of corner points into a dense stroke. */
function poly(corners: number[][], steps = 16): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < corners.length - 1; i++) {
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      out.push({ x: corners[i][0] + (corners[i + 1][0] - corners[i][0]) * t, y: corners[i][1] + (corners[i + 1][1] - corners[i][1]) * t });
    }
  }
  const last = corners[corners.length - 1];
  out.push({ x: last[0], y: last[1] });
  return out;
}
function circle(start: number, dir: 1 | -1): Pt[] {
  return Array.from({ length: 48 }, (_, i) => {
    const a = start + dir * (i / 44) * Math.PI * 2; // slightly over a full turn
    return { x: Math.cos(a) * 100, y: Math.sin(a) * 100 };
  });
}

function bounds(pts: Pt[]) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of pts) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  }
  return { w: maxX - minX, h: maxY - minY };
}

/** Light smoothing so hand-tracking jitter doesn't count as wiggles. */
function smooth(pts: Pt[]): Pt[] {
  return pts.map((_, i) => {
    let x = 0, y = 0, n = 0;
    for (let k = Math.max(0, i - 2); k <= Math.min(pts.length - 1, i + 2); k++) { x += pts[k].x; y += pts[k].y; n++; }
    return { x: x / n, y: y / n };
  });
}

/** How many times the stroke turns back along one axis (ignoring moves smaller than `min`). */
function reversals(pts: Pt[], axis: 'x' | 'y', min: number) {
  let dir = 0, count = 0;
  let hi = pts[0][axis], lo = hi;
  for (const p of pts) {
    const v = p[axis];
    if (dir === 0) {
      hi = Math.max(hi, v);
      lo = Math.min(lo, v);
      if (hi - v > min) { dir = -1; lo = v; }
      else if (v - lo > min) { dir = 1; hi = v; }
    } else if (dir === 1) {
      if (v > hi) hi = v;
      else if (hi - v > min) { count++; dir = -1; lo = v; }
    } else {
      if (v < lo) lo = v;
      else if (v - lo > min) { count++; dir = 1; hi = v; }
    }
  }
  return count;
}

function isClosed(pts: Pt[]) {
  const { w, h } = bounds(pts);
  return dist(pts[0], pts[pts.length - 1]) < 0.35 * Math.max(w, h);
}

/** Zig-zag / wave detection for open strokes. Returns null if it's not clearly either. */
function openStroke(raw: Pt[]): RuneResult | null {
  const pts = smooth(raw);
  const { w, h } = bounds(pts);
  const size = Math.max(w, h);
  if (size <= 0 || dist(pts[0], pts[pts.length - 1]) < 0.6 * size) return null;
  const rx = reversals(pts, 'x', 0.14 * w + 0.04 * size); // left-right turns
  const ry = reversals(pts, 'y', 0.14 * h + 0.04 * size); // up-down turns
  // ⚡ drawn top-to-bottom: turns left/right at least twice, and is taller than (or about as tall as) it is wide
  const zig = rx >= 2 && h >= w * 0.7 && ry <= 1;
  // 〰 / W drawn sideways: turns up/down at least twice, wider than (or about as wide as) it is tall
  const wave = ry >= 2 && w >= h * 0.7 && rx <= 1;
  if (zig && !wave) return { name: 'zigzag', score: 0.92 };
  if (wave && !zig) return { name: 'wave', score: 0.92 };
  if (zig && wave) return { name: h > w ? 'zigzag' : 'wave', score: 0.85 };
  return null;
}

export class RuneRecognizer {
  private readonly templates: { name: string; pts: Pt[] }[] = [];

  constructor() {
    // ⚡ Lightning bolt: zig-zag, drawn top to bottom (and its mirror / reverse)
    const bolts = [
      [[60, 0], [12, 60], [55, 56], [6, 125]],
      [[0, 0], [48, 60], [5, 56], [54, 125]],
      [[50, 0], [5, 50], [50, 50], [0, 110]],
      [[0, 0], [45, 50], [0, 50], [45, 110]],
    ];
    for (const b of bolts) {
      this.add('zigzag', poly(b));
      this.add('zigzag', poly([...b].reverse()));
    }
    // ◯ Circle, either direction, starting anywhere common
    for (const start of [-Math.PI / 2, 0, Math.PI / 2, Math.PI]) {
      this.add('circle', circle(start, 1));
      this.add('circle', circle(start, -1));
    }
    // △ Triangle, from the top or a bottom corner, either direction
    const tri = [[50, 0], [100, 88], [0, 88]];
    for (let k = 0; k < 3; k++) {
      const c = [...tri.slice(k), ...tri.slice(0, k)];
      this.add('triangle', poly([...c, c[0]], 20));
      this.add('triangle', poly([...c, c[0]].reverse(), 20));
    }
    // 〰 Wave: a sideways S-curve (1–2 full waves), either direction
    for (const periods of [1, 1.25, 1.5, 1.75, 2]) {
      const w = Array.from({ length: 60 }, (_, i) => ({ x: (i / 59) * 200, y: 35 * Math.sin((i / 59) * Math.PI * 2 * periods) }));
      this.add('wave', w);
      this.add('wave', [...w].reverse());
      this.add('wave', w.map((p) => ({ x: p.x, y: -p.y })));
      this.add('wave', [...w].reverse().map((p) => ({ x: p.x, y: -p.y })));
    }
  }

  add(name: string, pts: Pt[]) {
    this.templates.push({ name, pts: normalize(pts) });
  }

  recognize(raw: Pt[]): RuneResult {
    if (raw.length < 5) return { name: 'none', score: 0 };
    // Open strokes (ends far apart) that wiggle back and forth are a zig-zag or a wave.
    // Template matching alone mixes these two up (it ignores which way you drew them),
    // so decide by direction: wiggles stacked downward = ⚡ zig-zag, wiggles going sideways = 〰 wave.
    const open = openStroke(raw);
    if (open) return open;
    const closed = isClosed(raw);
    const pts = normalize(raw);
    let best = Infinity, name = 'none';
    for (const t of this.templates) {
      // Closed loops can only be circles/triangles; open ones anything
      if (closed && t.name !== 'circle' && t.name !== 'triangle') continue;
      const d = distanceAtBestAngle(pts, t.pts);
      if (d < best) { best = d; name = t.name; }
    }
    return { name, score: 1 - best / HALF_DIAG };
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
