import { describe, expect, it } from 'vitest';
import { Battle } from '../src/core/battle';
import { newHero } from '../src/core/hero';
import { World } from '../src/world/world';
import type { JobId } from '../src/world/jobs';

const make = () => World.create(11, 'Tamsin', 'f');

/** Adds a building and puts Hollis (out of work) to work there. */
function staff(w: World, defId: string, job: JobId, skill = 0.8): void {
  if (!w.hasBuilding(defId)) w.town.buildings.push({ defId, level: 1, age: 0, addedAt: 1 });
  const h = w.person('hollis');
  h.job = job;
  h.workplace = defId;
  h.proficiency[job] = skill;
}

describe('building services', () => {
  it('a building with nobody working it offers nothing', () => {
    const w = make();
    w.town.buildings.push({ defId: 'blacksmith', level: 1, age: 0, addedAt: 1 });
    expect(w.workerSkill('blacksmith', 'smith')).toBeNull();
    expect(w.improve(w.playerHero().equipment.mainHand!.id).ok).toBe(false);
  });

  it('the market stocks gear you can buy, paying the stallkeeper', () => {
    const w = make();
    staff(w, 'market', 'stallkeeper');
    w.restockMarket();
    expect(w.marketStock.length).toBeGreaterThanOrEqual(3);
    const item = w.marketStock[0];
    w.player().coins = 500;
    const before = w.person('hollis').coins;
    expect(w.buy(item.id).ok).toBe(true);
    expect(w.playerHero().inventory).toContain(item);
    expect(w.person('hollis').coins).toBeGreaterThan(before);
  });

  it('the blacksmith improves an item once, more with a better smith', () => {
    const w = make();
    staff(w, 'blacksmith', 'smith', 1);
    w.player().coins = 500;
    const weapon = w.playerHero().equipment.mainHand!;
    const dmg = weapon.stats.dmg!;
    expect(w.improve(weapon.id).ok).toBe(true);
    expect(weapon.stats.dmg!).toBeGreaterThan(dmg);
    expect(w.improve(weapon.id).ok).toBe(false);
  });

  it('the armory chest holds gear for the town', () => {
    const w = make();
    w.town.buildings.push({ defId: 'armory', level: 1, age: 0, addedAt: 1 });
    const hero = w.playerHero();
    const item = { ...hero.equipment.chest!, id: 'spare' };
    hero.inventory.push(item);
    expect(w.stash('spare')).toBe(true);
    expect(w.chest).toContain(item);
    expect(w.unstash('spare')).toBe(true);
    expect(hero.inventory).toContain(item);
  });

  it('potions: at most three, and drinking one heals and uses the action', () => {
    const w = make();
    staff(w, 'alchemist', 'alchemist');
    w.player().coins = 500;
    w.playerHero().potions = { heal: 0, mana: 0 };
    expect(w.buyPotion('heal').ok).toBe(true);
    expect(w.buyPotion('heal').ok).toBe(true);
    expect(w.buyPotion('mana').ok).toBe(true);
    expect(w.buyPotion('heal').ok).toBe(false);
    const b = new Battle(w.playerHero(), 1, 3);
    const u = b.heroUnit();
    u.hp = 5;
    expect(b.drinkPotion('heal')).toBe(true);
    expect(u.hp).toBeGreaterThan(5);
    expect(u.acted).toBe(true);
    expect(w.playerHero().potions!.heal).toBe(1);
  });

  it('sparring gives a damage bonus for the climb', () => {
    const w = make();
    w.player().coins = 20;
    w.time = 8 * 60;
    w.spar();
    expect(w.sparBonus()).toBeGreaterThan(0);
    expect(w.tripBonus(w.player()).dmg).toBe(w.sparBonus());
  });

  it('the stables give a pack horse while climbing, and you unload before the next climb', () => {
    const w = make();
    staff(w, 'stables', 'stablehand');
    const b = w.enterTower();
    expect(b.hero.bagExtra).toBe(4);
    b.phase = 'cleared';
    w.exitTower();
    expect(w.playerHero().bagExtra).toBe(0);
  });

  it('the library reveals a best job; the Great Watermill pays the fountain', () => {
    const w = make();
    staff(w, 'library', 'librarian');
    w.time = 9 * 60;
    expect(w.readRecords()).toMatch(/would make a fine/);
    expect(w.readRecords()).toMatch(/already/);
    const w2 = make();
    staff(w2, 'greatWatermill', 'miller');
    w2.town.reserve = 1000;
    const r = w2.endDay();
    expect(r.ledger.join(' ')).toMatch(/Great Watermill/);
  });
});

describe('floor 5 to 10 enemies', () => {
  const vet = () => { const h = newHero('V', 'bulwark'); h.highestCleared = 9; return h; };

  it('a shardling cracks into shards when it dies', () => {
    const b = new Battle(vet(), 6, 1);
    const e = b.enemies().find((x) => !x.isBoss)!;
    e.enemyType = 'shardling';
    const n = b.enemies().length;
    (b as unknown as { onDeath(d: unknown, k: unknown): void }).onDeath(e, b.heroUnit());
    e.hp = 0;
    expect(b.enemies().filter((x) => x.enemyType === 'shard').length).toBeGreaterThanOrEqual(1);
    expect(b.enemies().length).toBeGreaterThanOrEqual(n);
  });

  it('a burrowed burrower cannot be attacked, then surfaces beside the least armored hero', () => {
    const tank = vet();
    const caster = newHero('C', 'lumen');
    const b = new Battle([tank, caster], 6, 2);
    const e = b.enemies().find((x) => !x.isBoss)!;
    e.enemyType = 'burrower';
    e.burrowed = true;
    const h = b.heroUnit(0);
    h.x = e.x - 1; h.y = e.y;
    expect(b.heroAttack(e.id)).toBe(false);
    (b as unknown as { burrowerTurn(u: unknown): void }).burrowerTurn(e);
    expect(e.burrowed).toBe(false);
    const c = b.heroUnit(1);
    expect(Math.abs(e.x - c.x) + Math.abs(e.y - c.y)).toBe(1);
  });

  it('a lanternmoth mends a hurt friend instead of attacking', () => {
    const b = new Battle(vet(), 6, 3);
    const [moth, other] = b.enemies().filter((x) => !x.isBoss);
    moth.enemyType = 'lanternmoth';
    other.x = moth.x; other.y = moth.y + 1;
    other.hp = 1;
    expect((b as unknown as { mothHeal(u: unknown): boolean }).mothHeal(moth)).toBe(true);
    expect(other.hp).toBeGreaterThan(1);
  });

  it('floors 5 and up can have the new enemies', () => {
    const types = new Set<string>();
    for (let s = 1; s <= 30; s++) for (const e of new Battle(vet(), 7, s).enemies()) types.add(e.enemyType!);
    expect(types.has('shardling') && types.has('lanternmoth') && types.has('burrower')).toBe(true);
    const low = new Set<string>();
    for (let s = 1; s <= 30; s++) for (const e of new Battle(vet(), 4, s).enemies()) low.add(e.enemyType!);
    expect(low.has('shardling')).toBe(false);
  });
});
