import { dist } from './battle';
import type { Battle, Point, Unit } from './battle';

const key = (p: Point) => `${p.x},${p.y}`;

/** A careful player's orders for the commanded hero: heals when hurt, focuses the weakest foe, kites with range, dodges the bell. */
export function smartHeroAct(b: Battle): void {
  const h = b.heroUnit();
  const cls = b.hero.classId;
  const danger = new Set(b.telegraph.map(key));
  const awake = b.enemies().filter((e) => e.awake && !e.burrowed);
  const ab = (id: string) => b.abilities().find((a) => a.id === id)!;
  const usable = (id: string) => b.abilityStatus(ab(id)).usable;

  const tryHeal = () => {
    if (cls === 'bulwark' && h.hp < h.maxHp * 0.4 && usable('secondWind')) return b.useAbility('secondWind');
    if (cls === 'lumen' && h.hp < h.maxHp * 0.55 && usable('mend')) return b.useAbility('mend');
    return false;
  };
  const attackFrom = (pos: Point): Unit | undefined => {
    const range = cls === 'lumen' && usable('lightLance') ? Math.max(4, h.range) : h.range;
    // Lanternmoths first (they heal the rest), then the weakest. Burrowed ones can't be hit.
    return b.enemies().filter((e) => !e.burrowed && dist(pos, e) <= range)
      .sort((a, c) => Number(c.enemyType === 'lanternmoth') - Number(a.enemyType === 'lanternmoth') || a.hp - c.hp)[0];
  };
  const doAttack = (): boolean => {
    if (b.heroActed || b.phase !== 'player') return false;
    if (tryHeal()) return true;
    if (cls === 'lumen' && usable('flare')) {
      for (const e of b.enemies()) {
        if (!e.burrowed && dist(h, e) <= 5 && b.enemies().filter((o) => !o.burrowed && dist(o, e) <= 1).length >= 2) return b.useAbility('flare', e);
      }
    }
    const t = attackFrom(h);
    if (!t) return false;
    if (cls === 'bulwark') {
      const adj = b.enemies().filter((e) => dist(h, e) === 1);
      if (adj.length >= 2 && usable('cleave')) return b.useAbility('cleave');
      if (dist(h, t) === 1 && usable('shieldBash')) return b.useAbility('shieldBash', t);
      if (t.isBoss && b.telegraph.length === 0 && h.hp < h.maxHp * 0.6 && usable('brace')) return b.useAbility('brace');
    }
    if (cls === 'lumen') {
      if (t.isBoss && usable('dazzle') && dist(h, t) <= 3) return b.useAbility('dazzle', t);
      if (usable('lightLance') && dist(h, t) <= 4) return b.useAbility('lightLance', t);
    }
    if (dist(h, t) <= h.range) return b.heroAttack(t.id);
    return false;
  };
  const trapped = new Set(b.traps.filter((t) => t.revealed).map(key));
  const tiles = (): Point[] => [...b.reachable().keys()].filter((k) => !trapped.has(k)).map((k) => { const [x, y] = k.split(',').map(Number); return { x, y }; });
  const threat = (p: Point) => Math.min(99, ...awake.filter((e) => e.range === 1).map((e) => dist(p, e) - e.moveTiles));
  const safeScore = (p: Point) => (danger.has(key(p)) ? -100 : 0) + (cls === 'lumen' ? Math.min(threat(p), 3) : 0);

  // 1) act now if a target is already in reach, then reposition.
  if (doAttack()) {
    if (b.phase === 'player' && !b.heroMoved) {
      const opts = [{ x: h.x, y: h.y }, ...tiles()];
      const best = opts.sort((a, c) => safeScore(c) - safeScore(a))[0];
      if (best.x !== h.x || best.y !== h.y) b.heroMove(best.x, best.y);
    }
    return;
  }
  // 2) move somewhere you can attack from.
  const opts = tiles().filter((p) => !danger.has(key(p)));
  const attackSpots = opts.filter((p) => attackFrom(p));
  if (attackSpots.length && (cls === 'lumen' || awake.length === 0 || awake.every((e) => e.range > 1) || true)) {
    const best = attackSpots.sort((a, c) => safeScore(c) - safeScore(a) || dist(a, h) - dist(c, h))[0];
    // A bulwark waits for melee foes to come to it rather than walking into a pack.
    const waitForThem = cls === 'bulwark' && awake.length >= 2 && awake.every((e) => e.range === 1) && !danger.has(key(h));
    if (!waitForThem) b.heroMove(best.x, best.y);
    if (b.phase === 'player') doAttack();
  } else if (awake.length === 0) {
    const target = b.enemies().filter((e) => !e.burrowed).sort((a, c) => dist(h, a) - dist(h, c))[0];
    if (target) {
      const best = opts.sort((a, c) => dist(a, target) - dist(c, target))[0];
      if (best && dist(best, target) < dist(h, target)) b.heroMove(best.x, best.y);
    }
    if (b.phase === 'player') doAttack();
  } else if (cls === 'bulwark' || awake.every((e) => e.range > 1)) {
    // Nothing in reach: close in on the nearest awake foe (a shooter won't come to you).
    const target = awake.sort((a, c) => dist(h, a) - dist(h, c))[0];
    const best = opts.sort((a, c) => dist(a, target) - dist(c, target) || safeScore(c) - safeScore(a))[0];
    if (best && dist(best, target) < dist(h, target)) b.heroMove(best.x, best.y);
    if (b.phase === 'player') doAttack() || tryHeal();
  } else {
    if (danger.has(key(h)) || cls === 'lumen') {
      const best = [{ x: h.x, y: h.y }, ...opts].sort((a, c) => safeScore(c) - safeScore(a))[0];
      if (best.x !== h.x || best.y !== h.y) b.heroMove(best.x, best.y);
    }
    if (b.phase === 'player') tryHeal();
  }
}



/** Walks the commanded hero toward a point (used after the boss falls: chest, then orb). */
function walkToward(b: Battle, p: Point): void {
  const h = b.heroUnit();
  if (h.moved) return;
  let best: Point | null = null;
  for (const k of b.reachable().keys()) {
    const [x, y] = k.split(',').map(Number);
    if (!best || dist({ x, y }, p) < dist(best, p)) best = { x, y };
  }
  if (best && dist(best, p) < dist(h, p)) b.heroMove(best.x, best.y);
}

/** Plays one full party turn for every living hero, then ends the turn. After the boss: chest, then the boss orb. */
export function smartTurn(b: Battle): void {
  if (b.phase !== 'player') return;
  const turn = b.turn;
  for (const u of b.livingHeroes()) {
    if (b.phase !== 'player' || b.turn !== turn) return;
    if (!b.selectHero(u.heroIdx!)) continue;
    if (b.shrineReady()) b.takeBlessing(0);
    if (b.bossDefeated) {
      if (b.chest && !b.chest.opened) walkToward(b, b.chest);
      else if (b.bossOrb) walkToward(b, b.bossOrb);
      continue;
    }
    smartHeroAct(b);
  }
  if (b.phase === 'player' && b.turn === turn) b.endTurn();
}

/** Plays a floor to the end (cleared, lost, or out of turns). */
export function autoplayFloor(b: Battle, maxTurns = 300): void {
  for (let t = 0; t < maxTurns && b.phase === 'player'; t++) smartTurn(b);
}
