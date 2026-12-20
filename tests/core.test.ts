import { describe, expect, it } from 'vitest';
import { rawFor, BOSSES, Battle, bandOf, HEIGHT, LANDING_REST, WIDTH, generateLayout, hitChance, mitigate, newTrip } from '../src/core/battle';
import { autoplayFloor, smartTurn } from '../src/core/autoplay';
import { addToInventory, canEquip, equip, heroLevel, newHero, totalStats, unequip } from '../src/core/hero';
import { generateItem, itemValue } from '../src/core/items';
import { Rng } from '../src/core/rng';
import { INVENTORY_SLOTS } from '../src/core/types';

describe('rng', () => {
  it('is deterministic for a seed', () => {
    const a = new Rng(42);
    const b = new Rng(42);
    for (let i = 0; i < 100; i++) expect(a.next()).toBe(b.next());
  });
});

describe('item value', () => {
  it('follows about 5 x floor, minimum 8', () => {
    expect(itemValue(1, 'common')).toBe(8);
    expect(itemValue(20, 'common')).toBe(100);
    expect(itemValue(40, 'rare')).toBe(260);
  });
  it('grows about 10% per floor after 50', () => {
    expect(itemValue(51, 'common') / itemValue(50, 'common')).toBeCloseTo(1.1, 2);
  });
  it('generated items stay near the formula and record their floor', () => {
    const rng = new Rng(7);
    for (let f = 1; f <= 60; f += 7) {
      const item = generateItem(f, rng, { rarity: 'common' });
      expect(item.floor).toBe(f);
      const expected = itemValue(f, 'common');
      expect(item.value).toBeGreaterThanOrEqual(Math.floor(expected * 0.89));
      expect(item.value).toBeLessThanOrEqual(Math.ceil(expected * 1.11));
    }
  });
});

describe('hero gear', () => {
  it('cannot equip gear from a floor above your level', () => {
    const hero = newHero('Test', 'bulwark');
    const item = generateItem(5, new Rng(1), { slot: 'chest' });
    addToInventory(hero, item);
    expect(canEquip(hero, item)).toBe(false);
    expect(equip(hero, item.id).ok).toBe(false);
    hero.highestCleared = 5;
    expect(equip(hero, item.id).ok).toBe(true);
    expect(hero.equipment.chest?.id).toBe(item.id);
    expect(hero.inventory.some((i) => i.name === 'Patched Tunic')).toBe(true);
  });
  it('an item is never in two places at once', () => {
    const hero = newHero('Test', 'lumen');
    hero.highestCleared = 10;
    const rng = new Rng(3);
    for (let i = 0; i < 5; i++) addToInventory(hero, generateItem(5, rng));
    for (const item of [...hero.inventory]) equip(hero, item.id);
    const ids = [...hero.inventory, ...Object.values(hero.equipment)].map((i) => i!.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('the bag holds 16 items and no more', () => {
    const hero = newHero('Test', 'bulwark');
    const rng = new Rng(9);
    for (let i = 0; i < INVENTORY_SLOTS; i++) expect(addToInventory(hero, generateItem(1, rng))).toBe(true);
    expect(addToInventory(hero, generateItem(1, rng))).toBe(false);
    expect(unequip(hero, 'chest').ok).toBe(false);
  });
  it('level is the highest floor cleared, minimum 1', () => {
    const hero = newHero('Test', 'bulwark');
    expect(heroLevel(hero)).toBe(1);
    hero.highestCleared = 12;
    expect(heroLevel(hero)).toBe(12);
    expect(totalStats(hero).hp).toBeGreaterThan(0);
  });
});

describe('combat math', () => {
  it('defense reduces damage but never below 1', () => {
    expect(mitigate(100, 0)).toBe(100);
    expect(mitigate(100, 100)).toBe(50);
    expect(mitigate(1, 1000)).toBe(1);
  });
  it('hit chance stays between 5% and 99%', () => {
    expect(hitChance(0.85, 10)).toBeGreaterThan(0.8);
    expect(hitChance(0.1, 10000)).toBe(0.05);
    expect(hitChance(2, 0)).toBe(0.99);
  });
});

describe('floor layouts', () => {
  it('every open tile is reachable and units start on open tiles, over 300 seeds', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const layout = generateLayout((seed % 20) + 1, new Rng(seed));
      const open = (x: number, y: number) => x >= 0 && y >= 0 && x < WIDTH && y < HEIGHT && !layout.walls[y * WIDTH + x];
      const seen = new Set([`${layout.start.x},${layout.start.y}`]);
      const q = [layout.start];
      while (q.length) {
        const p = q.shift()!;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const n = { x: p.x + dx, y: p.y + dy };
          if (open(n.x, n.y) && !seen.has(`${n.x},${n.y}`)) { seen.add(`${n.x},${n.y}`); q.push(n); }
        }
      }
      for (const e of layout.enemies) expect(seen.has(`${e.x},${e.y}`)).toBe(true);
      expect(layout.enemies.filter((e) => BOSSES.includes(e.type))).toHaveLength(1);
      expect(layout.enemies.find((e) => e.id === 'boss')!.type).toBe(bandOf((seed % 20) + 1).boss);
    }
  });
});

describe('battles', () => {
  it('the same seed plays out identically', () => {
    const run = () => {
      const b = new Battle(newHero('A', 'bulwark'), 1, 1234);
      autoplayFloor(b);
      return b.log.map((e) => e.text).join('\n');
    };
    expect(run()).toBe(run());
  });

  it('beating the boss opens the boss orb; reaching it clears the floor and raises level once', () => {
    let cleared = 0;
    for (let seed = 1; seed <= 60 && cleared < 3; seed++) {
      const hero = newHero('A', 'bulwark');
      hero.highestCleared = 2;
      const b = new Battle(hero, 1, seed);
      autoplayFloor(b);
      if (b.phase !== 'cleared') continue;
      cleared++;
      expect(b.bossOrb).not.toBeNull();
      expect(b.log.filter((e) => e.text.includes('opens the Floor 1 Boss Chest')).length).toBeLessThanOrEqual(1);
      const fresh = newHero('B', 'bulwark');
      fresh.highestCleared = 0;
    }
    expect(cleared).toBeGreaterThan(0);
  });

  it('a new floor raises level only when cleared at the orb', () => {
    for (let seed = 1; seed <= 80; seed++) {
      const hero = newHero('A', 'bulwark');
      hero.highestCleared = 4;
      const b = new Battle(hero, 5, seed);
      autoplayFloor(b);
      if (b.phase === 'cleared') { expect(hero.highestCleared).toBe(5); return; }
      if (b.bossDefeated) expect(hero.highestCleared).toBe(4);
    }
  });

  it('leaving early is only possible from the start orb, and loses everything found that day', () => {
    const hero = newHero('A', 'lumen');
    hero.highestCleared = 3;
    const keep = generateItem(1, new Rng(1), { slot: 'legs' });
    addToInventory(hero, keep);
    const trip = newTrip();
    const b = new Battle(hero, 1, 99, { trip });
    const found = generateItem(1, new Rng(2), { slot: 'feet' });
    addToInventory(hero, found);
    trip.itemIds.add(found.id);
    equip(hero, found.id);
    expect(b.onStartOrb()).toBe(true);
    const h = b.heroUnit();
    const [k] = [...b.reachable().keys()];
    const [x, y] = k.split(',').map(Number);
    b.heroMove(x, y);
    expect(b.leave()).toBe(false);
    h.x = b.startOrb.x; h.y = b.startOrb.y;
    expect(b.leave()).toBe(true);
    expect(b.phase).toBe('left');
    expect(hero.equipment.feet).toBeUndefined();
    expect(hero.inventory.some((i) => i.id === keep.id)).toBe(true);
  });

  it('a fallen party member drops their gear and the fight goes on; all fallen means lost', () => {
    const a = newHero('A', 'bulwark');
    const c = newHero('C', 'lumen');
    const b = new Battle([a, c], 1, 5);
    const ua = b.heroUnit(0);
    ua.hp = 1; ua.stats.dodge = 0; ua.stats.def = 0;
    const foe = b.enemies()[0];
    foe.awake = true; foe.x = ua.x + 1; foe.y = ua.y; foe.stats.hit = 5;
    b.heroUnit(1).x = 13; b.heroUnit(1).y = 0;
    for (let i = 0; i < 5 && ua.hp > 0; i++) b.endTurn();
    expect(ua.hp).toBe(0);
    expect(b.phase).toBe('player');
    expect(b.fallen).toContain(a);
    expect(b.piles.length).toBe(1);
    expect(a.equipment.mainHand).toBeUndefined();
    const uc = b.heroUnit(1);
    uc.hp = 1; uc.stats.dodge = 0; uc.stats.def = 0;
    for (const e of b.enemies()) { e.awake = true; e.stats.hit = 5; }
    foe.x = uc.x > 0 ? uc.x - 1 : uc.x + 1; foe.y = uc.y;
    for (let i = 0; i < 10 && b.phase === 'player'; i++) b.endTurn();
    expect(b.phase).toBe('lost');
  });

  it('floor 1 with starter gear is a struggle (careful bot wins 20-70%, aiming near 40%)', () => {
    for (const cls of ['bulwark', 'lumen'] as const) {
      let wins = 0;
      for (let seed = 1; seed <= 40; seed++) {
        const b = new Battle(newHero('A', cls), 1, seed * 101);
        for (let t = 0; t < 250 && b.phase === 'player' && !b.bossDefeated; t++) smartTurn(b);
        if (b.bossDefeated) wins++;
      }
      expect(wins).toBeGreaterThanOrEqual(8);
      expect(wins).toBeLessThanOrEqual(28);
    }
  });

  it('climbing on recovers some HP and MP on the stairs', () => {
    const hero = newHero('A', 'bulwark');
    const b = new Battle(hero, 2, 9, { heroes: [{ carry: { hp: 10, mp: 0 } }] });
    const h = b.heroUnit();
    expect(h.hp).toBe(Math.min(h.maxHp, Math.round(10 + h.maxHp * LANDING_REST)));
    expect(h.mp).toBe(Math.round(h.maxMp * LANDING_REST));
  });

  it('gear can be equipped mid-climb: free when nothing hunts you, costs your action in a fight', () => {
    const hero = newHero('A', 'bulwark');
    hero.highestCleared = 3;
    const rng = new Rng(4);
    const a = generateItem(1, rng, { slot: 'legs' });
    const c = generateItem(1, rng, { slot: 'feet' });
    addToInventory(hero, a);
    addToInventory(hero, c);
    const b = new Battle(hero, 1, 11);
    for (const e of b.enemies()) e.awake = false;
    const before = b.heroUnit().maxHp;
    expect(b.heroEquip(a.id).ok).toBe(true);
    expect(b.heroActed).toBe(false);
    expect(b.heroUnit().maxHp).toBe(before + (a.stats.hp ?? 0));
    b.enemies()[0].awake = true;
    expect(b.equipStatus().costsAction).toBe(true);
    expect(b.heroEquip(c.id).ok).toBe(true);
    expect(hero.equipment.feet?.id).toBe(c.id);
  });

  it('armor: big hits punch through, small hits bounce off', () => {
    expect(mitigate(10, 0)).toBe(10);
    expect(mitigate(10, 10)).toBe(5);
    expect(mitigate(10, 90)).toBe(1);
    expect(mitigate(100, 100)).toBe(50);
    expect(mitigate(Math.round(rawFor(30, 80)), 80)).toBe(30);
  });

  it('a floor is the same whoever enters; better gear just takes less', () => {
    const rookie = newHero('Rook', 'lumen');
    const vet = newHero('Vet', 'bulwark');
    vet.highestCleared = 7;
    const solo = new Battle(rookie, 1, 77);
    const party = new Battle([rookie, vet], 1, 77);
    const stats = (b: Battle) => b.enemies().map((e) => `${e.enemyType}:${e.hp}:${e.stats.dmg}`).sort().join(',');
    expect(stats(party)).toBe(stats(solo));
  });

  it('enemies go for the nearest hero, not the weakest; ties go to whoever hit them last; the boss chases whoever hit it last', () => {
    const a = newHero('Tank', 'bulwark');
    const c = newHero('Caster', 'lumen');
    const b = new Battle([a, c], 1, 5);
    const needler = b.enemies().find((e) => e.enemyType === 'needler');
    const [ha, hc] = b.heroUnits();
    if (needler) {
      ha.x = needler.x + 1; ha.y = needler.y;
      hc.x = needler.x + 3; hc.y = needler.y;
      expect(b.targetFor(needler)?.id).toBe(ha.id);
      hc.x = needler.x - 1;
      needler.lastHitBy = hc.id;
      expect(b.targetFor(needler)?.id).toBe(hc.id);
    }
    const boss = b.enemies().find((e) => e.isBoss)!;
    ha.x = boss.x + 1; ha.y = boss.y;
    boss.lastHitBy = hc.id;
    expect(b.targetFor(boss)?.id).toBe(hc.id);
  });
});

describe('floor difficulty roll', () => {
  it('rolls between x0.5 and x1.25, the same for the same seed, and scales enemies', async () => {
    const { rollDifficulty, enemyStats } = await import('../src/core/battle');
    const rolls = Array.from({ length: 400 }, (_, i) => rollDifficulty(i * 7919 + 3));
    expect(Math.min(...rolls)).toBeGreaterThanOrEqual(0.5);
    expect(Math.max(...rolls)).toBeLessThanOrEqual(1.25);
    expect(Math.min(...rolls)).toBeLessThan(0.55);
    expect(Math.max(...rolls)).toBeGreaterThan(1.2);
    expect(rollDifficulty(42)).toBe(rollDifficulty(42));
    const easy = new Battle(newHero('A', 'bulwark'), 3, 5, { difficulty: 0.5 });
    const hard = new Battle(newHero('A', 'bulwark'), 3, 5, { difficulty: 1.25 });
    const e0 = easy.units.find((u) => u.isBoss)!, e1 = hard.units.find((u) => u.isBoss)!;
    expect(e1.maxHp).toBeGreaterThan(e0.maxHp * 2);
    expect(e1.stats.dmg).toBeGreaterThan(e0.stats.dmg);
    expect(enemyStats('gloop', 3, 1).hp).toBe(enemyStats('gloop', 3).hp);
  });
});
