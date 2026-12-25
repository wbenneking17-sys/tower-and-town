import { describe, expect, it } from 'vitest';
import { World, SLIME_START } from '../src/world/world';
import { generateRegion, slimeField } from '../src/world/region';
import { generateItem } from '../src/core/items';
import { Rng } from '../src/core/rng';

const make = (seed = 7) => World.create(seed, 'Tamsin', 'f');
const killAll = (w: World) => { const b = w.battle!; for (const u of b.units) if (u.kind === 'enemy') u.hp = 0; b.phase = 'cleared'; };

describe('the world map', () => {
  it('the same seed always draws the same region, with the town on the river and a road through it', () => {
    const a = generateRegion(42), b = generateRegion(42);
    expect(a.land).toEqual(b.land);
    expect(a.road[a.home.y * a.w + a.home.x]).toBe(true);
    expect(a.land.some((l, i) => l === 'river' && i % a.w === a.home.x - 1)).toBe(true);
  });

  it('the corrupted tower stands about 4 hours of slime from town, off the road', () => {
    for (let s = 1; s <= 10; s++) {
      const w = make(s * 13);
      const r = w.region();
      const c = w.corrupt;
      expect(c.pos).toBeDefined();
      expect(c.hours).toBeGreaterThan(3);
      expect(c.hours).toBeLessThan(5);
      expect(r.road[c.pos!.y * r.w + c.pos!.x]).toBe(false);
      expect(slimeField(r, c.pos!)[r.home.y * r.w + r.home.x]).toBeCloseTo(c.hours, 0);
    }
  });

  it('the slime covers the land near the tower and stays off the town while its fountain holds', () => {
    const w = make();
    for (let i = 0; i < 40; i++) { w.town.reserve = Math.max(w.town.reserve, 2000); w.night = { threat: null }; w.endDay(); }
    const r = w.region();
    const m = w.slimeMap();
    expect(m[w.corrupt.pos!.y * r.w + w.corrupt.pos!.x]).toBeGreaterThan(0);
    expect(m[r.home.y * r.w + r.home.x]).toBe(0);
    expect(w.corrupt.reach!).toBeGreaterThan(SLIME_START);
  });

  it('a new town stands where its corrupted tower stood, and travel there shows its hours', () => {
    const w = make();
    w.time = 9 * 60;
    w.startRaid(); killAll(w); w.raidOn(); killAll(w); w.exitTower();
    const it = generateItem(3, new Rng(1)); it.value = 50; w.playerHero().inventory.push(it);
    w.depositCorrupt([it.id]);
    const t = w.outposts[0];
    expect(t.pos).toEqual(w.corrupt.pos);
    w.night = { threat: null }; w.endDay();
    const h = w.legHours(null, t.id);
    expect(h).toBeGreaterThan(2);
    expect(w.legDays(null, t.id)).toBe(h > 12 ? 2 : 1);
    w.travelTo(t.id);
    expect(w.playerTown()).toBe(t);
  });

  it('an old save without a map gets one, keeping how far the slime had to come', () => {
    const w = make();
    const raw = JSON.parse(JSON.stringify(w.toSave()));
    delete raw.corrupt.pos; delete raw.corrupt.reach; raw.corrupt.hours = 4;
    const w2 = World.fromSave(raw);
    expect(w2.corrupt.pos).toBeDefined();
    expect(w2.corrupt.hours).toBe(4);
  });
});
