/** Sound effects, all synthesized on the spot. */
import { Engine, bell, mtof, noise, pluck, tone } from './engine';

export type SfxId =
  | 'click' | 'step' | 'hit' | 'hurt' | 'crit' | 'miss' | 'heal' | 'enemyDie' | 'heroDie'
  | 'loot' | 'coins' | 'deposit' | 'trap' | 'warning' | 'enemyTurn' | 'yourTurn'
  | 'door' | 'stairs' | 'victory' | 'defeat' | 'dusk' | 'dawn' | 'levelUp' | 'alarm';

const rnd = Math.random;
const jitter = (n: number, by = 0.06) => n * (1 + (rnd() * 2 - 1) * by);

export function playSfx(e: Engine, id: SfxId, pan = 0): void {
  if (!e.ctx || e.ctx.state !== 'running' || e.settings.muted || e.settings.sfx <= 0) return;
  const d = e.sfx;
  const t = e.now + 0.01;
  switch (id) {
    case 'click':
      tone(e, d, { type: 'triangle', freq: jitter(1100, 0.03), to: 700, t, dur: 0.04, gain: 0.05 });
      break;
    case 'step':
      noise(e, d, { t, dur: 0.06, gain: 0.3, type: 'lowpass', freq: jitter(500), pan });
      break;
    case 'hit':
      // A blade landing: a bright slice over a thud.
      noise(e, d, { t, dur: 0.12, gain: 0.22, type: 'bandpass', freq: jitter(2400), to: 900, q: 1.2, pan, send: 0.15 });
      tone(e, d, { freq: jitter(140), to: 60, t, dur: 0.14, gain: 0.3, pan });
      break;
    case 'crit':
      noise(e, d, { t, dur: 0.18, gain: 0.2, type: 'bandpass', freq: 3000, to: 800, q: 1, pan, send: 0.25 });
      tone(e, d, { freq: 170, to: 50, t, dur: 0.2, gain: 0.3, pan });
      tone(e, d, { type: 'square', freq: 1500, to: 1300, t, dur: 0.12, gain: 0.04, pan, send: 0.3 });
      break;
    case 'hurt':
      // Something hitting you: duller and heavier.
      noise(e, d, { t, dur: 0.16, gain: 0.3, type: 'lowpass', freq: 1300, to: 300, pan });
      tone(e, d, { type: 'sawtooth', freq: jitter(110), to: 55, t, dur: 0.18, gain: 0.16, cutoff: 600, pan });
      break;
    case 'miss':
      noise(e, d, { t, dur: 0.18, gain: 0.5, type: 'bandpass', freq: 600, to: 3500, q: 2, pan, attack: 0.04 });
      break;
    case 'heal':
      [0, 4, 7, 12].forEach((s, i) => tone(e, d, { freq: mtof(76 + s), t: t + i * 0.06, dur: 0.6, gain: 0.09, send: 0.6, pan }));
      break;
    case 'enemyDie':
      // A wet collapse: the corruption giving way.
      tone(e, d, { type: 'sawtooth', freq: jitter(320), to: 50, t, dur: 0.45, gain: 0.14, cutoff: 1800, cutoffTo: 150, q: 6, pan });
      noise(e, d, { t: t + 0.05, dur: 0.35, gain: 0.1, type: 'lowpass', freq: 900, to: 200, pan });
      break;
    case 'heroDie':
      [0, -3, -7].forEach((s, i) => tone(e, d, { type: 'triangle', freq: mtof(57 + s), t: t + i * 0.32, dur: 1.2, gain: 0.12, send: 0.6, cutoff: 1400 }));
      break;
    case 'loot':
      pluck(e, d, mtof(84), t, 0.1, 0.5, 0.4, pan);
      pluck(e, d, mtof(91), t + 0.08, 0.1, 0.7, 0.4, pan);
      break;
    case 'coins':
      for (let i = 0; i < 4; i++) coin(e, d, t + i * (0.05 + rnd() * 0.04), pan);
      break;
    case 'deposit':
      for (let i = 0; i < 7; i++) coin(e, d, t + i * (0.04 + rnd() * 0.05), rnd() * 0.6 - 0.3);
      // The fountain brightening.
      [0, 7, 12, 16, 19].forEach((s, i) => tone(e, d, { freq: mtof(74 + s), t: t + 0.3 + i * 0.07, dur: 1.4, gain: 0.035, send: 0.8 }));
      noise(e, d, { t: t + 0.25, dur: 1.4, gain: 0.04, type: 'bandpass', freq: 1200, to: 4000, attack: 0.4, send: 0.5 });
      break;
    case 'trap':
      tone(e, d, { type: 'square', freq: 900, to: 300, t, dur: 0.07, gain: 0.08, cutoff: 3000, pan });
      noise(e, d, { t, dur: 0.1, gain: 0.14, type: 'highpass', freq: 2500, pan, send: 0.2 });
      tone(e, d, { freq: 90, to: 50, t: t + 0.02, dur: 0.15, gain: 0.17, pan });
      break;
    case 'warning':
      tone(e, d, { type: 'sawtooth', freq: mtof(45), t, dur: 0.9, gain: 0.08, attack: 0.15, cutoff: 700, send: 0.5 });
      tone(e, d, { type: 'sawtooth', freq: mtof(51), t, dur: 0.9, gain: 0.06, attack: 0.15, cutoff: 700, send: 0.5 });
      break;
    case 'enemyTurn':
      tone(e, d, { freq: 70, to: 45, t, dur: 0.5, gain: 0.25, send: 0.4 });
      noise(e, d, { t, dur: 0.4, gain: 0.05, type: 'lowpass', freq: 400 });
      break;
    case 'yourTurn':
      pluck(e, d, mtof(74), t, 0.07, 0.6, 0.4);
      break;
    case 'door':
      // A heavy door closing behind you, in a stone room.
      noise(e, d, { t, dur: 0.6, gain: 0.18, type: 'lowpass', freq: 500, to: 120, send: 0.8 });
      tone(e, d, { freq: 65, to: 38, t, dur: 0.7, gain: 0.35, send: 0.7 });
      break;
    case 'stairs':
      for (let i = 0; i < 5; i++) noise(e, d, { t: t + i * 0.14, dur: 0.07, gain: 0.12 + i * 0.02, type: 'lowpass', freq: jitter(600, 0.2), send: 0.5 });
      bell(e, d, mtof(57), t + 0.75, 0.05, 3, 0.8);
      break;
    case 'victory':
      [[0, 0], [4, 0.12], [7, 0.24], [12, 0.36]].forEach(([s, at]) => pluck(e, d, mtof(67 + s), t + at, 0.12, 1.4, 0.4));
      [0, 4, 7].forEach((s) => tone(e, d, { type: 'triangle', freq: mtof(67 + s), t: t + 0.36, dur: 1.8, gain: 0.04, attack: 0.1, send: 0.5 }));
      break;
    case 'defeat':
      [[0, 0], [-1, 0.4], [-5, 0.8], [-12, 1.3]].forEach(([s, at]) => tone(e, d, { type: 'triangle', freq: mtof(57 + s), t: t + at, dur: 1.6, gain: 0.1, send: 0.7, cutoff: 1000 }));
      break;
    case 'dusk':
      bell(e, d, mtof(50), t, 0.08, 4, 0.7);
      tone(e, d, { freq: 520, to: 430, t: t + 1, dur: 0.35, gain: 0.025, send: 0.6, pan: -0.5 });
      tone(e, d, { freq: 500, to: 410, t: t + 1.5, dur: 0.45, gain: 0.02, send: 0.6, pan: -0.5 });
      break;
    case 'dawn':
      bell(e, d, mtof(74), t, 0.08, 4, 0.6);
      bell(e, d, mtof(69), t + 0.5, 0.06, 4, 0.6);
      break;
    case 'levelUp':
      [0, 4, 7, 12, 16].forEach((s, i) => bell(e, d, mtof(72 + s), t + i * 0.12, 0.04, 2.5, 0.6));
      break;
    case 'alarm':
      for (let i = 0; i < 3; i++) bell(e, d, mtof(i % 2 ? 61 : 62), t + i * 0.35, 0.07, 1.5, 0.5);
      break;
  }
}

function coin(e: Engine, d: AudioNode, t: number, pan: number): void {
  const f = 2600 + rnd() * 1500;
  tone(e, d, { freq: f, t, dur: 0.25, gain: 0.08, send: 0.3, pan });
  tone(e, d, { freq: f * 1.51, t, dur: 0.15, gain: 0.05, send: 0.3, pan });
  tone(e, d, { freq: f * 2.37, t, dur: 0.08, gain: 0.03, pan });
}
