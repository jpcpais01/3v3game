/**
 * Procedural sound effects with WebAudio: no audio files to download.
 * Each effect is a tiny synth recipe (noise bursts, pitched sweeps, FM zaps).
 */
type Recipe = (ctx: AudioContext, out: AudioNode, t: number, v: number) => void;

let noiseBuf: AudioBuffer | null = null;
function noise(ctx: AudioContext) {
  if (noiseBuf) return noiseBuf;
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return noiseBuf;
}

function env(ctx: AudioContext, t: number, a: number, d: number, peak: number) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  return g;
}

function nz(ctx: AudioContext, out: AudioNode, t: number, dur: number, peak: number, type: BiquadFilterType, f0: number, f1: number, q = 1, attack = 0.005) {
  const s = ctx.createBufferSource();
  s.buffer = noise(ctx);
  s.playbackRate.value = 0.8 + Math.random() * 0.4;
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.Q.value = q;
  f.frequency.setValueAtTime(f0, t);
  f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  const g = env(ctx, t, attack, dur, peak);
  s.connect(f).connect(g).connect(out);
  s.start(t, Math.random());
  s.stop(t + dur + attack + 0.05);
}

function tone(ctx: AudioContext, out: AudioNode, t: number, dur: number, peak: number, type: OscillatorType, f0: number, f1: number, attack = 0.005) {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  const g = env(ctx, t, attack, dur, peak);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + dur + attack + 0.05);
}

const R: Record<string, Recipe> = {
  hit: (c, o, t, v) => {
    nz(c, o, t, 0.09, 0.5 * v, 'bandpass', 1800, 600, 1.2);
    tone(c, o, t, 0.08, 0.25 * v, 'sine', 180, 70);
  },
  hitMagic: (c, o, t, v) => {
    nz(c, o, t, 0.12, 0.3 * v, 'bandpass', 3000, 900, 3);
    tone(c, o, t, 0.12, 0.15 * v, 'triangle', 900, 300);
  },
  crit: (c, o, t, v) => {
    nz(c, o, t, 0.16, 0.7 * v, 'highpass', 2500, 900, 0.7);
    tone(c, o, t, 0.2, 0.3 * v, 'sawtooth', 220, 60);
  },
  swordSwing: (c, o, t, v) => nz(c, o, t, 0.22, 0.45 * v, 'bandpass', 700, 2600, 2.5, 0.04),
  daggerSwing: (c, o, t, v) => nz(c, o, t, 0.12, 0.35 * v, 'bandpass', 1500, 4000, 3, 0.02),
  bow: (c, o, t, v) => {
    tone(c, o, t, 0.12, 0.25 * v, 'triangle', 420, 160);
    nz(c, o, t, 0.15, 0.25 * v, 'highpass', 4000, 2000, 1);
  },
  bowDraw: (c, o, t, v) => nz(c, o, t, 0.2, 0.12 * v, 'bandpass', 800, 1600, 6, 0.08),
  throw: (c, o, t, v) => nz(c, o, t, 0.12, 0.2 * v, 'bandpass', 900, 2200, 2, 0.02),
  whooshFire: (c, o, t, v) => {
    nz(c, o, t, 0.4, 0.45 * v, 'lowpass', 600, 3000, 1, 0.05);
    nz(c, o, t, 0.3, 0.2 * v, 'bandpass', 2000, 500, 1.5, 0.02);
  },
  explosion: (c, o, t, v) => {
    nz(c, o, t, 0.7, 0.9 * v, 'lowpass', 1800, 80, 0.8);
    tone(c, o, t, 0.5, 0.6 * v, 'sine', 110, 35);
  },
  meteorFall: (c, o, t, v) => nz(c, o, t, 0.9, 0.35 * v, 'bandpass', 300, 1800, 1.5, 0.6),
  meteorImpact: (c, o, t, v) => {
    nz(c, o, t, 1.4, 1.0 * v, 'lowpass', 2500, 50, 0.7);
    tone(c, o, t, 0.9, 0.9 * v, 'sine', 90, 28);
    nz(c, o, t + 0.05, 0.8, 0.3 * v, 'highpass', 3000, 800, 0.5);
  },
  shield: (c, o, t, v) => {
    tone(c, o, t, 0.35, 0.18 * v, 'sine', 600, 900, 0.01);
    tone(c, o, t + 0.04, 0.35, 0.12 * v, 'sine', 900, 1350, 0.01);
  },
  cast: (c, o, t, v) => {
    tone(c, o, t, 0.3, 0.12 * v, 'triangle', 300, 900, 0.05);
    nz(c, o, t, 0.3, 0.12 * v, 'bandpass', 1200, 3000, 4, 0.1);
  },
  special: (c, o, t, v) => {
    tone(c, o, t, 0.6, 0.25 * v, 'sawtooth', 110, 440, 0.1);
    tone(c, o, t, 0.6, 0.2 * v, 'sine', 220, 880, 0.1);
    nz(c, o, t, 0.6, 0.3 * v, 'bandpass', 500, 4000, 2, 0.3);
  },
  charge: (c, o, t, v) => nz(c, o, t, 0.4, 0.4 * v, 'lowpass', 300, 1200, 1, 0.1),
  bash: (c, o, t, v) => {
    nz(c, o, t, 0.25, 0.8 * v, 'lowpass', 2000, 200, 1);
    tone(c, o, t, 0.25, 0.4 * v, 'square', 160, 60);
    tone(c, o, t, 0.6, 0.15 * v, 'sine', 1200, 1100);
  },
  slam: (c, o, t, v) => {
    nz(c, o, t, 0.9, 1.0 * v, 'lowpass', 1500, 40, 0.7);
    tone(c, o, t, 0.8, 0.8 * v, 'sine', 80, 30);
    tone(c, o, t, 1.2, 0.18 * v, 'sine', 880, 870);
    tone(c, o, t, 1.2, 0.14 * v, 'sine', 1320, 1310);
  },
  stun: (c, o, t, v) => tone(c, o, t, 0.25, 0.12 * v, 'sine', 1600, 1200),
  death: (c, o, t, v) => {
    tone(c, o, t, 0.8, 0.25 * v, 'triangle', 400, 80, 0.02);
    nz(c, o, t, 0.6, 0.2 * v, 'lowpass', 1000, 100, 1);
  },
  blink: (c, o, t, v) => {
    tone(c, o, t, 0.25, 0.18 * v, 'sine', 1400, 200);
    nz(c, o, t, 0.25, 0.2 * v, 'highpass', 5000, 1500, 1);
  },
  eclipse: (c, o, t, v) => {
    nz(c, o, t, 0.15, 0.5 * v, 'bandpass', 2500, 6000, 3, 0.01);
    tone(c, o, t, 0.15, 0.2 * v, 'sawtooth', 700, 120);
  },
  gale: (c, o, t, v) => {
    nz(c, o, t, 0.6, 0.6 * v, 'bandpass', 600, 3500, 2, 0.02);
    tone(c, o, t, 0.4, 0.15 * v, 'triangle', 900, 300);
  },
  thunderRoll: (c, o, t, v) => nz(c, o, t, 2.0, 0.45 * v, 'lowpass', 220, 60, 0.7, 0.4),
  thunder: (c, o, t, v) => {
    nz(c, o, t, 0.08, 0.9 * v, 'highpass', 4000, 2000, 0.5, 0.002);
    nz(c, o, t + 0.03, 1.1, 0.8 * v, 'lowpass', 900, 50, 0.6);
  },
  zap: (c, o, t, v) => {
    tone(c, o, t, 0.12, 0.15 * v, 'sawtooth', 2400, 600);
    nz(c, o, t, 0.1, 0.2 * v, 'highpass', 6000, 3000, 1);
  },
  vines: (c, o, t, v) => {
    nz(c, o, t, 0.35, 0.4 * v, 'lowpass', 400, 1200, 2, 0.05);
    nz(c, o, t + 0.1, 0.3, 0.25 * v, 'bandpass', 1500, 600, 4);
  },
  heal: (c, o, t, v) => {
    tone(c, o, t, 0.5, 0.1 * v, 'sine', 880, 1320, 0.02);
    tone(c, o, t + 0.08, 0.5, 0.08 * v, 'sine', 1320, 1760, 0.02);
  },
  grove: (c, o, t, v) => {
    for (let i = 0; i < 4; i++) tone(c, o, t + i * 0.09, 0.9, 0.08 * v, 'sine', [523, 659, 784, 1047][i], [523, 659, 784, 1047][i] * 1.01, 0.03);
    nz(c, o, t, 1.0, 0.15 * v, 'bandpass', 2000, 5000, 1, 0.3);
  },
  click: (c, o, t, v) => tone(c, o, t, 0.06, 0.2 * v, 'triangle', 1200, 900),
  place: (c, o, t, v) => {
    tone(c, o, t, 0.12, 0.25 * v, 'sine', 300, 150);
    nz(c, o, t, 0.1, 0.25 * v, 'lowpass', 1200, 300, 1);
  },
  pick: (c, o, t, v) => tone(c, o, t, 0.1, 0.18 * v, 'sine', 500, 800),
  fight: (c, o, t, v) => {
    tone(c, o, t, 0.9, 0.3 * v, 'sawtooth', 130, 130, 0.01);
    tone(c, o, t, 0.9, 0.25 * v, 'sawtooth', 196, 196, 0.01);
    nz(c, o, t, 0.9, 0.5 * v, 'lowpass', 3000, 100, 0.7);
  },
  victory: (c, o, t, v) => {
    [523, 659, 784, 1047].forEach((f, i) => tone(c, o, t + i * 0.12, 0.6, 0.18 * v, 'triangle', f, f, 0.01));
  },
  defeat: (c, o, t, v) => {
    [392, 330, 262, 196].forEach((f, i) => tone(c, o, t + i * 0.16, 0.7, 0.16 * v, 'triangle', f, f * 0.98, 0.01));
  },
};

class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private last = new Map<string, number>();
  muted = localStorage.getItem('3v3.muted') === '1';

  /** Must be called from a user gesture (mobile autoplay rules). */
  unlock() {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.55;
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.master.connect(comp).connect(this.ctx.destination);
    this.startAmbient();
  }

  setMuted(m: boolean) {
    this.muted = m;
    localStorage.setItem('3v3.muted', m ? '1' : '0');
    if (this.master) this.master.gain.value = m ? 0 : 0.55;
  }

  play(name: string, vol = 1) {
    const ctx = this.ctx;
    if (!ctx || !this.master || this.muted) return;
    const r = R[name];
    if (!r) return;
    const now = ctx.currentTime;
    // avoid machine-gunning the same sound
    const prev = this.last.get(name) ?? 0;
    if (now - prev < 0.035) return;
    this.last.set(name, now);
    r(ctx, this.master, now + 0.005, vol);
  }

  /** Gentle sea wind + water lapping bed. */
  private startAmbient() {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = noise(ctx);
    src.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 420;
    const g = ctx.createGain();
    g.gain.value = 0.05;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.13;
    const lfoG = ctx.createGain();
    lfoG.gain.value = 0.025;
    lfo.connect(lfoG).connect(g.gain);
    src.connect(lp).connect(g).connect(this.master!);
    src.start();
    lfo.start();
  }
}

export const sfx = new Sfx();
