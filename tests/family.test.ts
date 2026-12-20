import { describe, expect, it } from 'vitest';
import { Rng } from '../src/core/rng';
import {
  CHILD_START_YEARS, CHILD_WAIT_DAYS, CHILD_YEAR_DAYS, MAX_CHILDREN, ageStep, eligibleCouples, familyLine, familyNight, homeRoom, makeChild,
} from '../src/world/family';
import { isAdult, years } from '../src/world/people';
import { World } from '../src/world/world';

const make = (seed = 7) => World.create(seed, 'Tamsin', 'f');

/** A quiet night: no threats, and a fountain that keeps the town at level 1. */
function quietNight(w: World): void {
  w.town.reserve = 3000;
  w.night = { threat: null };
  w.endDay();
}

describe('children', () => {
  it('a child arrives at ten with both parents, a blended personality and leanings toward their talents', () => {
    const w = make();
    const cobb = w.person('cobb');
    const nell = w.person('nell');
    const kid = makeChild(new Rng(3), cobb, nell, 5, new Set(w.people.map((p) => p.id)));
    expect(years(kid)).toBe(CHILD_START_YEARS);
    expect(kid.parents).toEqual(['cobb', 'nell']);
    expect(kid.job).toBeNull();
    expect(isAdult(kid)).toBe(false);
    expect(kid.name.endsWith('Ferrant')).toBe(true);
    const mid = (cobb.personality.warmth + nell.personality.warmth) / 2;
    expect(Math.abs(kid.personality.warmth - mid)).toBeLessThanOrEqual(0.21);
  });

  it('children gain a year every 10 days and come of age in 60', () => {
    const w = make();
    const kid = makeChild(new Rng(1), w.person('cobb'), w.person('nell'), 1, new Set());
    let days = 0;
    while (!isAdult(kid)) { kid.age += ageStep(kid); days++; }
    expect(days).toBe((16 - CHILD_START_YEARS) * CHILD_YEAR_DAYS);
    expect(ageStep(kid)).toBe(1);
  });

  it('only married man-and-woman couples under 50, past the wait and under four children, qualify', () => {
    const w = make();
    const pairs = () => eligibleCouples(w.people, w.day).map(([a, b]) => [a.id, b.id].sort().join('+'));
    expect(pairs()).toEqual(['cobb+nell']);
    w.person('cobb').lastChildDay = w.day - 5;
    expect(pairs()).toEqual([]);
    w.person('cobb').lastChildDay = w.day - CHILD_WAIT_DAYS;
    expect(pairs()).toEqual(['cobb+nell']);
    for (let i = 0; i < MAX_CHILDREN; i++) w.people.push(makeChild(new Rng(i), w.person('cobb'), w.person('nell'), 1, new Set(w.people.map((p) => p.id))));
    expect(pairs()).toEqual([]);
    w.people = w.people.filter((p) => !p.parents);
    w.person('nell').mood = 10;
    expect(pairs()).toEqual([]);
    w.person('nell').mood = 60;
    w.person('nell').age = 50 * 365;
    expect(pairs()).toEqual([]);
  });

  it('the player and their spouse can be sent a child too', () => {
    const w = make();
    const me = w.player();
    const sefa = w.person('sefa');
    me.gender = 'm';
    me.bonds[sefa.id] = 'spouse';
    sefa.bonds[me.id] = 'spouse';
    expect(eligibleCouples(w.people, w.day).some(([a, b]) => [a.id, b.id].includes(me.id))).toBe(true);
  });

  it('a town with room soon gets a child, the parents are pleased, and it then waits 30 days', () => {
    const w = make(11);
    expect(w.living().length).toBeLessThan(homeRoom(1));
    let kid;
    for (let d = 0; d < 120 && !kid; d++) {
      quietNight(w);
      kid = w.living().find((p) => p.parents && p.id !== 'pip');
    }
    expect(kid).toBeTruthy();
    expect(kid!.parents!.sort()).toEqual(['cobb', 'nell']);
    expect(w.person('cobb').feelings[kid!.id]).toBeGreaterThanOrEqual(80);
    expect(w.notices.some((n) => n.includes('tower flares') && n.includes(kid!.name.split(' ')[0]))).toBe(true);
    expect(w.person('cobb').lastChildDay).toBe(w.day - 1);
    expect(familyLine(w.people, w.person('cobb'))).toContain(kid!.name.split(' ')[0]);
  });

  it('a child turning 16 is counted among the grown folk', () => {
    const w = make();
    const kid = makeChild(new Rng(2), w.person('cobb'), w.person('nell'), 1, new Set(w.people.map((p) => p.id)));
    w.people.push(kid);
    // Make sure there is work to take, and keep other couples from being sent children.
    w.person('cobb').lastChildDay = 10000;
    kid.age = 16 * 365 - 20;
    quietNight(w);
    expect(kid.job).toBeNull();
    expect(isAdult(kid)).toBe(true);
    expect(w.notices.some((n) => n.includes(`${kid.name} turns 16`))).toBe(true);
  });

  it('a child whose parents are both gone is taken in by a married couple', () => {
    const w = make();
    const me = w.player();
    const sefa = w.person('sefa');
    me.gender = 'm';
    me.bonds[sefa.id] = 'spouse';
    sefa.bonds[me.id] = 'spouse';
    const kid = makeChild(new Rng(4), w.person('cobb'), w.person('nell'), 1, new Set(w.people.map((p) => p.id)));
    w.people.push(kid);
    w.person('cobb').gone = 'killed';
    w.person('nell').gone = 'killed';
    const r = familyNight({ day: w.day, time: w.time, rng: new Rng(1), people: w.people, townLevel: 1, townName: w.town.name, playerId: w.playerId });
    expect(kid.guardians?.sort()).toEqual([me.id, sefa.id].sort());
    expect(r.notices.some((n) => n.includes('take') && n.includes(kid.name))).toBe(true);
    expect(familyLine(w.people, kid)).toContain('the late Cobb Ferrant');
  });

  it('night attacks never hurt children', () => {
    const w = make();
    const kid = makeChild(new Rng(5), w.person('cobb'), w.person('nell'), 1, new Set(w.people.map((p) => p.id)));
    w.people.push(kid);
    for (let i = 0; i < 30; i++) {
      w.town.reserve = 3000;
      w.night = { threat: w.makeWave() };
      w.person('cobb').lastChildDay = 10000;
      kid.age = 10 * 365;
      w.endDay();
      if (w.phase !== 'town') break;
    }
    expect(kid.gone).toBeUndefined();
    expect(kid.injuredDays ?? 0).toBe(0);
  });
});
