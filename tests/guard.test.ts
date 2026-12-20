import { describe, expect, it } from 'vitest';
import { World, threatChance } from '../src/world/world';

const make = (seed = 7) => World.create(seed, 'Tamsin', 'f');
const leak = { enemies: ['gloop', 'needler', 'gloop'] as const, floor: 1, weak: false, beasts: false };
const threat = () => ({ ...leak, enemies: [...leak.enemies] });

describe('guarding the town', () => {
  it('threats grow with level, unguarded nights and a full fountain; town guards cut them', () => {
    expect(threatChance(1, 0, 0, 0)).toBeCloseTo(0.3, 2);
    expect(threatChance(1, 3, 0, 0)).toBeGreaterThan(threatChance(1, 0, 0, 0));
    expect(threatChance(5, 0, 0, 0)).toBeGreaterThan(threatChance(1, 0, 0, 0));
    expect(threatChance(1, 0, 5000, 0)).toBeGreaterThan(threatChance(1, 0, 0, 0));
    expect(threatChance(1, 0, 0, 2)).toBeLessThan(threatChance(1, 0, 0, 0));
    expect(threatChance(20, 5, 1e6, 0)).toBeLessThanOrEqual(0.8);
  });

  it('Garrow guards from the start; with two heroes, the NPC takes guard duty unless you set his assignment or take him up', () => {
    const w0 = make();
    expect(w0.guards().map((p) => p.id)).toEqual(['garrow']);
    const w = make();
    w.person('garrow').gone = 'left';
    w.pickGuardDuty();
    expect(w.guards().map((p) => p.id)).toEqual(['brannoc']);
    const w2 = make();
    w2.person('garrow').gone = 'left';
    w2.setAssignment('brannoc', 'climb');
    w2.pickGuardDuty();
    expect(w2.guards().length).toBe(0);
    const w3 = make();
    w3.person('garrow').gone = 'left';
    w3.time = 9 * 60;
    w3.pickGuardDuty();
    w3.invite('brannoc');
    expect(w3.guardDuty).toBeNull();
  });

  it('an unguarded night costs the fountain Value', () => {
    const w = make();
    w.setAssignment('brannoc', 'rest'); w.setAssignment('garrow', 'rest');
    for (const p of w.living()) if (p.workplace === 'palisade') p.workplace = null;
    w.town.reserve = 1000;
    w.night = { threat: threat() };
    const rep = w.endDay();
    expect(rep.night!.through).toBe(true);
    expect(w.town.reserve).toBeLessThan(1000 - 100 - 150);
    expect(w.nightsUnguarded).toBe(1);
  });

  it('an NPC hero on guard drives the threat off and earns a bounty', () => {
    const w = make();
    w.setAssignment('brannoc', 'guard');
    w.town.reserve = 1000;
    w.night = { threat: threat() };
    const rep = w.endDay();
    expect(rep.night!.through).toBe(false);
    expect(w.town.reserve).toBeGreaterThanOrEqual(1000 - 100 + 10);
  });

  it('townsfolk guards hold a weak night alone', () => {
    const w = make();
    w.setAssignment('brannoc', 'rest'); w.setAssignment('garrow', 'rest');
    const dace = w.person('dace');
    dace.proficiency.guard = 0.9;
    w.night = { threat: { enemies: ['gloop', 'gloop'], floor: 1, weak: true, beasts: false } };
    const rep = w.endDay();
    expect(rep.night!.through).toBe(false);
    expect(rep.night!.lines.join(' ')).toContain('Dace');
  });

  it('you can stand watch and fight the night yourself', () => {
    let fought = 0;
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
      const w = make(seed);
      w.setAssignment('brannoc', 'rest'); w.setAssignment('garrow', 'rest');
      const b = w.standWatch();
      if (!b) { expect(w.endDay().night!.lines[0]).toContain('Nothing came'); continue; }
      fought++;
      expect(b.guard).toBe(true);
      expect(b.units.some((u) => u.isBoss)).toBe(false);
      for (const u of b.units) if (u.kind === 'enemy') u.hp = 1;
      // Finish them off through the normal rules.
      const r0 = w.town.reserve;
      for (const u of b.units) if (u.kind === 'enemy') { u.hp = 0; }
      b.phase = 'cleared';
      w.exitTower();
      expect(w.phase).toBe('town');
      const rep = w.endDay();
      expect(rep.night!.lines[0]).toContain('You drove off');
      expect(w.town.reserve).toBeGreaterThanOrEqual(r0 - 100 + 10);
    }
    expect(fought).toBeGreaterThan(0);
  });
});

describe('night foes', () => {
  it('drop no gear or coins', async () => {
    const { Battle } = await import('../src/core/battle');
    const { autoplayFloor } = await import('../src/core/autoplay');
    const { newHero } = await import('../src/core/hero');
    for (let s = 1; s <= 20; s++) {
      const h = newHero('A', 'bulwark');
      const b = new Battle(h, 1, s * 11, { guard: { enemies: ['gloop', 'needler', 'tusker'] }, difficulty: 0.6, heroes: [{ bonus: { dmg: 200, hp: 2000 } }] });
      autoplayFloor(b);
      expect(b.phase).toBe('cleared');
      expect(h.inventory.length).toBe(0);
      expect(h.coins).toBe(0);
    }
  });
});
