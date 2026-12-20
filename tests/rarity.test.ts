import { describe, expect, it } from 'vitest';
import { RARITY_POWER, generateItem, itemValue, rarityOf, rarityWeights, rollRarity } from '../src/core/items';
import { Rng } from '../src/core/rng';
import { RARITIES } from '../src/core/types';
import { Battle } from '../src/core/battle';
import { newHero, equip, addToInventory } from '../src/core/hero';
import { World } from '../src/world/world';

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
