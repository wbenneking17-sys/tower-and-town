/** Which music fits the moment, and which sound each fight event makes. Pure, so tests can check it. */
import type { Battle, BattleEvent } from '../core/battle';
import { dist } from '../core/battle';
import type { World } from '../world/world';
import type { Mood } from './music';
import type { SfxId } from './sfx';

/** How close an enemy has to be before the tower drone gives way to the fight loop. */
export const FIGHT_RANGE = 7;

/** 0 (safe) to 1 (the corruption is here) for the town the player is in. */
export function townDanger(w: World): number {
  const out = w.playerTown();
  if (out) {
    if (out.heart) return 1;
    const away = out.hours - out.slime;
    return away <= 0 ? 1 : Math.max(0, Math.min(0.6, 1 - away / 4));
  }
  if (w.heart) return 1;
  if (w.corrupt.cleansed) return 0;
  const band = w.slimeBand();
  return band === 'inTown' ? 1 : band === 'doorstep' ? 0.65 : band === 'horizon' ? 0.35 : 0;
}

/** 0 (everyone healthy) to 1 (someone is nearly down). */
export function fightIntensity(b: Battle): number {
  const alive = b.units.filter((u) => u.kind === 'hero' && u.hp > 0);
  if (!alive.length) return 1;
  const worst = Math.min(...alive.map((u) => u.hp / Math.max(1, u.maxHp)));
  return Math.max(0, Math.min(1, (0.7 - worst) / 0.5));
}

/** Whether a living enemy is close to a living hero. */
export function enemiesNear(b: Battle): boolean {
  const heroes = b.units.filter((u) => u.kind === 'hero' && u.hp > 0);
  return b.units.some((u) => u.kind === 'enemy' && u.hp > 0 && heroes.some((h) => dist(h, u) <= FIGHT_RANGE));
}

export function pickMood(w: World | null): Mood {
  if (!w) return { track: 'town', danger: 0, intensity: 0 };
  if (w.phase === 'fallen') return { track: 'town', danger: 1, intensity: 0 };
  const b = w.battle;
  if (w.phase === 'tower' && b) {
    const intensity = fightIntensity(b);
    if (b.guard) return { track: b.phase === 'player' ? 'night' : 'town', danger: townDanger(w), intensity };
    if (b.phase === 'player' && enemiesNear(b)) return { track: 'fight', danger: 0, intensity };
    return { track: 'tower', danger: 0, intensity: 0 };
  }
  return { track: 'town', danger: townDanger(w), intensity: 0 };
}

/** The sound a replayed fight event makes, if any. */
export function sfxForEvent(e: BattleEvent): SfxId | null {
  const byHero = !!e.unitId?.startsWith('hero');
  const onHero = !!e.targetId?.startsWith('hero');
  switch (e.kind) {
    case 'attack':
      if (!e.unitId) return /^Spikes/.test(e.text) ? 'trap' : 'hurt';
      if (e.text.includes('(critical!)')) return 'crit';
      return onHero ? 'hurt' : 'hit';
    case 'miss': return 'miss';
    case 'heal': return 'heal';
    case 'move': return byHero ? 'step' : null;
    case 'death': return byHero ? 'heroDie' : 'enemyDie';
    case 'loot': return /^Coins/.test(e.text) ? 'coins' : /full/.test(e.text) ? null : 'loot';
    case 'telegraph': return 'warning';
    case 'phase': return e.side === 'enemy' ? 'enemyTurn' : 'yourTurn';
    case 'info':
      if (/snare (catches|snaps)|glyph flares/.test(e.text)) return 'trap';
      if (/boss falls/.test(e.text)) return 'victory';
      return null;
  }
  return null;
}
