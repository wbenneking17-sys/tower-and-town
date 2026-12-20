/**
 * Background music, composed for this game and played live by the synth:
 * a plucked folk waltz in town, a cold drone with far-off bells in the tower,
 * and a driving drum loop for fights (darker at night).
 */
import { Engine, bell, mtof, noise, pluck, tone } from './engine';

export type TrackId = 'town' | 'tower' | 'fight' | 'night';

export interface Mood {
  track: TrackId;
  /** 0 to 1: how close the corruption is to the town. Turns the town tune minor and dark. */
  danger: number;
  /** 0 to 1: how badly a fight is going. Drives the fight loop harder. */
  intensity: number;
}

const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const DORIAN = [0, 2, 3, 5, 7, 9, 10];
const MINOR = [0, 2, 3, 5, 7, 8, 10];
const HARMONIC = [0, 2, 3, 5, 7, 8, 11];
const PHRYGIAN = [0, 1, 3, 5, 7, 8, 10];

/** Semitones above the root for a scale degree (0 is the root, 7 the octave, negatives below). */
export function deg(scale: number[], d: number): number {
  const oct = Math.floor(d / 7);
  return oct * 12 + scale[((d % 7) + 7) % 7];
}

const rnd = Math.random;

abstract class Track {
  readonly bus: GainNode;
  /** Output level, so the tracks sit at about the same loudness. */
  abstract readonly level: number;
  step = 0;
  next = 0;
  constructor(protected e: Engine, protected mood: () => Mood) {
    this.bus = e.ctx!.createGain();
    this.bus.connect(e.music);
  }
  abstract stepDur(): number;
  abstract play(step: number, t: number): void;
  start(_t: number): void { /* drones start here */ }
  stop(_t: number): void { /* drones stop here */ }
}

// ---------- town: a waltz in D, 3/4, one step per eighth note ----------

type Bar = Array<[number | null, number]>;
/** The tune, as [scale degree, eighths]. Written for this game. */
const THEME_A: Bar[] = [
  [[4, 2], [5, 1], [4, 1], [2, 2]],
  [[0, 3], [1, 1], [2, 2]],
  [[3, 2], [2, 1], [1, 1], [3, 2]],
  [[2, 4], [null, 2]],
  [[4, 2], [5, 1], [7, 1], [6, 2]],
  [[5, 3], [4, 1], [2, 2]],
  [[3, 2], [1, 2], [-1, 2]],
  [[0, 4], [null, 2]],
];
const CHORDS_A = [0, 0, 3, 0, 0, 3, 4, 0];
const THEME_B: Bar[] = [
  [[7, 2], [6, 1], [5, 1], [4, 2]],
  [[5, 2], [3, 2], [2, 2]],
  [[4, 2], [2, 1], [4, 1], [5, 2]],
  [[4, 4], [null, 2]],
  [[2, 2], [3, 1], [4, 1], [5, 2]],
  [[6, 2], [5, 1], [4, 1], [3, 2]],
  [[2, 2], [1, 1], [2, 1], [1, 2]],
  [[0, 4], [null, 2]],
];
const CHORDS_B = [5, 3, 0, 4, 5, 4, 4, 0];
const CHORDS_REST = [0, 5, 3, 4, 0, 3, 4, 4];

interface SongBar { chord: number; tune: Bar | null; octave: number }

function townSong(): SongBar[] {
  const bars: SongBar[] = [];
  for (const c of [0, 3, 0, 4]) bars.push({ chord: c, tune: null, octave: 0 });
  THEME_A.forEach((b, i) => bars.push({ chord: CHORDS_A[i], tune: b, octave: 0 }));
  THEME_B.forEach((b, i) => bars.push({ chord: CHORDS_B[i], tune: b, octave: 0 }));
  // The repeat goes up an octave half the time.
  const up = rnd() < 0.5 ? 1 : 0;
  THEME_A.forEach((b, i) => bars.push({ chord: CHORDS_A[i], tune: b, octave: up }));
  for (const c of CHORDS_REST) bars.push({ chord: c, tune: null, octave: 0 });
  return bars;
}

class TownTrack extends Track {
  readonly level = 4;
  private song = townSong();
  private river: AudioBufferSourceNode | null = null;
  private riverGain: GainNode | null = null;
  private drone: OscillatorNode[] = [];
  private droneGain: GainNode | null = null;

  stepDur(): number {
    const bpm = 92 - 12 * this.mood().danger;
    return 60 / bpm / 2;
  }

  private scale(): number[] {
    const d = this.mood().danger;
    return d < 0.25 ? MAJOR : d < 0.55 ? DORIAN : MINOR;
  }

  start(t: number): void {
    const ctx = this.e.ctx!;
    // The ford: a soft, slowly moving wash of water.
    const src = ctx.createBufferSource();
    src.buffer = this.e.noise();
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 700;
    bp.Q.value = 0.4;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1400;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.09;
    const lfoAmt = ctx.createGain();
    lfoAmt.gain.value = 250;
    lfo.connect(lfoAmt).connect(bp.frequency);
    this.riverGain = ctx.createGain();
    this.riverGain.gain.value = 0.035;
    src.connect(bp).connect(lp).connect(this.riverGain).connect(this.bus);
    src.start(t);
    lfo.start(t);
    this.river = src;
    this.drone.push(lfo);
    // A low hum that only rises as the slime comes close.
    this.droneGain = ctx.createGain();
    this.droneGain.gain.value = 0;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 220;
    f.connect(this.droneGain).connect(this.bus);
    for (const [m, det] of [[38, -6], [45, 5], [38, 7]] as const) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = mtof(m);
      o.detune.value = det;
      o.connect(f);
      o.start(t);
      this.drone.push(o);
    }
  }

  stop(t: number): void {
    this.river?.stop(t);
    for (const o of this.drone) o.stop(t);
  }

  play(step: number, t: number): void {
    const e = this.e;
    const danger = this.mood().danger;
    const bar = Math.floor(step / 6);
    const s = step % 6;
    const sb = this.song[bar % this.song.length];
    if (bar > 0 && bar % this.song.length === 0 && s === 0) this.song = townSong();
    const sc = this.scale();
    const root = 50; // D3
    const beat = this.stepDur() * 2;
    if (s === 0) {
      this.riverGain?.gain.setTargetAtTime(0.035 * (1 - 0.7 * danger), t, 1.5);
      this.droneGain?.gain.setTargetAtTime(danger > 0.2 ? 0.05 * danger : 0, t, 2);
      // Bass on the downbeat, the chord on beats two and three.
      pluck(e, this.bus, mtof(root - 12 + deg(sc, sb.chord)), t, 0.16, beat * 2.5, 0.15);
      for (const d of [0, 2, 4]) {
        tone(e, this.bus, { type: 'triangle', freq: mtof(root + deg(sc, sb.chord + d)), t, dur: beat * 3.2, gain: 0.022, attack: 0.5, send: 0.4, cutoff: 1200 - 600 * danger });
      }
      // Birdsong by day, fewer birds as the air turns wrong.
      if (rnd() < 0.22 * (1 - danger)) this.birds(t + rnd() * beat * 2);
    }
    if (s === 2 || s === 4) {
      for (const d of [2, 4]) pluck(e, this.bus, mtof(root + deg(sc, sb.chord + d)), t, 0.045, beat, 0.2, d === 2 ? -0.3 : 0.3);
    }
    if (sb.tune) {
      let at = 0;
      for (const [d, len] of sb.tune) {
        if (at === s && d != null) {
          const m = root + 12 + 12 * sb.octave + deg(sc, d);
          pluck(e, this.bus, mtof(m), t, 0.11, Math.max(0.5, len * this.stepDur() * 1.8), 0.3, 0.1);
          // Now and then a grace note from above.
          if (len >= 2 && rnd() < 0.12) pluck(e, this.bus, mtof(root + 12 + 12 * sb.octave + deg(sc, d + 1)), t - 0.06, 0.05, 0.2, 0.3, 0.1);
        }
        at += len;
      }
    } else if (s % 2 === 0 && rnd() < 0.18) {
      // Between tunes, a few wandering notes over the chords.
      const d = sb.chord + [0, 2, 4, 7][Math.floor(rnd() * 4)];
      pluck(e, this.bus, mtof(root + 12 + deg(sc, d)), t, 0.06, 1.2, 0.45, rnd() * 0.8 - 0.4);
    }
  }

  private birds(t: number): void {
    const n = 2 + Math.floor(rnd() * 3);
    const base = 2600 + rnd() * 1400;
    const pan = rnd() * 1.4 - 0.7;
    for (let i = 0; i < n; i++) {
      const at = t + i * (0.09 + rnd() * 0.05);
      tone(this.e, this.bus, { freq: base * (0.9 + rnd() * 0.2), to: base * (1.25 + rnd() * 0.3), t: at, dur: 0.07, gain: 0.018, send: 0.3, pan });
    }
  }
}

// ---------- tower: a drone in A with distant bells ----------

const TOWER_MOTIF: Array<number | null> = [0, 1, null, 0, -2, 3, null, 1, 0, null, 4, 3];

class TowerTrack extends Track {
  readonly level = 2;
  private nodes: AudioScheduledSourceNode[] = [];
  private lastBell = 69;

  stepDur(): number {
    return 60 / 54 / 4;
  }

  start(t: number): void {
    const ctx = this.e.ctx!;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 300;
    f.Q.value = 2;
    const g = ctx.createGain();
    g.gain.value = 0.045;
    f.connect(g).connect(this.bus);
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.06;
    const amt = ctx.createGain();
    amt.gain.value = 140;
    lfo.connect(amt).connect(f.frequency);
    lfo.start(t);
    this.nodes.push(lfo);
    for (const [m, det] of [[33, -5], [40, 4], [33, 9], [45, -3]] as const) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = mtof(m);
      o.detune.value = det;
      o.connect(f);
      o.start(t);
      this.nodes.push(o);
    }
    const sub = ctx.createOscillator();
    sub.frequency.value = mtof(33);
    const sg = ctx.createGain();
    sg.gain.value = 0.05;
    sub.connect(sg).connect(this.bus);
    sub.start(t);
    this.nodes.push(sub);
  }

  stop(t: number): void {
    for (const n of this.nodes) n.stop(t);
  }

  play(step: number, t: number): void {
    const e = this.e;
    const bar = Math.floor(step / 16);
    const s = step % 16;
    if (s === 0) {
      const d = TOWER_MOTIF[bar % TOWER_MOTIF.length];
      if (d != null && rnd() < 0.8) {
        this.lastBell = 69 + deg(PHRYGIAN, d);
        bell(e, this.bus, mtof(this.lastBell), t, 0.05, 5, 0.7, rnd() * 0.6 - 0.3);
      }
      if (bar % 4 === 0) noise(e, this.bus, { t, dur: 5, gain: 0.025, type: 'lowpass', freq: 300, to: 900, attack: 2, send: 0.5 });
    }
    // Sometimes an answering bell a tritone off: something here is not right.
    if (s === 8 && rnd() < 0.15) bell(e, this.bus, mtof(this.lastBell + 6), t, 0.03, 4, 0.8, rnd() * 0.8 - 0.4);
    // Water dripping somewhere far off.
    if (rnd() < 0.03) {
      const f = 1400 + rnd() * 900;
      tone(e, this.bus, { freq: f, to: f * 0.55, t, dur: 0.08, gain: 0.025, send: 0.9, pan: rnd() * 1.6 - 0.8 });
    }
  }
}

// ---------- fights: drums, a bass ostinato and a riff ----------

const FIGHT_CHORDS = [0, 5, 3, 4];
/** The riff, as step -> scale degree, one map per bar of the four-bar phrase. Written for this game. */
const RIFF: Array<Record<number, number>> = [
  { 0: 7, 3: 6, 4: 7, 6: 4, 10: 3, 12: 2, 14: 3 },
  { 0: 5, 3: 4, 4: 5, 6: 2, 8: 0, 12: 2, 14: 4 },
  { 0: 3, 3: 2, 4: 3, 6: 5, 10: 7, 12: 5, 14: 3 },
  { 0: 1, 3: -1, 4: 1, 6: 4, 8: 6, 12: 4 },
];
const BASS = [0, 0, 12, 0, 0, 0, 12, 0, 7, 0, 12, 0, 0, 12, 7, 0];

class FightTrack extends Track {
  readonly level: number;
  constructor(e: Engine, mood: () => Mood, private night: boolean) {
    super(e, mood);
    this.level = night ? 4.5 : 4;
  }

  stepDur(): number {
    const bpm = (this.night ? 116 : 124) + 10 * this.mood().intensity;
    return 60 / bpm / 4;
  }

  play(step: number, t: number): void {
    const e = this.e;
    const k = this.mood().intensity;
    const bar = Math.floor(step / 16);
    const phrase = Math.floor(bar / 4);
    const pb = bar % 4;
    const s = step % 16;
    const root = this.night ? 38 : 40; // D2 at night, E2 in the tower
    const chord = FIGHT_CHORDS[pb];
    const fill = pb === 3 && s >= 12 && (phrase % 2 === 1 || k > 0.5);

    // Drums.
    if (s === 0 || s === 8 || (s === 10 && k > 0.3) || (s === 3 && k > 0.6)) this.kick(t);
    if ((s === 4 || s === 12) && !fill) this.snare(t);
    if (fill) this.tom(t, 220 - (s - 12) * 30);
    if (s % 2 === 0 || k > 0.5) noise(e, this.bus, { t, dur: s % 4 === 2 ? 0.12 : 0.035, gain: 0.035, type: 'highpass', freq: 7000, pan: 0.25 });
    if (this.night && s === 0 && pb === 0) bell(e, this.bus, mtof(root + 36), t, 0.03, 2.5, 0.6, -0.4);

    // Bass.
    const bm = root + deg(HARMONIC, chord) + BASS[s];
    tone(e, this.bus, { type: 'sawtooth', freq: mtof(bm), t, dur: this.stepDur() * 0.9, gain: 0.09, cutoff: 350 + 1300 * k, cutoffTo: 200, q: 4 });

    // Held strings under each bar.
    if (s === 0) {
      for (const d of [0, 2, 4]) {
        tone(e, this.bus, { type: 'sawtooth', freq: mtof(root + 24 + deg(HARMONIC, chord + d)), t, dur: this.stepDur() * 16, gain: 0.014, attack: 0.15, cutoff: 900 + 600 * k, send: 0.35, detune: d * 3 - 3 });
      }
    }

    // The riff: every other phrase, and every phrase once things look bad.
    if (phrase % 2 === 1 || k > 0.5) {
      const d = RIFF[pb][s];
      if (d != null) {
        const m = root + 24 + deg(HARMONIC, d);
        tone(e, this.bus, { type: 'square', freq: mtof(m), t, dur: this.stepDur() * 1.8, gain: 0.04, cutoff: 2400, cutoffTo: 900, send: 0.25 });
      }
    }
  }

  private kick(t: number): void {
    tone(this.e, this.bus, { freq: 150, to: 42, t, dur: 0.28, gain: 0.45 });
    noise(this.e, this.bus, { t, dur: 0.015, gain: 0.08, type: 'lowpass', freq: 3000 });
  }

  private snare(t: number): void {
    noise(this.e, this.bus, { t, dur: 0.16, gain: 0.18, type: 'bandpass', freq: 1900, q: 0.7, send: 0.2 });
    tone(this.e, this.bus, { type: 'triangle', freq: 200, to: 150, t, dur: 0.09, gain: 0.1 });
  }

  private tom(t: number, f: number): void {
    tone(this.e, this.bus, { freq: f, to: f * 0.6, t, dur: 0.25, gain: 0.25, send: 0.2 });
  }
}

// ---------- the player ----------

const LOOKAHEAD = 0.15;

export class Music {
  private track: Track | null = null;
  private id: TrackId | null = null;
  private timer: number | null = null;
  mood: Mood = { track: 'town', danger: 0, intensity: 0 };

  constructor(private e: Engine) {
    e.onReady(() => {
      this.timer = window.setInterval(() => this.tick(), 30);
      this.tick();
    });
  }

  setMood(m: Mood): void {
    this.mood = m;
    if (this.e.ctx) this.tick();
  }

  private switchTo(id: TrackId): void {
    const e = this.e;
    const t = e.now;
    if (this.track) {
      const old = this.track;
      const fade = id === 'fight' || id === 'night' ? 0.6 : 1.8;
      old.bus.gain.cancelScheduledValues(t);
      old.bus.gain.setValueAtTime(old.bus.gain.value, t);
      old.bus.gain.linearRampToValueAtTime(0, t + fade);
      old.stop(t + fade + 0.1);
      window.setTimeout(() => old.bus.disconnect(), (fade + 6) * 1000);
    }
    const mood = () => this.mood;
    const tr = id === 'town' ? new TownTrack(e, mood)
      : id === 'tower' ? new TowerTrack(e, mood)
      : new FightTrack(e, mood, id === 'night');
    const fadeIn = id === 'fight' || id === 'night' ? 0.3 : 2.5;
    tr.bus.gain.setValueAtTime(0, t);
    tr.bus.gain.linearRampToValueAtTime(tr.level, t + fadeIn);
    tr.start(t);
    tr.next = t + 0.05;
    this.track = tr;
    this.id = id;
  }

  private tick(): void {
    const e = this.e;
    if (!e.ctx || e.ctx.state !== 'running') return;
    if (this.id !== this.mood.track) this.switchTo(this.mood.track);
    const tr = this.track!;
    const now = e.now;
    // After the tab was hidden, skip ahead instead of playing a pile of notes at once.
    if (tr.next < now - 0.25) tr.next = now + 0.05;
    const audible = !e.settings.muted && e.settings.music > 0;
    while (tr.next < now + LOOKAHEAD) {
      if (audible) tr.play(tr.step, tr.next);
      tr.next += tr.stepDur();
      tr.step++;
    }
  }

  dispose(): void {
    if (this.timer != null) clearInterval(this.timer);
  }
}
