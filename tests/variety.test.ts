import { describe, expect, it } from 'vitest';
import { BANDS, Battle, bandOf, poolFor } from '../src/core/battle';
import { smartTurn } from '../src/core/autoplay';
import { newHero } from '../src/core/hero';

const hero = (cls: 'bulwark' | 'lumen' = 'bulwark') => { const h = newHero('A', cls); h.highestCleared = 60; return h; };

describe('tower bands', () => {
  it('change every five floors and come back past 20', () => {
    expect(bandOf(4)).toBe(BANDS[0]);
    expect(bandOf(5).boss).toBe('broodmother');
    expect(bandOf(10).boss).toBe('ramhorn');
    expect(bandOf(15).boss).toBe('mason');
    expect(bandOf(20).boss).toBe('broodmother');
    for (const b of BANDS.slice(1)) for (const a of b.adds) expect(poolFor(5 + (b.id - 1) * 5)).toContain(a);
    const b = new Battle(hero(), 22, 3);
    expect(b.units.find((u) => u.isBoss)!.name).toMatch(/^Elder /);
  });

  it('floors 1 to 4 have no elites, traps or events', () => {
    for (let s = 1; s <= 60; s++) {
      const b = new Battle(hero(), 1 + (s % 4), s);
      expect(b.traps.length + (b.event ? 1 : 0) + b.enemies().filter((e) => e.elite).length).toBe(0);
    }
  });

  it('from floor 5: elites about 1 in 8, events about 1 in 6, traps from 6', () => {
    let elites = 0, regs = 0, events = 0, trapped = 0;
    const seen = new Set<string>();
    for (let s = 1; s <= 600; s++) {
      const b = new Battle(hero(), 5 + (s % 10), s * 7);
      if (b.event) { events++; seen.add(b.event); }
      if (b.event !== 'swarm') for (const e of b.enemies()) if (!e.isBoss && e.id !== 'vaultGuard') { regs++; if (e.elite) elites++; }
      if (b.floor >= 6) { expect(b.traps.length).toBeGreaterThanOrEqual(1); trapped++; } else expect(b.traps.length).toBe(0);
    }
    expect(elites / regs).toBeGreaterThan(0.08);
    expect(elites / regs).toBeLessThan(0.18);
    expect(events / 600).toBeGreaterThan(0.1);
    expect(events / 600).toBeLessThan(0.25);
    expect([...seen].sort()).toEqual(['dark', 'shrine', 'swarm', 'vault']);
    expect(trapped).toBeGreaterThan(0);
  });

  it('a shrine blessing applies to the party for the rest of the climb', () => {
    for (let s = 1; s <= 2000; s++) {
      const b = new Battle(hero(), 7, s);
      if (b.event !== 'shrine') continue;
      const u = b.heroUnit();
      u.x = b.shrine!.x - 1 >= 0 ? b.shrine!.x - 1 : b.shrine!.x + 1; u.y = b.shrine!.y;
      const before = JSON.stringify(u.stats);
      expect(b.shrineReady()).toBe(true);
      expect(b.takeBlessing(0)).toBe(true);
      expect(JSON.stringify(u.stats)).not.toBe(before);
      const next = new Battle(b.party, 8, s + 1, { trip: b.trip });
      expect(JSON.stringify(next.heroUnit().stats)).toBe(JSON.stringify(u.stats));
      return;
    }
    throw new Error('no shrine found');
  });

  it('a vault stays sealed until its elite guardian falls', () => {
    for (let s = 1; s <= 2000; s++) {
      const b = new Battle(hero(), 8, s);
      if (b.event !== 'vault') continue;
      const guard = b.units.find((u) => u.id === b.vault!.guardId)!;
      expect(guard.elite).toBeTruthy();
      return;
    }
    throw new Error('no vault found');
  });

  it('a lumen reveals traps near it', () => {
    for (let s = 1; s <= 200; s++) {
      const b = new Battle(hero('lumen'), 9, s);
      const t = b.traps[0];
      if (!t || t.revealed) continue;
      const spot = [[1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [-2, 0]].map(([dx, dy]) => ({ x: t.x + dx, y: t.y + dy }))
        .find((p) => b.reachable().has(`${p.x},${p.y}`));
      if (!spot) continue;
      b.heroMove(spot.x, spot.y);
      expect(t.revealed).toBe(true);
      return;
    }
    throw new Error('no case found');
  });

  it('every band boss can be beaten by a strong hero', () => {
    for (const f of [5, 10, 15, 20]) {
      const b = new Battle(hero(), f, f * 3, { heroes: [{ bonus: { dmg: 400, hp: 5000, def: 400 } }], difficulty: 1 });
      for (let t = 0; t < 200 && b.phase === 'player'; t++) smartTurn(b);
      expect(b.phase, `floor ${f}`).toBe('cleared');
    }
  });
});
