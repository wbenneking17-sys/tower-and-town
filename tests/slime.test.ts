import { describe, expect, it } from 'vitest';
import { World, pushRadius, slimeDrain, slimeBandFor, SLIME_START } from '../src/world/world';

const make = (seed = 7) => World.create(seed, 'Tamsin', 'f');
const night = (w: World, n = 1) => { for (let i = 0; i < n; i++) { w.town.reserve = Math.max(w.town.reserve, 100000); w.night = { threat: null }; w.endDay(); } };

describe('the spreading slime', () => {
  it('starts around the tower and spreads toward town each night', () => {
    const w = make();
    expect(w.slime()).toBe(SLIME_START);
    w.night = { threat: null }; w.endDay();
    expect(w.slime()).toBeGreaterThan(SLIME_START);
  });

  it('stalls at the edge of the fountain\'s circle, wider at each level', () => {
    expect(pushRadius(0)).toBe(0);
    expect(pushRadius(3)).toBeGreaterThan(pushRadius(1));
    const w = make();
    w.town.reserve = 4000; // level 1
    for (let i = 0; i < 60; i++) { w.town.reserve = 4000; w.night = { threat: null }; w.endDay(); }
    expect(w.town.level).toBe(1);
    expect(w.slimeFromTown()).toBeCloseTo(pushRadius(1), 2);
    expect(slimeBandFor(w.slimeFromTown())).toBe('doorstep');
    // Climbing to level 3 pushes it back over the next nights.
    for (let i = 0; i < 10; i++) { w.town.reserve = 40000; w.night = { threat: null }; w.endDay(); }
    expect(w.town.level).toBe(3);
    expect(w.slimeFromTown()).toBeCloseTo(pushRadius(3), 2);
    expect(w.slimeBand()).toBe('far');
  });

  it('does nothing to heroes unless they stand in it, and drains harder where it is thick', () => {
    expect(slimeDrain(0)).toBe(0);
    expect(slimeDrain(2)).toBeGreaterThan(slimeDrain(0.5));
    const w = make();
    expect(w.townAura()).toBeUndefined();
    w.corrupt.slime = w.corrupt.hours + 0.5;
    expect(w.townAura()!.drain).toBeGreaterThan(0);
    expect(w.townAura()!.slow).toBe(0);
  });

  it('makes townsfolk queasy at the doorstep', () => {
    const w = make();
    w.corrupt.slime = w.corrupt.hours - 0.5;
    const folk = w.townsfolk().filter((p) => p.mood > 40);
    const before = folk.map((p) => p.mood);
    (w as unknown as { slimeTick(): void }).slimeTick();
    expect(folk.some((p, i) => p.mood < before[i])).toBe(true);
    expect(w.notices.some((n) => /queasy/.test(n))).toBe(true);
  });

  it('killing the tower\'s heart pushes the slime far back', () => {
    const w = make();
    w.corrupt.slime = 3;
    night(w, 0);
    w.time = 9 * 60;
    w.startRaid();
    for (const u of w.battle!.units) if (u.kind === 'enemy') u.hp = 0;
    w.battle!.phase = 'cleared';
    w.raidOn();
    for (const u of w.battle!.units) if (u.kind === 'enemy') u.hp = 0;
    w.battle!.phase = 'cleared';
    w.exitTower();
    expect(w.slime()).toBeLessThan(2);
  });
});

describe('fleeing the slime', () => {
  it('nobody flees while the slime is far; some may at the doorstep; many more once it is in the streets; heroes never', () => {
    const w = World.create(7, 'Tamsin', 'f');
    expect(w.anyoneFleesTonight()).toBe(0);
    w.corrupt.slime = w.corrupt.hours - 0.5;
    const door = w.anyoneFleesTonight();
    expect(door).toBeGreaterThan(0);
    expect(door).toBeLessThan(0.15);
    w.corrupt.slime = w.corrupt.hours + 0.2;
    expect(w.anyoneFleesTonight()).toBeGreaterThan(door * 3);
    expect(w.fleeChance(w.person('brannoc'))).toBe(0);
  });

  it('someone who flees takes their household', () => {
    const w = World.create(7, 'Tamsin', 'f');
    w.corrupt.slime = w.corrupt.hours + 1;
    const before = w.living().filter((p) => p.role === 'townsfolk').length;
    for (let i = 0; i < 30; i++) (w as unknown as { fleeTheSlime(b: string): void }).fleeTheSlime('inTown');
    expect(w.living().filter((p) => p.role === 'townsfolk').length).toBeLessThan(before);
    expect(w.notices.some((n) => /left .* in the night/.test(n))).toBe(true);
  });
});
