import { describe, expect, it } from 'vitest';
import { World, WAVE_LEVEL, auraFor, towerStage } from '../src/world/world';
import { generateItem } from '../src/core/items';
import { Rng } from '../src/core/rng';

const make = (seed = 7) => World.create(seed, 'Tamsin', 'f');
const killAll = (w: World) => { const b = w.battle!; for (const u of b.units) if (u.kind === 'enemy') u.hp = 0; b.phase = 'cleared'; };

describe('corruption', () => {
  it('the corrupted tower ages each day, faster when nobody raids it', () => {
    const w = make();
    const a0 = w.corrupt.age;
    w.night = { threat: null }; w.endDay();
    expect(w.corrupt.age).toBe(a0 + 1);
    w.corrupt.lastRaidDay = -30;
    w.night = { threat: null }; w.endDay();
    expect(w.corrupt.age).toBe(a0 + 2.5);
    expect(towerStage(10)).toBe(0); expect(towerStage(45)).toBe(1); expect(towerStage(70)).toBe(2);
    expect(auraFor(3, true).drain).toBeGreaterThan(auraFor(1, false).drain);
    expect(auraFor(1, false).slow).toBe(0);
  });

  it('a small town only sees strays; from level 4 waves come every 8 to 12 days', () => {
    const w = make();
    for (let i = 0; i < 40; i++) expect(w.tonightThreat()?.wave ?? false).toBe(false);
    w.town.level = WAVE_LEVEL;
    let gaps: number[] = [];
    let last = w.day;
    for (let d = 0; d < 80; d++) {
      const t = w.tonightThreat();
      if (t?.wave) { gaps.push(w.day - last); last = w.day; w.corrupt.nextWaveDay = w.day + 8 + (d % 5); }
      w.day++;
    }
    gaps = gaps.slice(1);
    expect(gaps.length).toBeGreaterThan(4);
    expect(gaps.every((g) => g <= 12)).toBe(true);
  });

  it('lost waves and level 0 never grow a heart on their own; a heart left 7 days makes the town fall', () => {
    const w = make();
    w.town.level = WAVE_LEVEL;
    w.setAssignment('brannoc', 'rest');
    w.setAssignment('garrow', 'rest');
    for (const p of w.living()) if (p.workplace === 'palisade') p.workplace = null;
    for (let i = 0; i < 2; i++) { w.town.reserve = 100000; w.night = { threat: w.makeWave() }; const r = w.endDay(); expect(r.night!.through).toBe(true); }
    expect(w.heart).toBeNull();
    w.day = 20; w.town.level = 1; w.town.reserve = 0; w.night = { threat: null }; w.endDay();
    expect(w.town.level).toBe(0);
    expect(w.heart).toBeNull();
    w.growHeart('The corruption touches the town.');
    for (let i = 0; i < 9 && w.phase === 'town'; i++) { w.town.reserve = 100000; w.night = { threat: null }; w.endDay(); }
    expect(w.phase).toBe('fallen');
  });

  it('kill the heart over the fountain, then deposit, and the town is safe', () => {
    const w = make();
    w.town.level = 1; w.town.reserve = 0; w.day = 20;
    w.setAssignment('brannoc', 'rest');
    w.night = { threat: null };
    w.endDay();
    expect(w.town.level).toBe(0);
    w.growHeart('The corruption touches the town.');
    expect(w.heart).not.toBeNull();
    w.time = 9 * 60;
    w.attackHeart();
    killAll(w);
    w.exitTower();
    expect(w.heart!.down).toBe(true);
    const it = generateItem(5, new Rng(2)); it.value = w.heart!.need;
    w.playerHero().inventory.push(it);
    w.deposit([it.id]);
    expect(w.heart).toBeNull();
  });

  it('a raid: outskirts, then the heart sets the tower back and opens its fountain to cleanse', () => {
    const w = make();
    w.corrupt.age = 40;
    w.time = 9 * 60;
    const b = w.startRaid();
    expect(b.guard).toBe(true);
    expect(b.aura).not.toBeNull();
    killAll(w);
    const h = w.raidOn();
    expect(h.enemies().some((e) => e.enemyType === 'heart')).toBe(true);
    killAll(w);
    w.exitTower();
    expect(w.corrupt.age).toBe(20);
    expect(w.corrupt.exposedUntil).toBe(w.day);
    const it = generateItem(5, new Rng(3)); it.value = 13;
    w.playerHero().inventory.push(it);
    w.depositCorrupt([it.id]);
    expect(w.corrupt.cleansed).toBe(true);
    expect(w.canRaid().ok).toBe(false);
    expect(w.outposts[0].reserve).toBe(13);
  });

  it('the aura drains HP each turn but never kills', () => {
    const w = make();
    w.corrupt.age = 80;
    w.time = 9 * 60;
    const b = w.startRaid();
    const u = b.heroUnit();
    u.hp = 2;
    for (const e of b.units) if (e.kind === 'enemy') { e.awake = false; e.x = 13; }
    b.endTurn();
    expect(u.hp).toBe(1);
  });
});
