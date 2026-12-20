/**
 * The sound engine: one Web Audio context, a music bus and an effects bus, a shared reverb,
 * and a few synth voices everything else is built from. No audio files: every sound is made here.
 */

export interface AudioSettings {
  music: number;
  sfx: number;
  muted: boolean;
}

const SETTINGS_KEY = 'tower-and-town-audio-v1';
const DEFAULTS: AudioSettings = { music: 0.5, sfx: 0.7, muted: false };

export function loadSettings(): AudioSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const s = JSON.parse(raw) as Partial<AudioSettings>;
      return {
        music: clamp01(typeof s.music === 'number' ? s.music : DEFAULTS.music),
        sfx: clamp01(typeof s.sfx === 'number' ? s.sfx : DEFAULTS.sfx),
        muted: !!s.muted,
      };
    }
  } catch { /* storage unavailable */ }
  return { ...DEFAULTS };
}

export function saveSettings(s: AudioSettings): void {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch { /* storage unavailable */ }
}

export function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

/** Frequency of a MIDI note number. */
export function mtof(m: number): number {
  return 440 * Math.pow(2, (m - 69) / 12);
}

export class Engine {
  ctx: AudioContext | null = null;
  master!: GainNode;
  music!: GainNode;
  sfx!: GainNode;
  /** Send into the shared reverb. */
  wet!: GainNode;
  settings: AudioSettings = loadSettings();
  private noiseBuf: AudioBuffer | null = null;
  private readyCbs: Array<() => void> = [];

  /** Creates the context on the first user gesture (browsers refuse sound before one). */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended' && !document.hidden) void this.ctx.resume();
      return;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);
    this.music = ctx.createGain();
    this.sfx = ctx.createGain();
    this.music.connect(this.master);
    this.sfx.connect(this.master);
    const verb = ctx.createConvolver();
    verb.buffer = this.impulse(2.6, 2.2);
    this.wet = ctx.createGain();
    this.wet.gain.value = 0.9;
    this.wet.connect(verb).connect(this.master);
    this.apply();
    for (const cb of this.readyCbs) cb();
    this.readyCbs = [];
  }

  onReady(cb: () => void): void {
    if (this.ctx) cb();
    else this.readyCbs.push(cb);
  }

  /** Pushes the current volume settings onto the buses. */
  apply(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const m = this.settings.muted ? 0 : 1;
    // Squared so the sliders feel even to the ear.
    this.music.gain.setTargetAtTime(m * this.settings.music ** 2 * 0.9, t, 0.05);
    this.sfx.gain.setTargetAtTime(m * this.settings.sfx ** 2 * 2, t, 0.05);
  }

  set(s: Partial<AudioSettings>): void {
    this.settings = { ...this.settings, ...s };
    saveSettings(this.settings);
    this.apply();
  }

  get now(): number {
    return this.ctx?.currentTime ?? 0;
  }

  /** A decaying stereo noise burst, the room every sound shares. */
  private impulse(seconds: number, decay: number): AudioBuffer {
    const ctx = this.ctx!;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return buf;
  }

  noise(): AudioBuffer {
    if (!this.noiseBuf) {
      const ctx = this.ctx!;
      const len = ctx.sampleRate * 2;
      this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    return this.noiseBuf;
  }

  /** An output node that also feeds the reverb by `send`, panned by `pan`. Disconnects itself after `until`. */
  out(dest: AudioNode, send = 0, pan = 0): GainNode {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    let node: AudioNode = g;
    if (pan) {
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      g.connect(p);
      node = p;
    }
    node.connect(dest);
    if (send > 0) {
      const s = ctx.createGain();
      s.gain.value = send;
      node.connect(s).connect(this.wet);
    }
    return g;
  }
}

export interface ToneOpts {
  type?: OscillatorType;
  freq: number;
  /** Slide to this frequency over the note. */
  to?: number;
  t: number;
  dur: number;
  gain: number;
  attack?: number;
  detune?: number;
  /** Optional lowpass cutoff, and where it ends up. */
  cutoff?: number;
  cutoffTo?: number;
  q?: number;
  send?: number;
  pan?: number;
}

/** One enveloped oscillator note. */
export function tone(e: Engine, dest: AudioNode, o: ToneOpts): void {
  const ctx = e.ctx!;
  const osc = ctx.createOscillator();
  osc.type = o.type ?? 'sine';
  osc.frequency.setValueAtTime(o.freq, o.t);
  if (o.to) osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.to), o.t + o.dur);
  if (o.detune) osc.detune.value = o.detune;
  const env = ctx.createGain();
  const a = o.attack ?? 0.005;
  env.gain.setValueAtTime(0.0001, o.t);
  env.gain.linearRampToValueAtTime(o.gain, o.t + a);
  env.gain.exponentialRampToValueAtTime(0.0001, o.t + Math.max(a + 0.01, o.dur));
  let src: AudioNode = osc;
  if (o.cutoff) {
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = o.q ?? 0.7;
    f.frequency.setValueAtTime(o.cutoff, o.t);
    if (o.cutoffTo) f.frequency.exponentialRampToValueAtTime(Math.max(20, o.cutoffTo), o.t + o.dur);
    osc.connect(f);
    src = f;
  }
  const out = e.out(dest, o.send ?? 0, o.pan ?? 0);
  src.connect(env).connect(out);
  osc.start(o.t);
  osc.stop(o.t + o.dur + 0.05);
  osc.onended = () => { out.disconnect(); };
}

export interface NoiseOpts {
  t: number;
  dur: number;
  gain: number;
  type?: BiquadFilterType;
  freq: number;
  to?: number;
  q?: number;
  attack?: number;
  send?: number;
  pan?: number;
}

/** A filtered, enveloped noise burst. */
export function noise(e: Engine, dest: AudioNode, o: NoiseOpts): void {
  const ctx = e.ctx!;
  const src = ctx.createBufferSource();
  src.buffer = e.noise();
  src.loop = true;
  const f = ctx.createBiquadFilter();
  f.type = o.type ?? 'bandpass';
  f.Q.value = o.q ?? 1;
  f.frequency.setValueAtTime(o.freq, o.t);
  if (o.to) f.frequency.exponentialRampToValueAtTime(Math.max(20, o.to), o.t + o.dur);
  const env = ctx.createGain();
  const a = o.attack ?? 0.002;
  env.gain.setValueAtTime(0.0001, o.t);
  env.gain.linearRampToValueAtTime(o.gain, o.t + a);
  env.gain.exponentialRampToValueAtTime(0.0001, o.t + Math.max(a + 0.01, o.dur));
  const out = e.out(dest, o.send ?? 0, o.pan ?? 0);
  src.connect(f).connect(env).connect(out);
  src.start(o.t, Math.random() * 1.5);
  src.stop(o.t + o.dur + 0.05);
  src.onended = () => { out.disconnect(); };
}

/** A plucked string: a bright attack that darkens quickly. */
export function pluck(e: Engine, dest: AudioNode, freq: number, t: number, gain: number, dur = 1.2, send = 0.25, pan = 0): void {
  tone(e, dest, { type: 'triangle', freq, t, dur, gain, attack: 0.003, cutoff: freq * 8, cutoffTo: freq * 1.5, send, pan });
  tone(e, dest, { type: 'sawtooth', freq, t, dur: dur * 0.4, gain: gain * 0.25, attack: 0.002, cutoff: freq * 6, cutoffTo: freq, detune: 4, send, pan });
}

/** A struck bell: a few inharmonic partials, the high ones dying first. */
export function bell(e: Engine, dest: AudioNode, freq: number, t: number, gain: number, dur = 3, send = 0.5, pan = 0): void {
  const partials: Array<[number, number, number]> = [[0.5, 0.35, 1], [1, 1, 1], [2.02, 0.5, 0.6], [2.74, 0.35, 0.45], [4.13, 0.2, 0.3], [5.43, 0.12, 0.2]];
  for (const [ratio, g, d] of partials) tone(e, dest, { freq: freq * ratio, t, dur: dur * d, gain: gain * g, attack: 0.002, send, pan });
}
