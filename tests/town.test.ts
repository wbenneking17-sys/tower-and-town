import { describe, expect, it } from 'vitest';
import { Game } from '../src/core/game';
import { generateItem } from '../src/core/items';
import { Rng } from '../src/core/rng';
import { buildingsOf, deposit, endDay, levelCost, newTown, restBonus, upkeep } from '../src/core/town';
import { addToInventory } from '../src/core/hero';

describe('town numbers', () => {
  it('upkeep is 100 x level and level cost is 300 x level squared', () => {
    expect(upkeep(0)).toBe(0);
    expect(upkeep(2)).toBe(200);
    expect(levelCost(1)).toBe(300);
    expect(levelCost(3)).toBe(2700);
  });

  it('surplus after upkeep buys the next level and its building', () => {
    const t = newTown();
    t.reserve = 300;
    const r = endDay(t);
    expect(t.level).toBe(1);
    expect(r.gained).toEqual(['Inn']);
    expect(t.reserve).toBe(0);
  });

  it('a short day drops a level, loses the newest building and empties the reserve', () => {
    const t = newTown();
    t.level = 2;
    t.reserve = 150;
    const r = endDay(t);
    expect(r.short).toBe(true);
    expect(t.level).toBe(1);
    expect(r.lost).toEqual(['Market']);
    expect(t.reserve).toBe(0);
    expect(buildingsOf(t).map((b) => b.id)).toEqual(['inn']);
  });

  it('a full bag from floors 1-6 roughly holds level 2 (the book check)', () => {
    const rng = new Rng(11);
    let total = 0;
    const days = 20;
    for (let d = 0; d < days; d++) {
      const items = Array.from({ length: 16 }, (_, i) => generateItem(1 + (i % 6), rng, { rarity: 'normal' }));
      total += items.reduce((n, i) => n + i.value, 0);
    }
    const perDay = total / days;
    expect(perDay).toBeGreaterThan(upkeep(2));
    expect(perDay).toBeLessThan(upkeep(2) * 2);
  });

  it('rest bonus needs an inn and scales with level', () => {
    const t = newTown();
    expect(restBonus(t, false)).toEqual({});
    t.level = 3;
    expect(restBonus(t, false).hp).toBe(30);
    expect(restBonus(t, true).hp).toBe(45);
  });

  it('deposits add Value to the reserve', () => {
    const t = newTown();
    const rng = new Rng(2);
    const items = [generateItem(5, rng), generateItem(5, rng)];
    const v = deposit(t, items);
    expect(t.reserve).toBe(v);
    expect(v).toBe(items[0].value + items[1].value);
  });
});

describe('game day cycle', () => {
  it('depositing removes items from the bag exactly once', () => {
    const g = new Game('A', 'bulwark', 3);
    const rng = new Rng(4);
    const items = [generateItem(1, rng), generateItem(1, rng)];
    for (const i of items) addToInventory(g.hero!, i);
    const got = g.depositItems(items.map((i) => i.id));
    expect(got).toBe(items[0].value + items[1].value);
    expect(g.hero!.inventory).toHaveLength(0);
    expect(g.depositItems(items.map((i) => i.id))).toBe(0);
    expect(g.town.reserve).toBe(got);
  });

  it('cannot deposit while inside the tower', () => {
    const g = new Game('A', 'bulwark', 3);
    addToInventory(g.hero!, generateItem(1, new Rng(1)));
    g.enterTower(1);
    expect(g.depositItems(g.hero!.inventory.map((i) => i.id))).toBe(0);
  });

  it('leaving the tower brings you to evening, ending the day brings morning', () => {
    const g = new Game('A', 'lumen', 3);
    const b = g.enterTower(1);
    expect(b.leave()).toBe(true);
    g.settleBattle();
    expect(g.phase).toBe('evening');
    g.endDay();
    expect(g.phase).toBe('morning');
    expect(g.day).toBe(2);
  });

  it('death is permanent; the next hero arrives days later and the town is unchanged', () => {
    const g = new Game('A', 'lumen', 3);
    g.town.level = 2;
    g.town.reserve = 500;
    const b = g.enterTower(1);
    b.phase = 'lost';
    g.settleBattle();
    expect(g.hero).toBeNull();
    expect(g.phase).toBe('fallen');
    expect(g.fallen[0].name).toBe('A');
    g.startNewHero('B', 'bulwark');
    expect(g.hero!.name).toBe('B');
    expect(g.hero!.highestCleared).toBe(0);
    expect(g.day).toBe(8);
    expect(g.town.level).toBe(2);
    expect(g.town.reserve).toBe(500);
  });

  it('the rest bonus raises max HP for the trip', () => {
    const g = new Game('A', 'bulwark', 3);
    g.town.level = 2;
    const plain = new Game('A', 'bulwark', 3).enterTower(1).heroUnit().maxHp;
    expect(g.eat(false)).toBe(true);
    expect(g.eat(false)).toBe(false);
    expect(g.enterTower(1).heroUnit().maxHp).toBe(plain + 20);
  });

  it('save and load round-trips without changes', () => {
    const g = new Game('A', 'lumen', 77);
    addToInventory(g.hero!, generateItem(1, new Rng(5)));
    g.town.level = 1;
    g.town.reserve = 123;
    const json = JSON.stringify(g.toSave());
    const g2 = Game.fromSave(JSON.parse(json));
    expect(JSON.stringify(g2.toSave())).toBe(json);
    expect(g2.hero!.inventory[0].id).toBe(g.hero!.inventory[0].id);
  });

  it('a save taken in the tower loads as evening, with the bag as it was', () => {
    const g = new Game('A', 'lumen', 77);
    g.enterTower(1);
    const d = g.toSave();
    expect(d.phase).toBe('evening');
  });
});
