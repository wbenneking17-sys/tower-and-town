import { describe, expect, it } from 'vitest';
import { RARITY_POWER, artifactChance, generateArtifact, generateItem, itemValue, rarityOf, rarityWeights, rollRarity } from '../src/core/items';
import { Rng } from '../src/core/rng';
import { RARITIES } from '../src/core/types';
import { Battle } from '../src/core/battle';
import { newHero, equip, addToInventory, canEquip } from '../src/core/hero';
import { World, levelThreshold } from '../src/world/world';

describe('gear rarities', () => {
  it('drop at about 70/20/8/1.8/0.2 low in the tower, tilting up higher', () => {
    const rng = new Rng(5);
    const n = 40000;
    const c: Record<string, number> = {};
    for (let i = 0; i < n; i++) { const r = rollRarity(1, rng); c[r] = (c[r] ?? 0) + 1; }
    expect(c.common / n).toBeCloseTo(0.7, 1);
    expect(c.uncommon / n).toBeCloseTo(0.2, 1);
    expect(c.rare / n).toBeGreaterThan(0.06);
    expect(c.epic / n).toBeGreaterThan(0.01);
    expect(c.legendary / n).toBeGreaterThan(0.0005);
    expect(rarityWeights(30).legendary).toBeGreaterThan(rarityWeights(1).legendary);
    expect(rollRarity(1, rng, { min: 'rare' })).not.toMatch(/common|uncommon/);
  });

  it('scale stats, Value and effects by tier', () => {
    const rng = new Rng(9);
    for (const r of RARITIES) {
      const it = generateItem(10, rng, { rarity: r, slot: 'chest' });
      expect(it.rarity).toBe(r);
      if (r === 'uncommon' || r === 'rare') expect(it.effects.length).toBe(1);
      if (r === 'epic') expect(it.effects.length).toBe(2);
      if (r === 'legendary') { expect(it.effects.length).toBe(3); expect(it.effects.some((e) => e.kind === 'firstHitStun' || e.kind === 'lastStand')).toBe(true); expect(it.name).toContain(', the '); }
    }
    expect(RARITY_POWER.legendary).toBe(1.6);
    expect(itemValue(20, 'legendary') / itemValue(20, 'common')).toBeCloseTo(2.2, 1);
  });

  it('old "normal" gear reads as common and saves load', () => {
    expect(rarityOf({ rarity: 'normal' })).toBe('common');
    const w = World.create(3, 'T', 'f');
    const raw = JSON.parse(JSON.stringify(w.toSave()));
    raw.people.find((p: { id: string }) => p.id === 'brannoc').hero.equipment.mainHand.rarity = 'normal';
    const w2 = World.fromSave(raw);
    expect(w2.person('brannoc').hero!.equipment.mainHand!.rarity).toBe('common');
  });

  it('last stand keeps a hero at 1 HP once per floor', () => {
    const h = newHero('A', 'bulwark');
    const it = generateItem(1, new Rng(1), { rarity: 'common', slot: 'feet' });
    it.effects = [{ kind: 'lastStand' }];
    addToInventory(h, it); equip(h, it.id);
    const b = new Battle(h, 1, 4);
    const u = b.heroUnit();
    const e = b.enemies()[0];
    u.hp = 1;
    // Hit the hero through the normal enemy path until something lands.
    for (let i = 0; i < 50 && !u.usedThisFloor.includes('lastStand'); i++) (b as unknown as { strike: (a: unknown, t: unknown, r: number, o: object) => void }).strike(e, u, 999, { label: 'hits', sureHit: true });
    expect(u.usedThisFloor).toContain('lastStand');
    expect(u.hp).toBe(1);
  });
});

describe('artifacts', () => {
  it('drop only from floor 40 boss chests, 10% rising to 20% by floor 60', () => {
    expect(artifactChance(39)).toBe(0);
    expect(artifactChance(40)).toBeCloseTo(0.1);
    expect(artifactChance(50)).toBeCloseTo(0.15);
    expect(artifactChance(60)).toBeCloseTo(0.2);
    expect(artifactChance(90)).toBeCloseTo(0.2);
    // Never from ordinary rolls.
    const rng = new Rng(2);
    for (let i = 0; i < 20000; i++) expect(rollRarity(60, rng, { better: 1 })).not.toBe('artifact');
  });

  it('have no stats, cannot be worn, and are worth about 20x gear', () => {
    const rng = new Rng(4);
    const a = generateArtifact(40, rng, 'The Drowned Abbot');
    expect(a.rarity).toBe('artifact');
    expect(a.name).toContain('of the Drowned Abbot');
    expect(Object.keys(a.stats)).toHaveLength(0);
    expect(a.value).toBeGreaterThanOrEqual(2000);
    expect(a.value).toBeLessThanOrEqual(5000);
    expect(generateArtifact(60, rng).value).toBeGreaterThan(5000);
    const h = newHero('A', 'bulwark');
    addToInventory(h, a);
    expect(canEquip(h, a)).toBe(false);
    expect(equip(h, a.id).ok).toBe(false);
  });

  it('seep into the fountain no faster than one level a day', () => {
    const w = World.create(3, 'T', 'f');
    const hero = w.playerHero();
    const L = w.town.level;
    const art = generateArtifact(60, new Rng(1));
    art.value = levelThreshold(L + 4);
    addToInventory(hero, art);
    w.deposit([art.id]);
    expect(w.town.reserve).toBe(levelThreshold(L + 1));
    expect(w.town.seeping).toBeGreaterThan(0);
    expect(w.town.lifetimeDeposits).toBe(art.value);
    const total = w.town.reserve + w.town.seeping!;
    const seen: number[] = [];
    for (let d = 0; d < 6; d++) { w.endDay(); seen.push(w.town.level); }
    for (let i = 1; i < seen.length; i++) expect(seen[i] - seen[i - 1]).toBeLessThanOrEqual(1);
    expect(seen[0]).toBeLessThanOrEqual(L + 1);
    expect(w.town.seeping ?? 0).toBeLessThan(total);
  });
});
