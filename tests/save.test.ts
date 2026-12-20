import { describe, expect, it } from 'vitest';
import { smartTurn } from '../src/core/autoplay';
import { generateItem } from '../src/core/items';
import { Rng } from '../src/core/rng';
import { DINNER, World } from '../src/world/world';

const make = (seed = 7) => World.create(seed, 'Tamsin', 'f');
const reload = (w: World) => World.fromSave(JSON.parse(JSON.stringify(w.toSave())));

/** Something found on this climb, as if picked up from a chest. */
function find(w: World, level = 1) {
  const it = generateItem(level, new Rng(99));
  w.playerHero().inventory.push(it);
  w.trip!.itemIds.add(it.id);
  return it;
}

describe('saving mid-climb', () => {
  it('a reload mid-floor picks the fight up exactly where it was', () => {
    const w = make();
    w.invite('brannoc');
    w.enterTower();
    smartTurn(w.battle!);
    smartTurn(w.battle!);
    const w2 = reload(w);
    expect(w2.phase).toBe('tower');
    expect(w2.battle).toBeTruthy();
    expect(w2.battle!.floor).toBe(w.battle!.floor);
    expect(w2.battle!.turn).toBe(w.battle!.turn);
    expect(w2.party).toEqual(w.party);
    expect(w2.time).toBe(w.time);
    expect(JSON.stringify(w2.toSave())).toBe(JSON.stringify(w.toSave()));
    // Same seeds, same fight: both play on identically.
    for (let i = 0; i < 4; i++) { smartTurn(w.battle!); smartTurn(w2.battle!); }
    expect(JSON.stringify(w2.toSave())).toBe(JSON.stringify(w.toSave()));
  });

  it('the reloaded fight commands the heroes in the reloaded town', () => {
    const w = make();
    w.invite('brannoc');
    w.enterTower();
    const w2 = reload(w);
    const b = w2.battle!;
    expect(b.party[0]).toBe(w2.playerHero());
    expect(b.party[1]).toBe(w2.person('brannoc').hero);
    expect(b.trip).toBe(w2.trip);
  });

  it("today's finds survive a reload and come home when you clear the floor", () => {
    const w = make();
    w.enterTower();
    const it = find(w);
    const w2 = reload(w);
    expect(w2.trip!.itemIds.has(it.id)).toBe(true);
    expect(w2.playerHero().inventory.some((i) => i.id === it.id)).toBe(true);
    const b = w2.battle!;
    for (const e of b.enemies()) e.hp = 0;
    b.phase = 'cleared';
    w2.exitTower();
    expect(w2.phase).toBe('town');
    expect(w2.playerHero().inventory.some((i) => i.id === it.id)).toBe(true);
  });

  it("finds from a floor you cleared are still yours after a reload on the next floor", () => {
    const w = make();
    w.enterTower();
    const it = find(w);
    for (const e of w.battle!.enemies()) e.hp = 0;
    w.battle!.phase = 'cleared';
    w.climbOn();
    const w2 = reload(w);
    expect(w2.battle!.floor).toBe(2);
    expect(w2.playerHero().inventory.some((i) => i.id === it.id)).toBe(true);
  });

  it('leaving by the start orb after a reload still loses what was found today', () => {
    const w = make();
    w.enterTower();
    const it = find(w);
    const w2 = reload(w);
    const b = w2.battle!;
    const h = b.heroUnit();
    h.x = b.startOrb.x; h.y = b.startOrb.y;
    expect(b.leave()).toBe(true);
    w2.exitTower();
    expect(w2.playerHero().inventory.some((i) => i.id === it.id)).toBe(false);
  });

  it('a climb that was saved cannot be started again after a reload', () => {
    const w = make();
    w.enterTower();
    const w2 = reload(w);
    expect(w2.climbedToday).toBe(true);
  });

  it('a night watch fight resumes after a reload', () => {
    for (let seed = 1; seed < 200; seed++) {
      const w = make(seed);
      for (let d = 0; d < 3; d++) w.endDay();
      if (w.phase !== 'town' || w.climbedToday) continue;
      const b = w.standWatch();
      if (!b) continue;
      const w2 = reload(w);
      expect(w2.watching).toBe(true);
      expect(w2.night?.threat).toEqual(w.night?.threat);
      expect(w2.battle!.guard).toBe(true);
      expect(JSON.stringify(w2.toSave())).toBe(JSON.stringify(w.toSave()));
      return;
    }
    throw new Error('no night with a threat found');
  });

  it('an older save from inside the tower, with no fight saved, comes home for dinner', () => {
    const w = make();
    const raw = JSON.parse(JSON.stringify(w.toSave()));
    raw.phase = 'tower';
    delete raw.climb;
    const w2 = World.fromSave(raw);
    expect(w2.phase).toBe('town');
    expect(w2.battle).toBeNull();
    expect(w2.time).toBeGreaterThanOrEqual(DINNER);
  });
});

describe('saving a night watch at the gate', () => {
  it('keeps the town ground under the fight', () => {
    const w = make();
    w.night = { threat: w.tonightThreat() ?? { enemies: ['husk', 'husk'], floor: 2, weak: false, beasts: true } };
    const b = w.standWatch();
    if (!b) return;
    const w2 = reload(w);
    expect(w2.battle!.ground === null).toBe(b.ground === null);
    if (b.ground) expect(w2.battle!.ground!.walls).toEqual(b.ground.walls);
  });
});
