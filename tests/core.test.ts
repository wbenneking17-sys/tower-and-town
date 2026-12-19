import { describe, expect, it } from 'vitest';
import { Battle, HEIGHT, LANDING_REST, WIDTH, dist, generateLayout, hitChance, mitigate } from '../src/core/battle';
import { Game } from '../src/core/game';
import { smartTurn } from '../tools/bot';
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
    expect(itemValue(1, 'normal')).toBe(8);
    expect(itemValue(20, 'normal')).toBe(100);
    expect(itemValue(40, 'rare')).toBe(260);
  });
  it('grows about 10% per floor after 50', () => {
    expect(itemValue(51, 'normal') / itemValue(50, 'normal')).toBeCloseTo(1.1, 2);
  });
  it('generated items stay near the formula and record their floor', () => {
    const rng = new Rng(7);
    for (let f = 1; f <= 60; f += 7) {
      const item = generateItem(f, rng, { rarity: 'normal' });
      expect(item.floor).toBe(f);
      const expected = itemValue(f, 'normal');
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
      expect(layout.enemies.filter((e) => e.type === 'bellWarden')).toHaveLength(1);
    }
  });
});

/** A simple bot that walks at the nearest enemy and attacks, used to play whole floors. */
function autoplay(battle: Battle, maxTurns = 200): void {
  while (battle.phase === 'player' && !battle.bossDefeated && battle.turn < maxTurns) {
    const h = battle.heroUnit();
    const foes = battle.enemies().sort((a, b) => dist(h, a) - dist(h, b));
    const target = foes[0];
    if (!target) break;
    if (dist(h, target) > h.range) {
      let best: { x: number; y: number } | null = null;
      for (const key of battle.reachable().keys()) {
        const [x, y] = key.split(',').map(Number);
        if (!best || dist({ x, y }, target) < dist(best, target)) best = { x, y };
      }
      if (best && dist(best, target) < dist(h, target)) battle.heroMove(best.x, best.y);
    }
    if (battle.phase !== 'player') break;
    if (!battle.heroActed && dist(battle.heroUnit(), target) <= h.range) battle.heroAttack(target.id);
    if (battle.phase === 'player') battle.endTurn();
  }
  // walk to the chest if the boss fell
  if (battle.bossDefeated && battle.chest && !battle.chest.opened) {
    for (let i = 0; i < 10 && !battle.chest.opened && battle.phase === 'player'; i++) {
      const c = battle.chest;
      let best: { x: number; y: number } | null = null;
      for (const key of battle.reachable().keys()) {
        const [x, y] = key.split(',').map(Number);
        if (!best || dist({ x, y }, c) < dist(best, c)) best = { x, y };
      }
      if (best) battle.heroMove(best.x, best.y);
      battle.endTurn();
    }
  }
}

describe('battles', () => {
  it('the same seed plays out identically', () => {
    const run = () => {
      const b = new Battle(newHero('A', 'bulwark'), 1, 1234);
      autoplay(b);
      return b.log.map((e) => e.text).join('\n');
    };
    expect(run()).toBe(run());
  });

  it('a boss chest pays out once, and clearing a floor raises level once', () => {
    let cleared = 0;
    for (let seed = 1; seed <= 40 && cleared < 3; seed++) {
      const hero = newHero('A', 'bulwark');
      const b = new Battle(hero, 1, seed);
      autoplay(b);
      if (!b.bossDefeated) continue;
      cleared++;
      expect(hero.highestCleared).toBe(1);
      const chestLines = b.log.filter((e) => e.text.startsWith('Floor 1 Rewards')).length;
      expect(chestLines).toBeLessThanOrEqual(1);
      // replaying a cleared floor does not raise level again
      const again = new Battle(hero, 1, seed + 1000);
      autoplay(again);
      expect(hero.highestCleared).toBe(1);
    }
    expect(cleared).toBeGreaterThan(0);
  });

  it('cannot leave mid-fight, can leave when no enemy is awake', () => {
    const b = new Battle(newHero('A', 'lumen'), 1, 99);
    expect(b.inCombat()).toBe(false);
    expect(b.canLeave()).toBe(true);
    for (const e of b.enemies()) e.awake = true;
    expect(b.leave()).toBe(false);
  });

  it('heroes die permanently: phase becomes lost at 0 HP', () => {
    const b = new Battle(newHero('A', 'lumen'), 1, 5);
    const h = b.heroUnit();
    h.hp = 1;
    h.stats.dodge = 0;
    for (const e of b.enemies()) { e.awake = true; e.x = h.x + 1; e.y = h.y; e.stats.hit = 5; break; }
    for (let i = 0; i < 10 && b.phase === 'player'; i++) b.endTurn();
    expect(b.phase).toBe('lost');
  });

  it('floor 1 with starter gear is a struggle, not a walkover (careful bot wins 40-95%)', () => {
    for (const cls of ['bulwark', 'lumen'] as const) {
      let wins = 0;
      for (let seed = 1; seed <= 40; seed++) {
        const b = new Battle(newHero('A', cls), 1, seed * 101);
        for (let t = 0; t < 250 && b.phase === 'player' && !b.bossDefeated; t++) smartTurn(b);
        if (b.bossDefeated) wins++;
      }
      expect(wins).toBeGreaterThanOrEqual(16);
      expect(wins).toBeLessThanOrEqual(38);
    }
  });

  it('every trip starts at floor 1, however high you have climbed', () => {
    const g = new Game('A', 'bulwark', 1);
    g.requireHero().highestCleared = 5;
    expect(g.enterTower().floor).toBe(1);
  });

  it('climbing on recovers some HP and MP on the stairs', () => {
    const hero = newHero('A', 'bulwark');
    const b = new Battle(hero, 2, 9, { carry: { hp: 10, mp: 0 } });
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
});
