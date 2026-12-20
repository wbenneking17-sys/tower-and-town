import { describe, expect, it } from 'vitest';
import { generateItem } from '../src/core/items';
import { Rng } from '../src/core/rng';
import { World, arrivalChance, heroesNeeded, trainingBonus } from '../src/world/world';

const make = (seed = 7) => World.create(seed, 'Tamsin', 'f');

describe('new heroes', () => {
  it('arrive with a soft cap: likely while short, rare past what the town needs, never zero', () => {
    expect(heroesNeeded(1)).toBe(2);
    expect(arrivalChance(1, 1)).toBeCloseTo(1 / 14, 3);
    expect(arrivalChance(1, 2)).toBeLessThan(0.0025);
    expect(arrivalChance(1, 3)).toBeGreaterThan(0);
    expect(arrivalChance(1, 3)).toBeLessThan(arrivalChance(1, 2));
    expect(arrivalChance(5, 3)).toBeGreaterThan(arrivalChance(1, 1));
    expect(arrivalChance(1, 1, true)).toBeCloseTo(3 / 14, 3);
  });

  it('a level 1 town with two heroes very rarely gets a third in a season', () => {
    let third = 0;
    for (let s = 1; s <= 60; s++) {
      const w = make(s * 31);
      w.person('garrow').gone = 'left';
      for (const p of w.heroes()) if (!p.isPlayer) w.setAssignment(p.id, 'rest');
      for (let d = 0; d < 30; d++) { w.town.reserve = 5000; w.endDay(); w.town.reserve = Math.min(w.town.reserve, 4000); }
      if (w.town.level === 1 && w.heroes().length >= 3) third++;
    }
    // About 8% of towns in a 30-day season (sims over 300 towns); allow for noise over 60.
    expect(third).toBeLessThanOrEqual(9);
  });

  it('a town short of heroes gets one within weeks, sometimes a townsperson who wakes up', () => {
    let arrived = 0;
    let awakened = 0;
    for (let s = 1; s <= 30; s++) {
      const w = make(s * 17);
      w.person('brannoc').gone = 'fell';
      const folk = new Set(w.townsfolk().map((p) => p.id));
      for (let d = 0; d < 40; d++) { w.town.reserve = 4000; w.endDay(); }
      const fresh = w.heroes().filter((p) => p.id !== w.playerId);
      if (fresh.length) arrived++;
      if (fresh.some((p) => folk.has(p.id))) awakened++;
    }
    expect(arrived).toBeGreaterThanOrEqual(25);
    expect(awakened).toBeGreaterThan(0);
  });
});

describe('stronger parties', () => {
  it('NPC heroes who like each other climb together', () => {
    const w = make();
    const b = w.person('brannoc');
    const x = w.living().find((p) => p.role === 'townsfolk')!;
    (w as unknown as { awaken(p: unknown): void }).awaken(x);
    b.feelings[x.id] = 30; x.feelings[b.id] = 30;
    const groups = w.npcParties([b, x]);
    expect(groups.length).toBe(1);
    expect(groups[0].length).toBe(2);
    x.feelings[b.id] = 0;
    expect(w.npcParties([b, x]).length).toBe(2);
    b.feelings[x.id] = 30; x.feelings[b.id] = 30;
    const rep = w.npcPartyClimb([b, x]);
    expect(rep.with).toEqual([x.id]);
  });

  it('splits finds evenly by Value and trains the weaker climber', () => {
    const w = make();
    w.time = 9 * 60;
    expect(w.invite('brannoc').ok).toBe(true);
    const b = w.enterTower();
    const rng = new Rng(3);
    const me = w.playerHero();
    for (let i = 0; i < 6; i++) { const it = generateItem(1, rng); me.inventory.push(it); b.trip.itemIds.add(it.id); }
    for (const u of b.units) if (u.kind === 'enemy') u.hp = 0;
    b.phase = 'cleared';
    const r = w.splitFinds();
    expect(r.ok).toBe(true);
    const br = w.person('brannoc').hero!;
    expect(br.inventory.length).toBeGreaterThan(0);
    const mine = me.inventory.reduce((n, i) => n + i.value, 0);
    const his = br.inventory.reduce((n, i) => n + i.value, 0);
    expect(Math.abs(mine - his)).toBeLessThanOrEqual(Math.max(...[...me.inventory, ...br.inventory].map((i) => i.value)));
    w.person('brannoc').hero!.highestCleared = 5;
    w.exitTower();
    expect(w.player().training ?? 0).toBeGreaterThan(0);
    expect(trainingBonus(w.player()).hit ?? 0).toBeGreaterThanOrEqual(0);
  });

  it('companions cash in after the climb and the whole party shares the credit', () => {
    const w = make();
    w.time = 9 * 60;
    w.invite('brannoc');
    const b = w.enterTower();
    const it = generateItem(1, new Rng(9));
    it.value = 400;
    w.person('brannoc').hero!.inventory.push(it);
    b.trip.itemIds.add(it.id);
    b.phase = 'cleared';
    const folk = w.townsfolk()[0];
    const before = folk.feelings[w.playerId] ?? 0;
    const reserve = w.town.reserve;
    w.splitToday = true;
    w.exitTower();
    expect(w.town.reserve).toBeGreaterThan(reserve);
    expect(folk.feelings[w.playerId] ?? 0).toBeGreaterThan(before);
  });
});
