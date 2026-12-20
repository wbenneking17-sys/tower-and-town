// A long run from a new game with the player's hero played like a careful person would:
// fill every gear slot on floor 1 first, reach one floor past your level only with gear to match,
// go home from the stairs when hurt, turn back from a restless floor near your limit, and run for
// the start orb when anyone drops under half HP. Brannoc climbs with you; nobody stands watch.
import { test } from 'vitest';
import { World } from '../src/world/world';
import { smartTurn } from '../src/core/autoplay';
import { canEquip, equip, totalStats } from '../src/core/hero';
import type { Battle } from '../src/core/battle';
import type { Item } from '../src/core/types';
import { SLOTS } from '../src/core/types';

const DAYS = Number(process.env.DAYS ?? 60);
const N = Number(process.env.SIM_N ?? 5);
const VERBOSE = process.env.VERBOSE === '1';

function equipBest(w: World): void {
  const h = w.playerHero();
  const score = (i: Item | undefined) => { if (!i) return 0; const s = i.stats; return (s.dmg ?? 0) * 2 + (s.def ?? 0) + (s.hp ?? 0) * 0.5 + (s.magic ?? 0) * 1.5 + (s.mp ?? 0) * 0.3 + (s.dodge ?? 0) * 0.5; };
  for (const it of [...h.inventory].sort((a, b) => score(b) - score(a))) if (canEquip(h, it) && score(it) > score(h.equipment[it.slot]) * 1.02) equip(h, it.id);
}
const low = (b: Battle) => b.livingHeroes().reduce((m, u) => Math.min(m, u.hp / u.maxHp), 1);

/** Walks every hero toward the start orb and leaves once the commanded hero stands on it. */
function retreatTurn(b: Battle): boolean {
  const turn = b.turn;
  for (const u of b.livingHeroes()) {
    if (b.phase !== 'player' || b.turn !== turn) return false;
    if (!b.selectHero(u.heroIdx!)) continue;
    if (b.onStartOrb()) { b.leave(); return true; }
    const h = b.heroUnit();
    let best: { x: number; y: number } | null = null;
    const d = (p: { x: number; y: number }) => Math.abs(p.x - b.startOrb.x) + Math.abs(p.y - b.startOrb.y);
    for (const k of b.reachable().keys()) { const [x, y] = k.split(',').map(Number); if (!best || d({ x, y }) < d(best)) best = { x, y }; }
    if (best && d(best) < d(h)) b.heroMove(best.x, best.y);
    if (b.onStartOrb()) { b.leave(); return true; }
  }
  if (b.phase === 'player' && b.turn === turn) b.endTurn();
  return false;
}

/** Plays a floor carefully. Returns how it ended. */
function playFloor(b: Battle, nearTop: boolean): 'cleared' | 'lost' | 'fled' | 'bailed' {
  if (nearTop && b.difficulty > 1.1 && b.onStartOrb()) { b.leave(); return 'bailed'; }
  let running = false;
  for (let t = 0; t < 300 && b.phase === 'player'; t++) {
    if (!running && !b.bossDefeated && low(b) < 0.5) running = true;
    if (running) { if (retreatTurn(b)) return 'fled'; }
    else smartTurn(b);
  }
  return b.phase === 'cleared' ? 'cleared' : b.phase === 'lost' ? 'lost' : 'fled';
}

test('careful player long run', () => {
  for (let seed = Number(process.env.SEED0 ?? 1); seed < Number(process.env.SEED0 ?? 1) + N; seed++) {
    const w = World.create(seed * 101, 'Wren', 'f');
    const out: string[] = [];
    const stats = { climbs: 0, fled: 0, bailed: 0, lost: 0, playerDeaths: 0, stairs: 0, best: 0, deposited: 0, fledHouses: 0, nights: 0, nightHits: 0 };
    let fellDay = 0;
    for (let day = 1; day <= DAYS; day++) {
      if (w.phase === 'chooseHero') { const h = w.heroes().find((p) => !p.gone && !p.isPlayer)!; w.continueAs(h.id); out.push(`d${w.day}: continued as ${h.name}`); }
      if (w.phase === 'noHeroes') { w.awaitNewHero('Ash', 'f'); out.push(`d${w.day}: waited for a new hero`); }
      if (w.phase === 'fallen') { fellDay = w.day; break; }
      if (w.phase !== 'town') break;
      const me = w.playerHero();
      equipBest(w);
      const full = SLOTS.every((s) => me.equipment[s]);
      const lvl = Math.max(1, me.highestCleared);
      const gear = Math.floor(SLOTS.reduce((n, s) => n + (me.equipment[s]?.floor ?? 0), 0) / SLOTS.length);
      const target = !full ? 1 : gear >= lvl ? lvl + 1 : Math.max(1, Math.min(lvl, gear + 1));
      if (w.heart && !w.heart.down && w.canAttackHeart().ok) {
        const b = w.attackHeart(); const r = playFloor(b, false); w.exitTower(); out.push(`d${w.day}: fought the heart over the fountain: ${r}`);
      } else if (w.canEnterTower().ok) {
        stats.climbs++;
        if (process.env.SOLO === '1') for (const id of [...w.party]) if (id !== w.playerId) w.uninvite(id);
        let b = w.enterTower();
        for (;;) {
          const r = playFloor(b, b.floor >= target - 0);
          if (r !== 'cleared') { if (r === 'fled') stats.fled++; if (r === 'bailed') stats.bailed++; if (r === 'lost') stats.lost++; break; }
          stats.best = Math.max(stats.best, b.floor);
          if (b.floor >= target || low(b) < 0.65) { stats.stairs++; break; }
          equipBest(w);
          b = w.climbOn();
        }
        w.exitTower();
        if (w.phase === 'chooseHero' || w.phase === 'noHeroes') { stats.playerDeaths++; out.push(`d${w.day}: your hero died`); }
      }
      if (w.phase === 'town') {
        equipBest(w);
        const inv = w.playerHero().inventory.map((i) => i.id);
        if (inv.length) stats.deposited += w.deposit(inv);
        const before = w.living().length;
        const r = w.endDay();
        if (VERBOSE) for (const c of w.climbReports ?? []) out.push(`d${r.day}:   npc: ${c.text.slice(0, 140)}`);
        stats.nights++;
        if (r.night?.through) stats.nightHits++;
        if (r.change) out.push(`d${r.day}: level ${r.change.from} -> ${r.change.to}`);
        for (const n of w.notices) if (/fell in the tower|hero now|heart takes root|left .* in the night|wave|child|girl|boy|reaches the fields|in the streets/i.test(n)) out.push(`d${r.day}: ${n.slice(0, 120)}`);
        if (w.living().length < before - 2) out.push(`d${r.day}: population ${before} -> ${w.living().length}`);
        w.notices.length = 0;
        if (VERBOSE && day % 5 === 0) out.push(`  day ${w.day}: L${w.town.level} fountain ${w.town.reserve} heroes ${w.heroes().length} pop ${w.living().length} me ${w.player().name.split(' ')[0]} lvl ${w.playerHero().highestCleared} slime ${w.slimeFromTown().toFixed(2)}h`);
      }
    }
    process.stdout.write(`seed ${seed}: ${fellDay ? `TOWN FELL day ${fellDay}` : `day ${w.day} L${w.town.level} fountain ${w.town.reserve}`}; heroes ${w.heroes().length}; pop ${w.living().length}; me lvl ${w.playerHero()?.highestCleared}; ${JSON.stringify(stats)}\n`);
    if (VERBOSE) process.stdout.write(out.join('\n') + '\n');
  }
});
