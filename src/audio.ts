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
    this.music.play(this.track);
    this.music.prime();
  }

  private music: Music | null = null;
  musicOff = localStorage.getItem('3v3.music') === '0';
  private track: Track = 'menu';
  setMusic(on: boolean) {
    this.musicOff = !on;
    localStorage.setItem('3v3.music', on ? '1' : '0');
    this.music?.setOn(on && !this.muted);
  }
  /** Switch the music track (crossfades; a no-op if it is already playing). */
  setMusicTrack(t: Track) {
    this.track = t;
    this.music?.play(t);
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

export type Track = 'menu' | 'plan' | 'battle' | 'victory' | 'defeat';

const TRACK_URL: Record<Track, string> = {
  menu: '/audio/music/menu.mp3',
  plan: '/audio/music/plan.mp3',
  battle: '/audio/music/battle.mp3',
  victory: '/audio/music/victory.mp3',
  defeat: '/audio/music/defeat.mp3',
};
/** Per-track level trims on top of the -16 LUFS normalization. */
const TRACK_GAIN: Record<Track, number> = { menu: 1, plan: 0.9, battle: 0.85, victory: 1, defeat: 1 };
const XFADE = 1.6; // seconds, between tracks
const LOOP_XFADE = 3.5; // seconds, when a track loops back onto itself

/**
 * Streaming music player for the Suno score. Two <audio> "decks" are routed
 * through WebAudio gains and crossfaded, so tracks stream (no 60 MB decoded
 * buffers on phones) and loop seamlessly by fading into a fresh copy of the
 * same track. Both decks are primed inside the unlock gesture so iOS lets us
 * start them later from non-gesture code (battle start, results).
 */
export class Music {
  private out: GainNode;
  private decks: { el: HTMLAudioElement; gain: GainNode; track: Track | null }[] = [];
  private cur = 0;
  private want: Track | null = null;
  private on = false;

  constructor(
    private ctx: AudioContext,
    dest: AudioNode,
  ) {
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.out.connect(dest);
    for (let i = 0; i < 2; i++) {
      const el = new Audio();
      el.preload = 'auto';
      el.crossOrigin = 'anonymous';
      (el as HTMLAudioElement & { playsInline?: boolean }).playsInline = true;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      ctx.createMediaElementSource(el).connect(gain).connect(this.out);
      this.decks.push({ el, gain, track: null });
    }
    window.setInterval(() => this.tick(), 250);
  }

  /** Call inside a user gesture: lets iOS play both decks later. */
  prime() {
    for (const d of this.decks) {
      if (d.track) continue;
      d.el.src = TRACK_URL.menu;
      d.el.play().then(() => {
        if (!d.track) d.el.pause();
      }, () => {});
    }
  }

  setOn(on: boolean) {
    if (on === this.on) return;
    this.on = on;
    const t = this.ctx.currentTime;
    this.out.gain.cancelScheduledValues(t);
    this.out.gain.setTargetAtTime(on ? 0.42 : 0, t, on ? 0.6 : 0.3);
    if (on && this.want) this.start(this.want, false);
    if (!on) window.setTimeout(() => !this.on && this.decks.forEach((d) => d.el.pause()), 1500);
  }

  play(track: Track) {
    if (this.want === track) return;
    this.want = track;
    if (this.on) this.start(track, false);
  }

  private start(track: Track, loop: boolean) {
    const from = this.decks[this.cur];
    if (!loop && from.track === track && !from.el.paused) return;
    const nextIdx = 1 - this.cur;
    const to = this.decks[nextIdx];
    const fade = loop ? LOOP_XFADE : XFADE;
    const t = this.ctx.currentTime;
    // fade out the outgoing deck
    from.gain.gain.cancelScheduledValues(t);
    from.gain.gain.setValueAtTime(from.gain.gain.value, t);
    from.gain.gain.linearRampToValueAtTime(0, t + fade);
    const fromEl = from.el;
    window.setTimeout(() => {
      if (this.decks[this.cur] !== from) fromEl.pause();
    }, fade * 1000 + 100);
    // fade in the new one
    to.track = track;
    if (!to.el.src.endsWith(TRACK_URL[track])) to.el.src = TRACK_URL[track];
    to.el.currentTime = 0;
    to.gain.gain.cancelScheduledValues(t);
    to.gain.gain.setValueAtTime(0, t);
    to.gain.gain.linearRampToValueAtTime(TRACK_GAIN[track], t + fade);
    void to.el.play().catch(() => {});
    this.cur = nextIdx;
  }

  /** Loop the current track by crossfading into a fresh copy near its end. */
  private tick() {
    if (!this.on || !this.want) return;
    const d = this.decks[this.cur];
    if (d.track !== this.want) return;
    const dur = d.el.duration;
    if (!isFinite(dur) || dur < LOOP_XFADE * 3) return;
    if (d.el.ended || d.el.currentTime > dur - LOOP_XFADE - 0.3) this.start(this.want, true);
  }
}

export const sfx = new Sfx();
