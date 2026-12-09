// Tiny synthesized sound effects (no audio files needed).
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;

export function unlockAudio() {
  if (!ctx) {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = 0.45;
    master.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  void ctx.resume();
}

/** The shared audio context (null until the first click/key unlocks audio). */
export function audioContext(): AudioContext | null {
  return ctx;
}

function envelope(g: GainNode, t: number, peak: number, dur: number) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
}

function tone(type: OscillatorType, f0: number, f1: number, dur: number, vol: number) {
  if (!ctx || !master) return;
  const t = ctx.currentTime;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  envelope(g, t, vol, dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.05);
}

function hiss(dur: number, vol: number, f0: number, f1: number, type: BiquadFilterType = 'bandpass') {
  if (!ctx || !master || !noiseBuf) return;
  const t = ctx.currentTime;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.setValueAtTime(f0, t);
  f.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = ctx.createGain();
  envelope(g, t, vol, dur);
  src.connect(f).connect(g).connect(master);
  src.start(t, Math.random() * 0.5);
  src.stop(t + dur + 0.05);
}

export const sfx = {
  bolt() {
    tone('sawtooth', 700, 180, 0.16, 0.08);
    hiss(0.18, 0.25, 3500, 700);
  },
  zap() {
    hiss(0.4, 0.5, 7000, 1200, 'highpass');
    tone('square', 1500, 60, 0.3, 0.07);
  },
  orb() {
    tone('sine', 220, 880, 0.35, 0.18);
    hiss(0.3, 0.15, 1500, 400);
  },
  boom(size = 1) {
    hiss(0.5 + 0.5 * size, 0.35 + 0.4 * size, 1400, 60, 'lowpass');
    tone('sine', 130, 30, 0.6, 0.25 + 0.25 * size);
  },
  pop() {
    tone('triangle', 420, 1300, 0.12, 0.13);
  },
  hurt() {
    tone('sawtooth', 220, 55, 0.4, 0.2);
  },
  beam() {
    tone('sine', 300, 1800, 0.25, 0.2);
    tone('triangle', 900, 2400, 0.6, 0.12);
    hiss(0.7, 0.35, 5000, 1500);
  },
  meteor() {
    tone('sine', 1400, 200, 1.1, 0.12);
    hiss(1.1, 0.25, 600, 3000, 'bandpass');
  },
  crumble() {
    hiss(0.35 + Math.random() * 0.3, 0.22, 500 + Math.random() * 400, 90, 'lowpass');
  },
  rune() {
    tone('sine', 660, 990, 0.25, 0.12);
    tone('sine', 990, 1320, 0.35, 0.08);
  },
  fizzle() {
    hiss(0.3, 0.2, 2000, 300);
    tone('square', 300, 120, 0.2, 0.05);
  },
  shard() {
    tone('triangle', 2400, 1600, 0.12, 0.06);
    hiss(0.12, 0.12, 8000, 4000, 'highpass');
  },
  drip() {
    tone('sine', 900, 400, 0.08, 0.05);
  },
  whoosh(size = 1) {
    hiss(0.35 + size * 0.4, 0.18 + size * 0.15, 400, 2400, 'bandpass');
  },
  freeze() {
    for (const f of [1800, 2400, 3200]) tone('triangle', f, f * 1.05, 0.5, 0.05);
    hiss(0.5, 0.3, 9000, 3000, 'highpass');
  },
  splash(size = 1) {
    hiss(0.5 + size * 0.3, 0.35 * size + 0.1, 2500, 300, 'lowpass');
    tone('sine', 300, 90, 0.3, 0.1);
  },
  steam() {
    hiss(0.8, 0.22, 6000, 2000, 'highpass');
  },
  flame() {
    hiss(0.9, 0.45, 800, 3000, 'bandpass');
    tone('sawtooth', 90, 45, 0.6, 0.12);
  },
  rain() {
    hiss(2.5, 0.18, 3500, 2500, 'highpass');
  },
  thunder() {
    hiss(2.2, 0.5, 300, 60, 'lowpass');
    tone('sine', 70, 35, 1.8, 0.25);
  },
  /** Kill confirm: rising chime, higher with each combo step. */
  kill(combo = 1) {
    const f = 520 * Math.pow(1.12, Math.min(combo, 8) - 1);
    tone('triangle', f, f * 1.9, 0.18, 0.16);
    tone('sine', f * 1.5, f * 2.4, 0.28, 0.08);
    tone('sine', 160, 50, 0.25, 0.22);
  },
  hit() {
    tone('square', 1800, 1200, 0.04, 0.03);
  },
  element() {
    tone('sine', 520, 780, 0.18, 0.1);
  },
  /** A monster has spotted you: a low warbling growl. */
  notice() {
    tone('sawtooth', 110, 190, 0.22, 0.07);
    tone('square', 220, 330, 0.12, 0.03);
  },
  /** Round cleared: a bright little fanfare. */
  fanfare() {
    if (!ctx) return;
    [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => tone('triangle', f, f * 1.01, 0.35, 0.12), i * 110));
  },
  /** Picking up a coin: a bright metallic ping (pitch rises with quick pickups). */
  coin(streak = 0) {
    const f = 1500 * Math.pow(1.06, Math.min(streak, 12));
    tone('triangle', f, f * 1.01, 0.12, 0.07);
    tone('sine', f * 2.01, f * 2.0, 0.22, 0.04);
  },
  /** Coins spilling out of a monster. */
  jingle() {
    for (let i = 0; i < 4; i++) setTimeout(() => tone('triangle', 1700 + Math.random() * 900, 1650, 0.08, 0.035), i * 45);
  },
  /** Buying something in the shop. */
  buy() {
    tone('triangle', 880, 880, 0.12, 0.1);
    setTimeout(() => tone('triangle', 1320, 1320, 0.25, 0.1), 90);
    hiss(0.25, 0.08, 8000, 5000, 'highpass');
  },
  /** Not enough coins. */
  deny() {
    tone('square', 240, 180, 0.18, 0.05);
  },
  /** Stepping through a portal. */
  portal() {
    tone('sine', 180, 900, 1.2, 0.16);
    tone('sine', 270, 1350, 1.2, 0.08);
    hiss(1.3, 0.3, 300, 6000, 'bandpass');
  },
  /** Got one. */
  squelch() {
    hiss(0.25, 0.25, 900, 300, 'lowpass');
    tone('sine', 220, 520, 0.18, 0.12);
  },
  /** Flicked off a fingertip. */
  flick() {
    tone('triangle', 900, 300, 0.09, 0.12);
    hiss(0.12, 0.15, 3000, 800);
  },
  /** Wet impact. */
  splat() {
    hiss(0.35, 0.4, 1200, 150, 'lowpass');
    tone('sine', 160, 60, 0.25, 0.2);
  },
};
