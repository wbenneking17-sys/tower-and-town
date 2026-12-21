import { describe, expect, it } from 'vitest';
import { World } from '../src/world/world';
import { generateItem } from '../src/core/items';
import { Rng } from '../src/core/rng';

const make = (seed = 7) => World.create(seed, 'Tamsin', 'f');
const killAll = (w: World) => { const b = w.battle!; for (const u of b.units) if (u.kind === 'enemy') u.hp = 0; b.phase = 'cleared'; };
const item = (w: World, value: number) => { const it = generateItem(3, new Rng(value)); it.value = value; w.playerHero().inventory.push(it); return it; };

/** Raid the corrupted tower, kill its heart, and drop one item in its fountain. */
function cleanse(w: World, value = 13): void {
  w.time = 9 * 60;
  w.startRaid(); killAll(w);
  w.raidOn(); killAll(w);
  w.exitTower();
  const it = item(w, value);
  w.depositCorrupt([it.id]);
}

describe('the second town', () => {
  it('any deposit after the heart dies cleanses the tower and founds a town holding exactly that', () => {
    const w = make();
    cleanse(w, 13);
    expect(w.corrupt.cleansed).toBe(true);
    expect(w.outposts).toHaveLength(1);
    const t = w.outposts[0];
    expect(t.reserve).toBe(13);
    expect(t.level).toBe(1);
    expect(w.residents(t.id)).toHaveLength(0);
    expect(t.buildings.map((b) => b.defId)).toEqual(['houses']);
    expect(w.corrupt.nextSpireDay).toBeGreaterThanOrEqual(w.day + 18);
  });

  it('nothing to deposit without killing the heart, and the open fountain closes at day\'s end', () => {
    const w = make();
    const it = item(w, 50);
    expect(w.depositCorrupt([it.id])).toBe(0);
    w.time = 9 * 60;
    w.startRaid(); killAll(w); w.raidOn(); killAll(w); w.exitTower();
    expect(w.canCleanse()).toBe(true);
    w.night = { threat: null }; w.endDay();
    expect(w.canCleanse()).toBe(false);
    expect(w.depositCorrupt([it.id])).toBe(0);
  });

  it('travel takes the day; deposits there go to its own fountain', () => {
    const w = make();
    cleanse(w, 500);
    w.night = { threat: null }; w.endDay();
    const t = w.outposts[0];
    w.travelTo(t.id);
    expect(w.playerTown()).toBe(t);
    expect(w.canEnterTower().ok).toBe(false);
    w.night = { threat: null }; w.endDay();
    const before = t.reserve;
    const home = w.town.reserve;
    const it = item(w, 77);
    w.deposit([it.id]);
    expect(t.reserve).toBe(before + 77);
    expect(w.town.reserve).toBe(home);
    expect(() => w.standWatch()).toThrow();
    w.travelTo(null);
    expect(w.playerTown()).toBeNull();
  });

  it('settlers ask to move; accepting moves the household out of the first town', () => {
    const w = make(11);
    cleanse(w, 3000);
    let tries = 0;
    while (!w.settlerOffers.length && tries++ < 80) { w.night = { threat: null }; w.endDay(); }
    expect(w.settlerOffers.length).toBeGreaterThan(0);
    const o = w.settlerOffers[0];
    const p = w.person(o.personId);
    const fam = w.household(p).length;
    const homeBefore = w.living().length;
    w.acceptSettler(p.id);
    expect(p.townId).toBe(o.townId);
    expect(w.living().length).toBe(homeBefore - fam);
    expect(w.residents(o.townId).length).toBeGreaterThanOrEqual(fam);
  });

  it('an empty town never falls; it just sits empty at level 0', () => {
    const w = make();
    cleanse(w, 13);
    const t = w.outposts[0];
    for (let i = 0; i < 40; i++) { w.settlerOffers = []; w.night = { threat: null }; w.endDay(); if (w.phase === 'fallen') break; }
    expect(t.level).toBe(0);
    expect(t.fallen).toBeFalsy();
    expect(t.heart).toBeNull();
  });

  it('weeks after a cleansing a new corrupted tower takes root six hours from both towns', () => {
    const w = make();
    cleanse(w, 13);
    const first = w.corrupt.name;
    const due = w.corrupt.nextSpireDay!;
    while (w.day < due) { w.night = { threat: null }; w.endDay(); }
    expect(w.corrupt.cleansed).toBe(false);
    expect(w.corrupt.name).not.toBe(first);
    expect(w.corrupt.hours).toBe(6);
    expect(w.outposts[0].hours).toBe(6);
  });

  it('a lived-in town at level 0 grows a heart when the slime reaches it, and falls if it is left', () => {
    const w = make();
    cleanse(w, 13);
    const t = w.outposts[0];
    w.stranger(t.id);
    w.corrupt.cleansed = false;
    w.corrupt.nextSpireDay = null;
    t.slime = t.hours;
    t.reserve = 0; t.level = 0;
    w.night = { threat: null }; w.endDay();
    expect(t.heart).not.toBeNull();
    for (let i = 0; i < 10 && !t.fallen; i++) { w.night = { threat: null }; w.endDay(); }
    expect(t.fallen).toBe(true);
    expect(w.residents(t.id)).toHaveLength(0);
  });

  it('saves and loads the second town', () => {
    const w = make();
    cleanse(w, 400);
    const w2 = World.fromSave(JSON.parse(JSON.stringify(w.toSave())));
    expect(w2.outposts[0].reserve).toBe(400);
  });
});

describe('NPC heroes and hearts', () => {
  it('a strong free hero goes after a heart over the fountain on their own', () => {
    let killed = 0, tried = 0;
    for (let s = 1; s <= 8; s++) {
      const w = make(s);
      w.town.reserve = 0; w.town.level = 0;
      w.growHeart('Test.');
      w.time = 18 * 60 - 1;
      w.spend(5);
      if (w.climbReports.some((r) => /heart over the fountain/.test(r.text))) tried++;
      if (w.heart?.down) killed++;
    }
    expect(tried).toBeGreaterThan(0);
    expect(killed).toBeGreaterThan(0);
  });
});
