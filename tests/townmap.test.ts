import { describe, expect, it } from 'vitest';
import { Battle, HEIGHT, WIDTH } from '../src/core/battle';
import { newHero } from '../src/core/hero';
import { BUILDING_DEFS } from '../src/world/buildings';
import { LARKSPAN } from '../src/world/larkspan';
import { blocks, buildTownMap, nightGround } from '../src/world/townmap';
import type { TownMap } from '../src/world/townmap';
import { World } from '../src/world/world';

const extra = Object.keys(BUILDING_DEFS).filter((k) => !LARKSPAN.start.includes(k));
const town = (n: number, level = 1 + n, people = 14 + n * 2) => buildTownMap({ buildings: [...LARKSPAN.start, ...extra.slice(0, n)], level, people });
const within = (m: TownMap, r: { x: number; y: number; w: number; h: number }) =>
  r.x > m.ring.x0 && r.y > m.ring.y0 && r.x + r.w - 1 < m.ring.x1 && r.y + r.h - 1 < m.ring.y1;

describe('the town map', () => {
  it('puts every building and home inside the walls', () => {
    for (let n = 0; n <= 14; n++) {
      const m = town(n);
      expect(m.plots.size).toBe(LARKSPAN.start.length + n);
      for (const r of [...m.plots.values(), ...m.homes]) expect(within(m, r)).toBe(true);
    }
  });

  it('pushes the walls out as the town needs room, and never moves a building already placed', () => {
    const small = town(0), big = town(14);
    expect(big.ringStep).toBeGreaterThan(small.ringStep);
    for (let n = 1; n <= 14; n++) {
      const before = town(n - 1), after = town(n);
      expect(after.ringStep).toBeGreaterThanOrEqual(before.ringStep);
      for (const [id, r] of before.plots) expect(after.plots.get(id)).toEqual(r);
    }
  });

  it('closes the palisade gaps as the town grows, and builds in stone from level 5', () => {
    const gaps = (m: TownMap) => m.tiles.filter((t) => t === 'gap').length;
    expect(gaps(town(0, 1))).toBe(4);
    expect(gaps(town(0, 3))).toBe(2);
    expect(gaps(town(0, 5))).toBe(0);
    expect(town(0, 5).tiles.includes('stone')).toBe(true);
    expect(town(0, 4).tiles.includes('stone')).toBe(false);
  });
});

describe('night fights at the east gate', () => {
  it('is a battle-sized stretch with the wall and gate, the start open, every foe reachable', () => {
    for (const level of [1, 3, 5, 9]) {
      const g = nightGround(town(level, level), level * 31);
      expect(g.kinds.length).toBe(WIDTH * HEIGHT);
      expect(g.kinds[Math.floor(HEIGHT / 2) * WIDTH + 1]).toBe('gate');
      expect(g.kinds.filter((k, i) => i % WIDTH === 1 && (k === 'wall' || k === 'stone')).length).toBeGreaterThan(0);
      const b = new Battle(newHero('A', 'bulwark'), 1, level * 7, { guard: { enemies: ['husk', 'husk', 'husk', 'husk', 'husk', 'husk'], ground: g }, difficulty: 0.6 });
      expect(b.ground).toBe(g);
      for (const u of b.units) expect(blocks(g.kinds[u.y * WIDTH + u.x] as never)).toBe(false);
    }
  });

  it('is where the world fights its night watches', () => {
    const w = World.create(3, 'T', 'f');
    w.tonightThreat = () => ({ enemies: ['husk', 'husk'], floor: 1, weak: false, beasts: false });
    const b = w.standWatch()!;
    expect(b.ground).not.toBeNull();
    expect(b.ground!.kinds).toContain('gate');
  });

  it('shows the slime creeping up the road as it nears, and everywhere once it is in town', () => {
    const m = town(0);
    const far = nightGround(m, 1, 3), near = nightGround(m, 1, 0.5), inTown = nightGround(m, 1, 0, 0.5);
    expect(far.slime.every((a) => a === 0)).toBe(true);
    expect(near.slime[WIDTH - 1]).toBeGreaterThan(0);
    expect(near.slime[0]).toBe(0);
    expect(inTown.slime.every((a) => a > 0)).toBe(true);
  });
});
