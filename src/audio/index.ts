/**
 * The game's sound: one engine, the music player, effects, and the speaker button.
 * main.ts calls `audioFrame` on every render; BattleScene calls `fightSound` as it replays a turn.
 */
import type { BattleEvent } from '../core/battle';
import type { World } from '../world/world';
import { Engine } from './engine';
import { pickMood, sfxForEvent } from './mood';
import { Music } from './music';
import { playSfx } from './sfx';
import type { SfxId } from './sfx';

const engine = new Engine();
const music = new Music(engine);

export function sfx(id: SfxId, pan = 0): void {
  playSfx(engine, id, pan);
}

/** Plays the sound for one replayed fight event. `pan` is -1 (left of the map) to 1 (right). */
export function fightSound(e: BattleEvent, pan = 0): boolean {
  const id = sfxForEvent(e);
  if (id) sfx(id, pan * 0.6);
  return !!id;
}

interface Seen { phase: string | null; floor: number | null; bphase: string | null; day: number; level: number; report: boolean }
let seen: Seen | null = null;

/** Picks the music for the moment and plays the one-off sounds for what just changed. */
export function audioFrame(w: World | null, overlay: string | null): void {
  music.setMood(pickMood(w));
  const b = w?.battle ?? null;
  const now: Seen = {
    phase: w?.phase ?? null,
    floor: w?.phase === 'tower' && b ? b.floor : null,
    bphase: b?.phase ?? null,
    day: w?.day ?? 0,
    level: w?.town.level ?? 0,
    report: overlay === 'report',
  };
  const was = seen;
  seen = now;
  if (!was || !w) return;
  if (now.phase === 'tower' && was.phase !== 'tower') sfx(b?.guard ? 'alarm' : 'door');
  else if (now.floor != null && was.floor != null && now.floor !== was.floor) sfx('stairs');
  if (b && now.bphase !== was.bphase && was.phase === 'tower') {
    if (now.bphase === 'cleared' && b.guard) sfx('victory');
    if (now.bphase === 'lost') sfx('defeat');
  }
  if (now.report && !was.report) sfx('dusk');
  if (!now.report && was.report) sfx('dawn');
  // The town grows overnight: let the evening bell ring out first.
  if (now.level > was.level) window.setTimeout(() => sfx('levelUp'), now.report ? 1800 : 0);
}

// ---------- unlocking, hidden tabs, clicks ----------

const unlock = () => engine.unlock();
window.addEventListener('pointerdown', unlock, { capture: true });
window.addEventListener('keydown', unlock, { capture: true });
document.addEventListener('visibilitychange', () => {
  const ctx = engine.ctx;
  if (!ctx) return;
  if (document.hidden) void ctx.suspend();
  else void ctx.resume();
});
document.addEventListener('click', (ev) => {
  const btn = (ev.target as HTMLElement | null)?.closest?.('button');
  if (btn && !btn.disabled && !btn.closest('#sound')) sfx('click');
});
window.addEventListener('keydown', (ev) => {
  const t = ev.target as HTMLElement | null;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
  if ((ev.key === 'm' || ev.key === 'M') && !ev.ctrlKey && !ev.metaKey && !ev.altKey) toggleMute();
});

// ---------- the speaker button ----------

let icon: HTMLButtonElement | null = null;

function toggleMute(): void {
  engine.set({ muted: !engine.settings.muted });
  syncIcon();
}

function syncIcon(): void {
  if (!icon) return;
  const off = engine.settings.muted || (engine.settings.music <= 0 && engine.settings.sfx <= 0);
  icon.textContent = off ? '🔇' : '🔊';
  icon.title = off ? 'Sound is off (M to toggle)' : 'Sound (M to mute)';
}

function slider(label: string, value: number, onInput: (v: number) => void, onCommit?: () => void): HTMLElement {
  const row = document.createElement('label');
  row.className = 'sound-row';
  const name = document.createElement('span');
  name.textContent = label;
  const input = document.createElement('input');
  input.type = 'range';
  input.min = '0';
  input.max = '100';
  input.value = String(Math.round(value * 100));
  input.addEventListener('input', () => onInput(Number(input.value) / 100));
  if (onCommit) input.addEventListener('change', onCommit);
  row.append(name, input);
  return row;
}

/** Adds the speaker button and its volume panel to the top-right corner of the map. */
export function mountSoundControls(parent: HTMLElement): void {
  const box = document.createElement('div');
  box.id = 'sound';
  icon = document.createElement('button');
  icon.className = 'sound-icon';
  const panel = document.createElement('div');
  panel.className = 'sound-panel';
  panel.hidden = true;
  const mute = document.createElement('button');
  mute.className = 'small';
  const syncMute = () => { mute.textContent = engine.settings.muted ? 'Turn sound on' : 'Mute all'; syncIcon(); };
  mute.addEventListener('click', () => { toggleMute(); syncMute(); });
  panel.append(
    slider('Music', engine.settings.music, (v) => { engine.set({ music: v, muted: false }); syncMute(); }),
    slider('Effects', engine.settings.sfx, (v) => { engine.set({ sfx: v, muted: false }); syncMute(); }, () => sfx('loot')),
    mute,
  );
  icon.addEventListener('click', () => { panel.hidden = !panel.hidden; });
  document.addEventListener('pointerdown', (ev) => {
    if (!panel.hidden && !box.contains(ev.target as Node)) panel.hidden = true;
  });
  box.append(icon, panel);
  parent.append(box);
  syncMute();
}

if ((import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV) (window as unknown as Record<string, unknown>).__ttAudio = { engine, music, sfx };
