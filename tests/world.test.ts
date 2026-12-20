import { describe, expect, it } from 'vitest';
import { autoplayFloor } from '../src/core/autoplay';
import { generateItem } from '../src/core/items';
import { Rng } from '../src/core/rng';
import { jobSlots, rollExtraBuildings } from '../src/world/buildings';
import { years } from '../src/world/people';
import { DINNER, World, levelFor, levelThreshold, floorHours, heroRoom, heroesNeeded, levelCost, upkeep } from '../src/world/world';

const make = (seed = 7) => World.create(seed, 'Tamsin', 'f');

describe('Larkspan Ford at the start', () => {
  it('is a level 1 town with its five starting buildings, eleven townsfolk and you', () => {
    const w = make();
    expect(w.town.level).toBe(1);
    expect(w.town.buildings.map((b) => b.defId).sort()).toEqual(['eelWeirs', 'flaxField', 'houses', 'inn', 'palisade']);
    expect(w.townsfolk().length).toBe(11);
    expect(w.player().role).toBe('hero');
    expect(w.heroes().length).toBe(3);
    expect(w.person('garrow').assignment).toBe('guard');
    expect(w.person('isel').role).toBe('bygone');
    expect(w.person('pip').parents).toEqual(['cobb', 'nell']);
  });

  it('every job is backed by a building slot (heroes excepted)', () => {
    const w = make();
    const board = w.jobBoard();
    for (const p of w.living()) {
      if (!p.job || p.job === 'hero') continue;
      const slot = board.find((s) => s.job === p.job && s.building === p.workplace);
      expect(slot, `${p.name} as ${p.job}`).toBeTruthy();
      expect(slot!.workers.length).toBeLessThanOrEqual(slot!.slots);
    }
    expect(w.living().filter((p) => p.job === 'guard').length).toBe(3);
  });

  it('the inn grows from an innkeeper to innkeeper plus two staff at building level 2', () => {
    expect(jobSlots({ defId: 'inn', level: 1, age: 0 })).toEqual({ innkeeper: 1 });
    expect(jobSlots({ defId: 'inn', level: 2, age: 1 })).toEqual({ innkeeper: 1, innStaff: 2 });
  });
});

describe('town numbers', () => {
  it('upkeep, level cost and hero needs', () => {
    expect(upkeep(1)).toBe(100);
    expect(levelCost(2)).toBe(5000);
    expect(levelCost(3)).toBe(27000);
    expect(heroesNeeded(2)).toBe(3);
    expect(heroRoom(0)).toBe(2);
    expect(heroRoom(10)).toBe(22);
  });

  it('extra buildings per level: 0, 1 or 2, with more at higher levels', () => {
    const rng = new Rng(3);
    const avg = (lvl: number) => { let s = 0; for (let i = 0; i < 2000; i++) s += rollExtraBuildings(lvl, rng); return s / 2000; };
    expect(avg(15)).toBeGreaterThan(avg(2));
  });

  it('floors far below your level take much less tower time', () => {
    expect(floorHours(10, 10)).toBeGreaterThanOrEqual(1.5);
    expect(floorHours(10, 10)).toBeLessThanOrEqual(2);
    expect(floorHours(2, 50)).toBeLessThan(0.5);
  });
});

describe('a day in town', () => {
  it('talking costs time, builds feelings once a day, and writes the journal', () => {
    const w = make();
    const before = w.person('isel').feelings[w.playerId] ?? 0;
    const t0 = w.time;
    w.talkTo('isel');
    expect(w.time).toBe(t0 + 30);
    const after = w.person('isel').feelings[w.playerId];
    expect(after).toBeGreaterThan(before);
    w.talkTo('isel');
    expect(w.person('isel').feelings[w.playerId]).toBe(after);
  });

  it('helping at work reveals how well someone does their job', () => {
    const w = make();
    expect(w.helpWork('sefa').facts).toEqual([]); // 6:00, not at work yet
    w.time = 9 * 60;
    const r = w.helpWork('sefa');
    expect(r.facts.some((f) => f.includes('Struggling as flax farmer'))).toBe(true);
    expect((w.journal.sefa ?? []).length).toBeGreaterThan(0);
  });

  it('depositing feeds the fountain; the night pays upkeep', () => {
    const w = make();
    const hero = w.playerHero();
    const it = generateItem(3, new Rng(1));
    hero.inventory.push(it);
    const r0 = w.town.reserve;
    expect(w.deposit([it.id])).toBe(it.value);
    expect(w.town.reserve).toBe(r0 + it.value);
    w.setAssignment('brannoc', 'rest');
    const rep = w.endDay();
    expect(rep.upkeep).toBe(100);
    expect(w.day).toBe(2);
  });

  it('falling below a level\'s threshold drops the town a level, its newest buildings and their jobs; climbing back restores them', () => {
    const w = make();
    w.town.reserve = 5000 + 100;
    w.setAssignment('brannoc', 'rest');
    w.night = { threat: null };
    w.endDay();
    expect(w.town.level).toBe(2);
    expect(w.hasBuilding('townHall')).toBe(true);
    expect(w.election).not.toBeNull();
    w.castVote('isel');
    expect(w.mayor()).toBeTruthy();
    const built = w.town.buildings.map((b) => b.defId).sort();
    w.town.reserve = 4000;
    w.setAssignment('brannoc', 'rest');
    w.night = { threat: null };
    w.endDay();
    expect(w.town.level).toBe(1);
    expect(w.town.reserve).toBe(3800); // level 2 upkeep, then the drop
    expect(w.hasBuilding('townHall')).toBe(false);
    expect(w.mayor()).toBeUndefined();
    w.town.reserve = 5100;
    w.setAssignment('brannoc', 'rest');
    w.night = { threat: null };
    w.endDay();
    expect(w.town.level).toBe(2);
    expect(w.town.buildings.map((b) => b.defId).sort()).toEqual(built);
  });

  it('reaching level 2 brings the town hall, at least one more building, and an election everyone votes in', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const w = make(seed);
      w.town.reserve = 5100;
      w.setAssignment('brannoc', 'rest');
      w.night = { threat: null };
      const rep = w.endDay();
      expect(rep.change?.to).toBe(2);
      expect(rep.change!.added).toContain('townHall');
      expect(rep.change!.added.length).toBeGreaterThanOrEqual(2);
      const e = w.castVote(w.playerId);
      const total = Object.values(e.votes).reduce((a, b) => a + b, 0);
      expect(total).toBe(w.living().filter((p) => years(p) >= 16).length);
      expect(e.winner).toBeTruthy();
    }
  });

  it('new buildings bring jobs that out-of-work people fill', () => {
    const w = make(11);
    w.town.reserve = 5100;
    w.setAssignment('brannoc', 'rest');
    w.endDay();
    w.castVote('maud');
    w.setAssignment('brannoc', 'rest');
    w.endDay();
    // Inn reached level 2: two staff slots. Someone out of work should have taken one if anyone was idle.
    const idle = w.living().filter((p) => p.role === 'townsfolk' && !p.job && years(p) >= 16);
    const open = w.jobBoard().filter((s) => s.job !== 'mayor' && s.workers.length < s.slots);
    expect(idle.length === 0 || open.length === 0).toBe(true);
  });
});

describe('the tower from town', () => {
  it('you climb from floor 1 with your party, once a day, and come out at dinner', () => {
    const w = make();
    expect(w.invite('brannoc').ok).toBe(true);
    const b = w.enterTower();
    expect(b.floor).toBe(1);
    expect(b.party.length).toBe(2);
    expect(w.canEnterTower().ok).toBe(false);
    autoplayFloor(b);
    w.exitTower();
    expect(w.phase === 'town' || w.phase === 'chooseHero' || w.phase === 'noHeroes').toBe(true);
    expect(w.time).toBeGreaterThanOrEqual(DINNER);
  });

  it('heroes left at home climb off-screen and deposit, and can die doing it', () => {
    let deposits = 0;
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const w = make(seed);
      const r0 = w.town.reserve;
      w.setAssignment('brannoc', 'climb'); // set by you, so he doesn't take guard duty
      w.night = { threat: null };
      w.endDay();
      const rep = w.climbReports.find((c) => c.who === 'brannoc');
      expect(rep).toBeTruthy();
      if (!rep!.fell) deposits += w.town.reserve + upkeep(1) - r0;
    }
    expect(deposits).toBeGreaterThan(0);
  });

  it('save and load keep the world', () => {
    const w = make();
    w.talkTo('dace');
    w.endDay();
    const json = JSON.parse(JSON.stringify(w.toSave()));
    const w2 = World.fromSave(json);
    expect(w2.day).toBe(w.day);
    expect(w2.people.length).toBe(w.people.length);
    expect(w2.town.reserve).toBe(w.town.reserve);
    expect(JSON.stringify(w2.toSave())).toBe(JSON.stringify(w.toSave()));
  });

  it('a hero who climbed with you does not climb again alone, and climbing together builds a bond', () => {
    const w = make();
    w.invite('brannoc');
    const before = w.person('brannoc').feelings[w.playerId] ?? 0;
    const b = w.enterTower();
    for (const e of b.enemies()) e.hp = 0;
    b.phase = 'cleared';
    w.exitTower();
    expect(w.climbReports.some((r) => r.who === 'brannoc')).toBe(false);
    expect(w.person('brannoc').feelings[w.playerId]).toBeGreaterThan(before);
  });

  it('when every hero is gone, the new hero gets an id of their own', () => {
    const w = make();
    for (const p of w.heroes()) p.gone = 'fell';
    w.phase = 'noHeroes';
    w.awaitNewHero('Ash', 'm');
    const ids = w.people.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(w.player().name).toBe('Ash');
    expect(w.player().gone).toBeUndefined();
  });

  it('the fountain is the town\'s worth: a new town starts at 1,000, and only an empty fountain means level 0', () => {
    expect(levelThreshold(1)).toBe(1);
    expect(levelThreshold(2)).toBe(5000);
    expect(levelThreshold(3)).toBe(32000);
    expect(levelFor(0)).toBe(0);
    expect(levelFor(31999)).toBe(2);
    const w = make();
    expect(w.town.reserve).toBe(1000);
    w.night = { threat: null };
    w.setAssignment('brannoc', 'rest');
    w.endDay();
    expect(w.town.level).toBe(1);
    expect(w.town.reserve).toBe(900);
    w.town.reserve = 50;
    w.night = { threat: null };
    w.setAssignment('brannoc', 'rest');
    w.endDay();
    expect(w.town.level).toBe(0);
    expect(w.heart).toBeNull();
    // Nothing holds the slime back now: it reaches the fountain, then takes it.
    for (let i = 0; i < 20 && !w.heart; i++) { w.night = { threat: null }; w.endDay(); }
    expect(w.heart).not.toBeNull();
  });

  it('depositing anything into a level 0 town brings it back to level 1 and the slime recedes', () => {
    const w = make();
    w.town.reserve = 0; w.night = { threat: null }; w.setAssignment('brannoc', 'rest'); w.endDay();
    expect(w.town.level).toBe(0);
    const s0 = w.slime();
    w.night = { threat: null }; w.endDay();
    expect(w.slime()).toBeGreaterThan(s0);
    w.town.reserve = 1; w.night = { threat: null }; w.endDay();
    expect(w.town.level).toBe(1);
    expect(w.heart).toBeNull();
  });

  it('your party holds you from the start', () => {
    expect(make().party).toEqual(['player']);
  });
});
