/**
 * Adaptive background music, synthesized live (no audio files, all original).
 *
 *  - Calm (menu / exploring): D major. A plucked harp plays arpeggios over warm pads and a soft
 *    bass, with a little celesta melody every other phrase.
 *  - Battle (monsters close, kills, getting hurt): D minor. Taiko drums, a pulsing bass,
 *    faster harp and a string melody. Drums fade in with the danger level before the switch.
 *  - Game over: slow and sad, no drums.
 *
 * Notes are scheduled ~1.5 s ahead on the audio clock, so music keeps time even if frames stutter.
 * Tune the feel in MUSIC below.
 */

export type MusicMood = 'menu' | 'play' | 'over';
type Section = 'calm' | 'battle' | 'over';

export const MUSIC = {
  bpm: 84,
  volume: 0.55,
  /** Danger level (0..1) that switches calm → battle, and the level that switches back. */
  battleAt: 0.5,
  calmAt: 0.25,
};

interface Chord {
  bass: number;
  pad: number[];
  /** Pitch classes of the chord (0 = C … 11 = B) for melodies. */
  tones: number[];
}
const C = (bass: number, pad: number[]): Chord => ({ bass, pad, tones: [...new Set(pad.map((n) => n % 12))] });

// Calm: Dmaj7 · Bm7 · Gmaj7 · Asus4 · Dadd9 · F#m7 · G · A7
const CALM: Chord[] = [
  C(38, [62, 66, 69, 73]), C(47, [59, 62, 66, 69]), C(43, [59, 62, 66, 67]), C(45, [57, 62, 64, 69]),
  C(38, [62, 66, 69, 76]), C(42, [57, 61, 64, 66]), C(43, [59, 62, 67, 71]), C(45, [57, 61, 64, 67]),
];
// Battle: Dm · B♭ · F · C · Dm · B♭ · Gm · A
const BATTLE: Chord[] = [
  C(38, [57, 62, 65, 69]), C(46, [58, 62, 65, 70]), C(41, [57, 60, 65, 69]), C(36, [55, 60, 64, 67]),
  C(38, [57, 62, 65, 69]), C(46, [58, 62, 65, 70]), C(43, [55, 58, 62, 67]), C(45, [57, 61, 64, 69]),
];
// Game over: Dm · B♭ · Gm · A, two bars each
const OVER: Chord[] = [C(38, [57, 62, 65, 69]), C(46, [58, 62, 65, 70]), C(43, [55, 58, 62, 67]), C(45, [57, 61, 64, 69])];

const MAJOR = [2, 4, 6, 7, 9, 11, 1];
const MINOR = [2, 4, 5, 7, 9, 10, 0];

/** Melody rhythms: [start, length] in 16th notes over two bars. */
const CALM_RHYTHMS = [
  [[0, 6], [6, 2], [8, 4], [12, 4], [16, 6], [22, 2], [24, 8]],
  [[0, 4], [4, 4], [8, 8], [16, 2], [18, 2], [20, 4], [24, 8]],
  [[2, 2], [4, 4], [8, 4], [12, 2], [14, 2], [16, 12]],
  [[0, 8], [8, 2], [10, 2], [12, 4], [16, 8], [24, 8]],
];
const BATTLE_RHYTHMS = [
  [[0, 3], [3, 3], [6, 2], [8, 4], [12, 4], [16, 3], [19, 3], [22, 2], [24, 8]],
  [[0, 2], [2, 2], [4, 4], [8, 2], [10, 2], [12, 4], [16, 6], [22, 2], [24, 8]],
  [[0, 6], [6, 2], [8, 6], [14, 2], [16, 3], [19, 3], [22, 2], [24, 4], [28, 4]],
];

interface MotifNote {
  start: number;
  len: number;
  move: number; // scale steps from the previous note
  chordTone: boolean;
}

const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
const pick = <T>(a: T[]) => a[Math.floor(Math.random() * a.length)];
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

export class Music {
  private ctx: AudioContext | null = null;
  private out!: GainNode;
  private reverb!: ConvolverNode;
  private bus: Record<'pad' | 'harp' | 'bass' | 'mel' | 'drums', GainNode> = {} as never;
  private noise!: AudioBuffer;
  private readonly plucks = new Map<number, { buf: AudioBuffer; rate: number }>();
  private timer = 0;

  private nextTime = 0;
  private step = 0;
  private barInSection = -1;
  private section: Section = 'calm';
  private chord: Chord = CALM[0];
  private motif: MotifNote[] = [];
  private melPrev = 76;

  private mood: MusicMood = 'menu';
  private intensity = 0;
  private targetIntensity = 0;
  enabled = true;

  constructor() {
    try {
      this.enabled = localStorage.getItem('spellhand.music') !== 'off';
    } catch { /* private mode */ }
  }

  private get sixteenth() {
    return 60 / MUSIC.bpm / 4;
  }

  /** Start once audio is unlocked (needs a click/key press first). */
  start(ctx: AudioContext | null) {
    if (this.ctx || !ctx) return;
    this.ctx = ctx;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.ratio.value = 3;
    comp.connect(ctx.destination);
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.out.gain.setTargetAtTime(this.level(), ctx.currentTime, 1.2);
    this.out.connect(comp);

    // Hall reverb from a generated impulse response
    this.reverb = ctx.createConvolver();
    const len = Math.floor(ctx.sampleRate * 3.2);
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.8);
    }
    this.reverb.buffer = ir;
    const wet = ctx.createGain();
    wet.gain.value = 0.55;
    this.reverb.connect(wet).connect(this.out);

    const mk = (gain: number, send: number) => {
      const g = ctx.createGain();
      g.gain.value = gain;
      g.connect(this.out);
      const s = ctx.createGain();
      s.gain.value = send;
      g.connect(s).connect(this.reverb);
      return g;
    };
    this.bus = { pad: mk(0.15, 0.7), harp: mk(0.38, 0.5), bass: mk(0.32, 0.08), mel: mk(0.2, 0.6), drums: mk(0, 0.22) };

    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const nd = this.noise.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;

    this.nextTime = ctx.currentTime + 0.15;
    this.timer = window.setInterval(() => this.schedule(), 100);
    // A game tab in the background goes quiet, so two open copies never play over each other
    document.addEventListener('visibilitychange', () => this.out.gain.setTargetAtTime(this.level(), ctx.currentTime, 0.3));
    this.schedule();
  }

  /** Music volume right now: off when muted or when this tab is in the background. */
  private level() {
    return this.enabled && !document.hidden ? MUSIC.volume : 0;
  }

  setEnabled(on: boolean) {
    this.enabled = on;
    try {
      localStorage.setItem('spellhand.music', on ? 'on' : 'off');
    } catch { /* private mode */ }
    if (this.ctx) this.out.gain.setTargetAtTime(this.level(), this.ctx.currentTime, 0.4);
  }

  /** Call every frame. Intensity 0..1 = how dangerous things are right now. */
  update(dt: number, mood: MusicMood, intensity: number) {
    this.mood = mood;
    this.targetIntensity = mood === 'play' ? clamp01(intensity) : 0;
    // Rise fast, calm down slowly
    const rate = this.targetIntensity > this.intensity ? 2.5 : 0.35;
    this.intensity += (this.targetIntensity - this.intensity) * (1 - Math.exp(-dt * rate));
    if (this.ctx) {
      const drums = this.section === 'over' ? 0 : clamp01((this.intensity - 0.12) / 0.45) * 0.55;
      this.bus.drums.gain.setTargetAtTime(drums, this.ctx.currentTime, 0.3);
    }
  }

  // ---------------------------------------------------------------- scheduler
  private schedule() {
    const ctx = this.ctx!;
    const S = this.sixteenth;
    // If timers were paused for a while, skip ahead instead of playing a pile of late notes
    if (this.nextTime < ctx.currentTime - 0.05) {
      const skip = Math.ceil((ctx.currentTime - this.nextTime) / S);
      this.nextTime += skip * S;
      this.step += skip;
    }
    while (this.nextTime < ctx.currentTime + 1.5) {
      this.playStep(this.step % 16, this.nextTime);
      this.nextTime += S;
      this.step++;
    }
  }

  private wantedSection(): Section {
    if (this.mood === 'over') return 'over';
    if (this.mood === 'menu') return 'calm';
    if (this.section === 'battle') return this.intensity > MUSIC.calmAt ? 'battle' : 'calm';
    return this.intensity > MUSIC.battleAt ? 'battle' : 'calm';
  }

  private playStep(pos: number, t: number) {
    const S = this.sixteenth;
    const bar = 16 * S;
    if (pos === 0) {
      const want = this.wantedSection();
      if (want !== this.section) {
        if (want === 'battle') this.impact(t);
        this.section = want;
        this.barInSection = 0;
      } else this.barInSection++;
      const prog = this.section === 'calm' ? CALM : this.section === 'battle' ? BATTLE : OVER;
      const idx = this.section === 'over' ? Math.floor(this.barInSection / 2) % prog.length : this.barInSection % prog.length;
      this.chord = prog[idx];
      if (this.barInSection % 8 === 0) this.newMotif();
      // Pads and bass
      const padLen = this.section === 'over' && this.barInSection % 2 === 0 ? bar * 2 : bar;
      if (this.section !== 'over' || this.barInSection % 2 === 0) {
        this.pad(this.chord.pad, t, padLen, this.section === 'battle' ? 1300 : this.section === 'over' ? 650 : 950);
      }
    }
    const ch = this.chord;
    const I = this.intensity;

    // ---- bass
    if (this.section === 'battle') {
      if (pos % 2 === 0) this.bass(ch.bass + (pos === 6 || pos === 14 ? 12 : 0), t, S * 1.6, pos % 8 === 0 ? 0.9 : 0.6);
    } else if (this.section === 'calm') {
      if (pos === 0) this.bass(ch.bass, t, S * 9, 0.8);
      if (pos === 10 && this.mood === 'play') this.bass(ch.bass + 7, t, S * 5, 0.45);
    } else if (pos === 0 && this.barInSection % 2 === 0) this.bass(ch.bass, t, bar * 1.9, 0.7);

    // ---- harp arpeggios
    const pool = [...ch.pad, ...ch.pad.map((n) => n + 12)].sort((a, b) => a - b);
    if (this.section === 'battle') {
      const pat = [0, 2, 4, 6, 1, 3, 5, 7, 2, 4, 6, 4, 3, 5, 7, 5];
      this.harp(pool[pat[pos]], t, pos % 4 === 0 ? 0.55 : 0.32);
    } else if (this.section === 'calm') {
      const every = this.mood === 'menu' ? 4 : 2;
      if (pos % every === 0 && (pos === 0 || Math.random() < 0.88)) {
        const pat = [0, 2, 4, 6, 7, 6, 4, 2];
        this.harp(pool[pat[(pos / 2) % 8]], t, pos % 8 === 0 ? 0.6 : 0.42);
      }
    } else if (pos % 4 === 0) {
      const pat = [7, 5, 4, 2];
      this.harp(pool[pat[pos / 4]] - 12, t, 0.45);
    }

    // ---- melody: celesta when calm (every other 8-bar phrase), strings in battle
    const cycle = Math.floor(this.barInSection / 8);
    const playMel = this.section === 'battle' ? I > 0.45 : this.section === 'calm' ? cycle % 2 === 1 : false;
    if (playMel) {
      const u = this.barInSection % 4;
      const ls = (u % 2) * 16 + pos;
      const resolve = u === 3;
      for (const n of this.motif) {
        if (n.start !== ls) continue;
        const last = resolve && n === this.motif[this.motif.length - 1];
        const p = this.melodyPitch(n, last);
        if (this.section === 'battle') this.strings(p, t, n.len * S, 0.55);
        else this.celesta(p, t, 0.5);
      }
    }

    // ---- drums (their volume follows the danger level)
    if (this.section === 'battle') {
      if (pos === 0 || pos === 6 || pos === 8) this.taiko(t, pos === 0 ? 1 : 0.75);
      if (pos === 11 && Math.random() < 0.6) this.taiko(t, 0.45);
      if (pos === 4 || pos === 12) this.frameDrum(t, 0.7);
      if (pos % 2 === 0 || I > 0.8) this.shaker(t, pos % 4 === 2 ? 0.5 : 0.28);
    } else if (this.section === 'calm' && this.mood === 'play') {
      // Tension before a fight: a low heartbeat and a soft shaker
      if (pos === 0 || pos === 3) this.taiko(t, pos === 0 ? 0.55 : 0.35);
      if (pos % 4 === 2) this.shaker(t, 0.22);
    }
  }

  private newMotif() {
    const rhythm = pick(this.section === 'battle' ? BATTLE_RHYTHMS : CALM_RHYTHMS);
    this.motif = rhythm.map(([start, len], i) => ({
      start,
      len,
      move: i === 0 ? 0 : pick([-2, -1, -1, 1, 1, 2, 3, -3]),
      chordTone: start % 4 === 0,
    }));
    this.melPrev = this.section === 'battle' ? 74 : 78;
  }

  private melodyPitch(n: MotifNote, resolve: boolean): number {
    const lo = this.section === 'battle' ? 67 : 72, hi = this.section === 'battle' ? 84 : 88;
    let scale = this.section === 'battle' ? MINOR : MAJOR;
    if (this.section === 'battle' && this.chord.tones.includes(1)) scale = scale.map((p) => (p === 0 ? 1 : p));
    const inScale = (m: number) => scale.includes(((m % 12) + 12) % 12);
    // Move by scale steps
    let p = this.melPrev;
    const dir = Math.sign(n.move);
    for (let k = 0; k < Math.abs(n.move); k++) {
      p += dir;
      while (!inScale(p)) p += dir;
    }
    if (p < lo) p += 12;
    if (p > hi) p -= 12;
    if (n.chordTone || resolve) {
      const tones = resolve ? [this.chord.tones[0]] : this.chord.tones;
      let best = p, bd = 99;
      for (let m = p - 6; m <= p + 6; m++) {
        if (tones.includes(((m % 12) + 12) % 12) && Math.abs(m - p) < bd && m >= lo && m <= hi) {
          bd = Math.abs(m - p);
          best = m;
        }
      }
      p = best;
    }
    this.melPrev = p;
    return p;
  }

  // ---------------------------------------------------------------- instruments
  private pad(notes: number[], t: number, dur: number, bright: number) {
    const ctx = this.ctx!;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = 0.4;
    f.frequency.setValueAtTime(bright * 0.65, t);
    f.frequency.linearRampToValueAtTime(bright, t + dur * 0.6);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(1, t + Math.min(1.1, dur * 0.4));
    g.gain.setValueAtTime(1, t + dur - 0.1);
    g.gain.linearRampToValueAtTime(0, t + dur + 1.3);
    f.connect(g).connect(this.bus.pad);
    for (const n of notes) {
      for (const det of [-9, 7]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = mtof(n);
        o.detune.value = det + (Math.random() - 0.5) * 4;
        const og = ctx.createGain();
        og.gain.value = 0.09;
        o.connect(og).connect(f);
        o.start(t);
        o.stop(t + dur + 1.4);
      }
    }
  }

  /** Plucked string via Karplus-Strong, rendered once per note and cached. */
  private pluck(midi: number) {
    let p = this.plucks.get(midi);
    if (p) return p;
    const ctx = this.ctx!;
    const sr = ctx.sampleRate;
    const freq = mtof(midi);
    const N = Math.max(2, Math.round(sr / freq - 0.5));
    const rate = freq / (sr / (N + 0.5));
    const len = Math.floor(sr * 2.4);
    const buf = ctx.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    const ring = new Float32Array(N);
    for (let i = 0; i < N; i++) ring[i] = Math.random() * 2 - 1;
    for (let pass = 0; pass < 2; pass++) for (let i = 1; i < N; i++) ring[i] = (ring[i] + ring[i - 1]) * 0.5; // softer attack
    const damp = 0.9965 + Math.min(0.003, (60 - Math.min(60, midi - 40)) * 0.00005);
    let idx = 0, peak = 0;
    for (let i = 0; i < len; i++) {
      const a = ring[idx], b = ring[(idx + 1) % N];
      d[i] = a;
      ring[idx] = (a + b) * 0.5 * damp;
      idx = (idx + 1) % N;
      peak = Math.max(peak, Math.abs(a));
    }
    const k = 0.5 / (peak || 1);
    for (let i = 0; i < len; i++) d[i] *= k * (i < 64 ? i / 64 : 1);
    p = { buf, rate };
    this.plucks.set(midi, p);
    return p;
  }

  private harp(midi: number, t: number, vel: number) {
    const ctx = this.ctx!;
    const { buf, rate } = this.pluck(midi);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = vel;
    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.max(-0.6, Math.min(0.6, (midi - 66) / 24));
    src.connect(g).connect(pan).connect(this.bus.harp);
    src.start(t);
  }

  private bass(midi: number, t: number, dur: number, vel: number) {
    const ctx = this.ctx!;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 420;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vel, t + 0.02);
    g.gain.exponentialRampToValueAtTime(vel * 0.6, t + Math.min(dur, 0.4));
    g.gain.setValueAtTime(vel * 0.6, t + dur);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.2);
    f.connect(g).connect(this.bus.bass);
    for (const [type, mul, lvl] of [['sine', 1, 1], ['triangle', 2, 0.25]] as const) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = mtof(midi) * mul;
      const og = ctx.createGain();
      og.gain.value = lvl;
      o.connect(og).connect(f);
      o.start(t);
      o.stop(t + dur + 0.25);
    }
  }

  /** Soft bell (FM synthesis), like a celesta or music box. */
  private celesta(midi: number, t: number, vel: number) {
    const ctx = this.ctx!;
    const f = mtof(midi);
    const car = ctx.createOscillator();
    car.frequency.value = f;
    const mod = ctx.createOscillator();
    mod.frequency.value = f * 4;
    const idx = ctx.createGain();
    idx.gain.setValueAtTime(f * 1.2, t);
    idx.gain.exponentialRampToValueAtTime(f * 0.05, t + 0.6);
    mod.connect(idx).connect(car.frequency);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vel, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 2.4);
    car.connect(g).connect(this.bus.mel);
    car.start(t);
    mod.start(t);
    car.stop(t + 2.5);
    mod.stop(t + 2.5);
  }

  /** Bowed string section: two detuned saws, filtered, with a delayed vibrato. */
  private strings(midi: number, t: number, dur: number, vel: number) {
    const ctx = this.ctx!;
    const fr = mtof(midi);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 2100;
    f.Q.value = 0.7;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vel, t + 0.07);
    g.gain.setValueAtTime(vel, t + Math.max(0.08, dur - 0.05));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.3);
    f.connect(g).connect(this.bus.mel);
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 5.4;
    const depth = ctx.createGain();
    depth.gain.setValueAtTime(0, t);
    depth.gain.linearRampToValueAtTime(fr * 0.007, t + 0.35);
    lfo.connect(depth);
    for (const det of [-8, 8]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = fr;
      o.detune.value = det;
      depth.connect(o.frequency);
      const og = ctx.createGain();
      og.gain.value = 0.18;
      o.connect(og).connect(f);
      o.start(t);
      o.stop(t + dur + 0.35);
    }
    lfo.start(t);
    lfo.stop(t + dur + 0.35);
  }

  private noiseHit(t: number, type: BiquadFilterType, freq: number, q: number, vel: number, decay: number) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vel, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    src.connect(f).connect(g).connect(this.bus.drums);
    src.start(t, Math.random() * 1.5);
    src.stop(t + decay + 0.05);
  }

  private taiko(t: number, vel: number) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(130, t);
    o.frequency.exponentialRampToValueAtTime(48, t + 0.35);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vel, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
    o.connect(g).connect(this.bus.drums);
    o.start(t);
    o.stop(t + 1);
    this.noiseHit(t, 'lowpass', 500, 0.7, vel * 0.5, 0.12);
  }

  private frameDrum(t: number, vel: number) {
    this.noiseHit(t, 'bandpass', 1600, 0.8, vel * 0.6, 0.2);
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(230, t);
    o.frequency.exponentialRampToValueAtTime(150, t + 0.12);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vel * 0.35, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    o.connect(g).connect(this.bus.drums);
    o.start(t);
    o.stop(t + 0.2);
  }

  private shaker(t: number, vel: number) {
    this.noiseHit(t + 0.01, 'highpass', 7000, 0.5, vel * 0.35, 0.06);
  }

  /** Entering battle: a big drum hit and a cymbal wash (played even before the drums fade in). */
  private impact(t: number) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 3500;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.12, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.8);
    src.connect(f).connect(g).connect(this.out);
    src.start(t);
    src.stop(t + 1.9);
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(110, t);
    o.frequency.exponentialRampToValueAtTime(40, t + 0.5);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.0001, t);
    og.gain.exponentialRampToValueAtTime(0.45, t + 0.008);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 1.2);
    o.connect(og).connect(this.out);
    o.start(t);
    o.stop(t + 1.3);
  }

  dispose() {
    clearInterval(this.timer);
  }
}

export const music = new Music();
