import { describe, expect, it } from 'vitest';
import { Battle, PLATE_TURNS, PUZZLE_JOLT } from '../src/core/battle';
import type { PuzzleKind, Unit } from '../src/core/battle';
import { smartTurn } from '../src/core/autoplay';
import { addToInventory, equip, newHero } from '../src/core/hero';
import { Rng } from '../src/core/rng';
import { UNIQUES, makeUnique, uniqueDef } from '../src/core/uniques';

const hero = () => { const h = newHero('A', 'bulwark'); h.highestCleared = 60; return h; };

/** The first floor-7 battle (from seed `from`) carrying a puzzle of this kind. */
function withPuzzle(kind: PuzzleKind, found: string[] = [], from = 1): Battle {
  for (let s = from; s < from + 5000; s++) {
    const b = new Battle(hero(), 7, s, { uniquesFound: found });
    if (b.puzzle?.kind === kind) return b;
  }
  throw new Error(`no ${kind} puzzle found`);
}

/** Puts the hero on a tile and runs the puzzle step as if they had walked there. */
function stepOn(b: Battle, h: Unit, p: { x: number; y: number }): void {
  h.x = p.x; h.y = p.y;
  (b as unknown as { puzzleStep(u: Unit): void }).puzzleStep(h);
}

describe('puzzle floors', () => {
  it('ride on about half of the special floors, one kind per event', () => {
    let events = 0, puzzles = 0;
    const kinds = new Set<string>();
    for (let s = 1; s <= 1500; s++) {
      const b = new Battle(hero(), 5 + (s % 10), s * 7);
      if (b.event) events++;
      if (b.puzzle) {
        puzzles++;
        kinds.add(`${b.event}:${b.puzzle.kind}`);
        expect(b.event).not.toBeNull();
      }
    }
    expect(puzzles / events).toBeGreaterThan(0.38);
    expect(puzzles / events).toBeLessThan(0.62);
    expect([...kinds].sort()).toEqual(['dark:masks', 'shrine:braziers', 'swarm:gongs', 'vault:plates']);
    for (let s = 1; s <= 100; s++) expect(new Battle(hero(), 1 + (s % 4), s).puzzle).toBeNull();
  });

  it('braziers: the shrine shows the order; a wrong one burns and resets; the right order opens the case', () => {
    const b = withPuzzle('braziers');
    const pz = b.puzzle!;
    const h = b.heroUnit();
    const s = b.shrine!;
    stepOn(b, h, { x: s.x + (s.x > 0 ? -1 : 1), y: s.y });
    expect(pz.known).toBe(true);
    expect(b.log.some((e) => e.text.includes('reads the carving'))).toBe(true);
    // Light the first right one, then a wrong one.
    stepOn(b, h, pz.pieces[pz.order[0]]);
    expect(pz.progress).toBe(1);
    const hp = h.hp;
    stepOn(b, h, pz.pieces[pz.order[2]]);
    expect(pz.progress).toBe(0);
    expect(h.hp).toBe(hp - Math.max(1, Math.round(h.maxHp * PUZZLE_JOLT)));
    for (const i of pz.order) stepOn(b, h, pz.pieces[i]);
    expect(pz.solved).toBe(true);
    const got = b.hero.inventory.find((i) => i.rarity === 'unique')!;
    expect(got.uniqueId).toBe(pz.reward.uniqueId);
    expect(b.uniquesFound).toEqual([got.uniqueId]);
    expect(b.trip.itemIds.has(got.id)).toBe(true);
  });

  it('a wrong step never knocks a hero below 1 HP', () => {
    const b = withPuzzle('gongs');
    const h = b.heroUnit();
    h.hp = 1;
    stepOn(b, h, b.puzzle!.pieces[b.puzzle!.order[1]]);
    expect(h.hp).toBe(1);
  });

  it('gongs go from the deepest to the highest', () => {
    const b = withPuzzle('gongs');
    const pz = b.puzzle!;
    expect(pz.order).toEqual(pz.pieces.map((_, i) => i));
    expect(pz.pieces[0].label).toBe('great');
    for (const q of pz.pieces) stepOn(b, b.heroUnit(), q);
    expect(pz.solved).toBe(true);
  });

  it('plates: all down at once opens it; one left alone rises again', () => {
    const b = withPuzzle('plates');
    const pz = b.puzzle!;
    const h = b.heroUnit();
    const tick = () => (b as unknown as { tickPlates(): void }).tickPlates();
    stepOn(b, h, pz.pieces[0]);
    h.x = 0; h.y = 0;
    for (let t = 0; t < PLATE_TURNS; t++) tick();
    expect(pz.pieces[0].pressed).toBe(0);
    expect(pz.solved).toBe(false);
    stepOn(b, h, pz.pieces[0]);
    h.x = 0; h.y = 0;
    tick();
    for (const q of pz.pieces.slice(1)) stepOn(b, h, q);
    expect(pz.solved).toBe(true);
  });

  it('masks: pick up every piece and bring them to the case', () => {
    const b = withPuzzle('masks');
    const pz = b.puzzle!;
    const h = b.heroUnit();
    for (const q of pz.pieces) stepOn(b, h, q);
    expect(pz.carried).toBe(3);
    expect(pz.solved).toBe(false);
    stepOn(b, h, { x: pz.case.x, y: pz.case.y + (pz.case.y > 0 ? -1 : 1) });
    expect(pz.solved).toBe(true);
  });

  it('each Unique is found once per game; with all found, the case holds an Epic', () => {
    const allButOne = UNIQUES.slice(1).map((u) => u.id);
    expect(withPuzzle('gongs', allButOne).puzzle!.reward.uniqueId).toBe(UNIQUES[0].id);
    const r = withPuzzle('gongs', UNIQUES.map((u) => u.id)).puzzle!.reward;
    expect(r.uniqueId).toBeUndefined();
    expect(r.rarity).toBe('epic');
  });

  it('a Unique that fades on the way out goes back to the tower', () => {
    const found: string[] = [];
    const b = withPuzzle('gongs', found);
    for (const q of b.puzzle!.pieces) stepOn(b, b.heroUnit(), q);
    expect(found).toHaveLength(1);
    const h = b.heroUnit();
    h.x = b.startOrb.x; h.y = b.startOrb.y;
    expect(b.leave()).toBe(true);
    expect(found).toHaveLength(0);
    expect(b.hero.inventory.some((i) => i.uniqueId)).toBe(false);
  });

  it('saves and loads mid-puzzle', () => {
    const b = withPuzzle('braziers');
    stepOn(b, b.heroUnit(), b.puzzle!.pieces[b.puzzle!.order[0]]);
    const c = Battle.fromSave(JSON.parse(JSON.stringify(b.toSave())), b.party, b.trip);
    expect(c.puzzle).toEqual(b.puzzle);
  });

  it('autoplay ignores puzzles, and puzzle floors still clear', () => {
    let cleared = 0;
    for (let s = 1; s <= 10; s++) {
      const b = withPuzzle('plates', [], s * 50);
      let t = 0; while (b.phase === 'player' && t < 300) { t++; smartTurn(b); }
      if (b.phase === 'cleared') cleared++;
    }
    expect(cleared).toBeGreaterThan(0);
  });
});

describe('Unique items', () => {
  it('are Rare-strength with five times the Value, and their own name and effects', () => {
    for (const def of UNIQUES) {
      const it = makeUnique(def, 20, new Rng(3));
      expect(it.name).toBe(def.name);
      expect(it.slot).toBe(def.slot);
      if (def.weaponKind) expect(it.weaponKind).toBe(def.weaponKind);
      expect(it.rarity).toBe('unique');
      expect(it.effects).toEqual(def.effects);
      expect(it.value).toBeGreaterThan(5 * 20 * 1.3 * 5 * 0.85);
      expect(uniqueDef(it.uniqueId)).toBe(def);
    }
  });

  const wear = (id: string) => {
    const h = hero();
    const it = makeUnique(uniqueDef(id)!, 7, new Rng(1));
    addToInventory(h, it);
    expect(equip(h, it.id).ok).toBe(true);
    return h;
  };

  it("the Lamplighter's Coat sees further on dark floors", () => {
    for (let s = 1; s < 3000; s++) {
      const plain = new Battle(hero(), 7, s);
      if (plain.event !== 'dark') continue;
      const lit = new Battle(wear('lamplighterCoat'), 7, s);
      const u = lit.heroUnit();
      const far = { x: u.x + 5, y: u.y };
      expect(plain.canSee(far)).toBe(false);
      expect(lit.canSee(far)).toBe(true);
      return;
    }
    throw new Error('no dark floor');
  });

  it('Stillwater Mail shrugs off the first hit of each floor', () => {
    const b = new Battle(wear('stillwaterMail'), 3, 5);
    const h = b.heroUnit();
    const foe = b.enemies()[0];
    const strike = (b as unknown as { strike(a: Unit, t: Unit, raw: number, o: object): boolean }).strike.bind(b);
    strike(foe, h, 999, { label: 'hits', sureHit: true });
    expect(h.hp).toBe(h.maxHp);
    strike(foe, h, 5, { label: 'hits', sureHit: true });
    expect(h.hp).toBeLessThan(h.maxHp);
  });
});
