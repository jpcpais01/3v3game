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
  // announcer-style stab for First Blood / multi-kills: rising brass fifth + shimmer
  callout: (c, o, t, v) => {
    [196, 294, 392].forEach((f, i) => tone(c, o, t + i * 0.035, 0.55, 0.12 * v, 'sawtooth', f, f * 1.01, 0.01));
    tone(c, o, t + 0.1, 0.5, 0.1 * v, 'triangle', 784, 1568, 0.02);
    nz(c, o, t, 0.45, 0.25 * v, 'highpass', 4000, 9000, 0.7, 0.02);
  },
  // short bright chime when someone falls
  kill: (c, o, t, v) => {
    tone(c, o, t, 0.35, 0.12 * v, 'triangle', 988, 988, 0.005);
    tone(c, o, t + 0.06, 0.4, 0.1 * v, 'triangle', 1318, 1318, 0.005);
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
    this.music = new Music(this.ctx, comp);
    this.music.setOn(!this.musicOff && !this.muted);
    this.music.setMood(this.mood);
  }

  private music: Music | null = null;
  musicOff = localStorage.getItem('3v3.music') === '0';
  private mood: Mood = 'calm';
  setMusic(on: boolean) {
    this.musicOff = !on;
    localStorage.setItem('3v3.music', on ? '1' : '0');
    this.music?.setOn(on && !this.muted);
  }
  /** calm = menus and planning, battle = adds a drum pulse */
  setMood(m: Mood) {
    this.mood = m;
    this.music?.setMood(m);
  }

  setMuted(m: boolean) {
    this.muted = m;
    localStorage.setItem('3v3.muted', m ? '1' : '0');
    if (this.master) this.master.gain.value = m ? 0 : 0.55;
    this.music?.setOn(!m && !this.musicOff);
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

type Mood = 'calm' | 'battle';

/**
 * Generative score: warm pad chords and a harp-like arpeggio in D major
 * through a synthetic hall reverb; battle mood adds low war drums.
 */
export class Music {
  private out: GainNode;
  private rev: ConvolverNode;
  private wet: GainNode;
  private drums: GainNode;
  private timer = 0;
  private next = 0;
  private step = 0;
  private on = false;
  private readonly bpm = 84;
  // I – vi – IV – V  (D, Bm, G, A) voiced low-mid
  private readonly chords = [
    [50, 57, 62, 66],
    [47, 54, 59, 62],
    [43, 50, 55, 59],
    [45, 52, 57, 61],
  ];

  constructor(
    private ctx: AudioContext,
    dest: AudioNode,
  ) {
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.rev = ctx.createConvolver();
    this.rev.buffer = this.impulse(3.2);
    this.wet = ctx.createGain();
    this.wet.gain.value = 0.55;
    this.drums = ctx.createGain();
    this.drums.gain.value = 0;
    this.drums.connect(this.out);
    this.rev.connect(this.wet).connect(this.out);
    this.out.connect(dest);
  }

  private impulse(sec: number) {
    const len = Math.floor(this.ctx.sampleRate * sec);
    const b = this.ctx.createBuffer(2, len, this.ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6);
    }
    return b;
  }

  setOn(on: boolean) {
    if (on === this.on) return;
    this.on = on;
    const t = this.ctx.currentTime;
    this.out.gain.cancelScheduledValues(t);
    this.out.gain.setTargetAtTime(on ? 0.6 : 0, t, 0.8);
    if (on && !this.timer) {
      this.next = t + 0.1;
      this.timer = window.setInterval(() => this.schedule(), 120);
    } else if (!on && this.timer) {
      window.setTimeout(() => {
        if (!this.on) {
          clearInterval(this.timer);
          this.timer = 0;
        }
      }, 3000);
    }
  }

  setMood(m: Mood) {
    this.drums.gain.setTargetAtTime(m === 'battle' ? 0.9 : 0, this.ctx.currentTime, 1.2);
  }

  private hz(n: number) {
    return 440 * Math.pow(2, (n - 69) / 12);
  }

  private schedule() {
    const beat = 60 / this.bpm / 2; // eighth notes
    while (this.next < this.ctx.currentTime + 0.4) {
      const t = this.next;
      const bar = Math.floor(this.step / 8);
      const ch = this.chords[bar % 4];
      const e = this.step % 8;
      if (e === 0) for (const n of ch) this.pad(t, this.hz(n), beat * 8);
      // harp arpeggio, sparse and slightly random
      if (Math.random() < (e % 2 === 0 ? 0.8 : 0.35)) {
        const pattern = [0, 1, 2, 3, 2, 3, 1, 2];
        const n = ch[pattern[e]] + 12 + (Math.random() < 0.15 ? 12 : 0);
        this.pluck(t, this.hz(n));
      }
      if (e === 0 || e === 3 || e === 4 || (e === 7 && bar % 2 === 1)) this.drum(t, e === 0 ? 1 : 0.6);
      if (e === 4) this.drum(t, 0.35, true);
      this.next += beat;
      this.step++;
    }
  }

  private pad(t: number, f: number, dur: number) {
    const c = this.ctx;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.05, t + 1.2);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 1.5);
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 900;
    for (const det of [-7, 7]) {
      const o = c.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.detune.value = det;
      o.connect(lp);
      o.start(t);
      o.stop(t + dur + 1.6);
    }
    lp.connect(g);
    g.connect(this.rev);
    g.connect(this.out);
  }

  private pluck(t: number, f: number) {
    const c = this.ctx;
    const o = c.createOscillator();
    o.type = 'triangle';
    o.frequency.value = f;
    const o2 = c.createOscillator();
    o2.type = 'sine';
    o2.frequency.value = f * 2;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.06, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.4);
    const g2 = c.createGain();
    g2.gain.value = 0.3;
    o.connect(g);
    o2.connect(g2).connect(g);
    g.connect(this.rev);
    g.connect(this.out);
    o.start(t);
    o2.start(t);
    o.stop(t + 1.5);
    o2.stop(t + 1.5);
  }

  private drum(t: number, v: number, high = false) {
    const c = this.ctx;
    const o = c.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(high ? 180 : 95, t);
    o.frequency.exponentialRampToValueAtTime(high ? 90 : 42, t + 0.25);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.35 * v, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + (high ? 0.18 : 0.45));
    o.connect(g).connect(this.drums);
    g.connect(this.rev);
    o.start(t);
    o.stop(t + 0.5);
  }
}

export const sfx = new Sfx();
