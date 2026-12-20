import { describe, expect, it } from 'vitest';
import { Battle } from '../src/core/battle';
import { addToInventory, advanceCurses, canEquip, equip, heroTweaks, newHero, totalStats, unequip } from '../src/core/hero';
import type { Hero } from '../src/core/hero';
import { CURSE_HP_CUT, SET_SLOTS, generateCursed, generateItem, generateSetPiece, isLocked, itemValue, rollRarity } from '../src/core/items';
import { Rng } from '../src/core/rng';
import type { Item } from '../src/core/types';

function wear(h: Hero, item: Item): void {
  addToInventory(h, item);
  const r = equip(h, item.id);
  if (!r.ok) throw new Error(r.reason);
}

type Chesty = { chest: { x: number; y: number; opened: boolean; boss?: string } | null; tryPickups: (u: unknown) => void };

/** Puts a boss chest beside the active hero and opens it. */
function openChest(b: Battle): void {
  const u = b.heroUnit();
  const c = b as unknown as Chesty;
  c.chest = { x: u.x, y: u.y, opened: false, boss: 'Test Boss' };
  c.tryPickups(u);
}

describe('set pieces', () => {
  it('are class sets of five, never the weapon, worth about 1,250 on floor 50', () => {
    const rng = new Rng(3);
    const have: string[] = [];
    for (let i = 0; i < 5; i++) {
      const p = generateSetPiece(50, rng, 'bulwark', have as never)!;
      expect(p.rarity).toBe('set');
      expect(p.set).toBe('unbrokenGate');
      expect(p.slot).not.toBe('mainHand');
      expect(have).not.toContain(p.slot); // missing pieces come first
      have.push(p.slot);
      expect(p.effects).toHaveLength(1);
      expect(p.effects[0].kind).toBe('setTweak');
    }
    expect([...have].sort()).toEqual([...SET_SLOTS].sort());
    expect(generateSetPiece(50, rng, 'lumen', ['chest'])!.set).toBe('lanternwake');
    expect(itemValue(50, 'set')).toBe(1250);
    const off = generateSetPiece(50, new Rng(1), 'lumen', ['chest', 'legs', 'feet', 'hands'])!;
    expect(off.weaponKind).toBe('focus');
    // Stronger than legendary, never rolled by chance.
    const rng2 = new Rng(8);
    for (let i = 0; i < 20000; i++) expect(rollRarity(80, rng2, { better: 1 })).not.toMatch(/set|cursed/);
  });

  it('only fit their own class, and wake the full-set power with all five', () => {
    const b = newHero('B', 'bulwark');
    b.highestCleared = 50;
    const l = newHero('L', 'lumen');
    l.highestCleared = 50;
    const rng = new Rng(11);
    expect(canEquip(l, generateSetPiece(50, rng, 'bulwark')!)).toBe(false);
    const have: Item['slot'][] = [];
    for (let i = 0; i < 4; i++) { const p = generateSetPiece(50, rng, 'bulwark', have)!; have.push(p.slot); wear(b, p); }
    expect(heroTweaks(b).size).toBe(4);
    expect(heroTweaks(b).has('braceCoversAllies')).toBe(false);
    wear(b, generateSetPiece(50, rng, 'bulwark', have)!);
    expect(heroTweaks(b).has('braceCoversAllies')).toBe(true);
    expect(heroTweaks(b).has('bashAlwaysStuns')).toBe(true);
  });

  it('stretch Light Lance and make Shield Bash always stun', () => {
    const l = newHero('L', 'lumen');
    l.highestCleared = 50;
    wear(l, generateSetPiece(50, new Rng(2), 'lumen', ['offHand', 'chest', 'feet', 'hands'])!);
    expect(new Battle(l, 1, 4).abilities().find((a) => a.id === 'lightLance')!.range).toBe(6);
    const fresh = newHero('M', 'lumen');
    expect(new Battle(fresh, 1, 4).abilities().find((a) => a.id === 'lightLance')!.range).toBe(4);
  });

  it('drop from floor 50 boss chests, one per hero, each for their own class', () => {
    let found = 0;
    for (let seed = 1; seed < 200 && found < 3; seed++) {
      const a = newHero('A', 'bulwark');
      const z = newHero('Z', 'lumen');
      a.highestCleared = z.highestCleared = 50;
      const b = new Battle([a, z], 50, seed);
      openChest(b);
      const pa = a.inventory.filter((i) => i.set);
      const pz = z.inventory.filter((i) => i.set);
      if (!pa.length) { expect(pz).toHaveLength(0); continue; }
      found++;
      expect(pa).toHaveLength(1);
      expect(pz).toHaveLength(1);
      expect(pa[0].set).toBe('unbrokenGate');
      expect(pz[0].set).toBe('lanternwake');
    }
    expect(found).toBe(3);
    // Never below floor 50.
    for (let seed = 1; seed < 100; seed++) {
      const a = newHero('A', 'bulwark');
      openChest(new Battle(a, 49, seed));
      expect(a.inventory.some((i) => i.set)).toBe(false);
    }
  });
});

describe('cursed gear', () => {
  it('is strong, carries a penalty and a goal, and comes from floor 20 chests and vaults', () => {
    const c = generateCursed(30, new Rng(5));
    expect(c.rarity).toBe('cursed');
    expect(c.curse).toBeDefined();
    expect(c.curse!.progress).toBe(0);
    expect([10, 15]).toContain(c.curse!.need);
    expect(c.effects.some((e) => e.kind === 'firstHitStun' || e.kind === 'lastStand')).toBe(true);
    let cursed = 0;
    for (let seed = 1; seed < 800; seed++) {
      const a = newHero('A', 'bulwark');
      openChest(new Battle(a, 25, seed));
      if (a.inventory.some((i) => i.curse)) cursed++;
    }
    expect(cursed / 800).toBeGreaterThan(0.02);
    expect(cursed / 800).toBeLessThan(0.09);
    for (let seed = 1; seed < 200; seed++) {
      const a = newHero('A', 'bulwark');
      openChest(new Battle(a, 19, seed));
      expect(a.inventory.some((i) => i.curse)).toBe(false);
    }
  });

  it('locks on until its goal is met, then comes off but keeps its penalty', () => {
    const h = newHero('A', 'bulwark');
    h.highestCleared = 30;
    const c = generateCursed(30, new Rng(5));
    c.slot = 'feet';
    c.curse = { goal: 'bosses', need: 3, progress: 0, penalty: 'maxHp' };
    const before = totalStats(h).hp;
    wear(h, c);
    expect(isLocked(c)).toBe(true);
    expect(unequip(h, 'feet').ok).toBe(false);
    const other = generateItem(10, new Rng(1), { slot: 'feet' });
    addToInventory(h, other);
    expect(canEquip(h, other)).toBe(false);
    expect(equip(h, other.id).ok).toBe(false);
    // The penalty bites: 30% off max HP, after the item's own HP.
    const withIt = totalStats(h).hp;
    expect(withIt).toBe(Math.round((before + (c.stats.hp ?? 0)) * (1 - CURSE_HP_CUT)));
    // Floors don't count toward a boss curse.
    expect(advanceCurses(h, 'floors')).toHaveLength(0);
    advanceCurses(h, 'bosses');
    advanceCurses(h, 'bosses');
    expect(advanceCurses(h, 'bosses')[0]).toContain('lifts');
    expect(isLocked(c)).toBe(false);
    expect(equip(h, other.id).ok).toBe(true);
    expect(h.equipment.feet).toBe(other);
  });

  it('counts boss kills in battle and blocks potions', () => {
    const h = newHero('A', 'bulwark');
    h.highestCleared = 30;
    h.potions = { heal: 2, mana: 0 };
    const c = generateCursed(30, new Rng(5));
    c.curse = { goal: 'bosses', need: 10, progress: 0, penalty: 'noPotions' };
    wear(h, c);
    const b = new Battle(h, 1, 7);
    expect(b.drinkPotion('heal')).toBe(false);
    expect(h.potions.heal).toBe(2);
    const boss = b.enemies().find((e) => e.isBoss)!;
    (b as unknown as { onDeath: (d: unknown, k: unknown) => void }).onDeath(boss, b.heroUnit());
    expect(c.curse!.progress).toBe(1);
  });
});
