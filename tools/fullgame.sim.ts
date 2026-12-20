// A long run from a new game with the player's hero played like a careful person would:
// fill every gear slot on floor 1 first, reach one floor past your level only with gear to match,
// go home from the stairs when hurt, turn back from a restless floor near your limit, and run for
// the start orb when anyone drops under half HP. Brannoc climbs with you; nobody stands watch.
import { test } from 'vitest';
import { World, towerFloor } from '../src/world/world';
import { smartTurn } from '../src/core/autoplay';
import { canEquip, equip, totalStats } from '../src/core/hero';
import type { Battle } from '../src/core/battle';
import type { Item } from '../src/core/types';
import { SLOTS } from '../src/core/types';

const DAYS = Number(process.env.DAYS ?? 150);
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


// The whole game: the careful player also raids the corrupted tower once they outclass it, carries a cheap item to
// cleanse it, lets the restless move to the new town, and lives there a week in every three.
test('full game long run', () => {
  for (let seed = Number(process.env.SEED0 ?? 1); seed < Number(process.env.SEED0 ?? 1) + N; seed++) {
    const w = World.create(seed * 101, 'Wren', 'f');
    const out: string[] = [];
    const st = { climbs: 0, fled: 0, bailed: 0, lost: 0, deaths: 0, best: 0, raids: 0, raidWins: 0, cleansed: 0, moved: 0, declined: 0, daysAway: 0, uniques: 0, sets: 0, cursed: 0, puzzles: 0, artifacts: 0, spires: 0 };
    let fellDay = 0, awayUntil = 0, cleanseDay = 0, raidRest = 0;
    const seen = new Set<string>();
    for (let day = 1; day <= DAYS; day++) {
      if (w.phase === 'chooseHero') { const h = w.allLiving().filter((p) => p.role === 'hero' && !p.isPlayer && p.hero).sort((a, b) => b.hero!.highestCleared - a.hero!.highestCleared)[0]; w.continueAs(h.id); out.push(`d${w.day}: continued as ${h.name}`); }
      if (w.phase === 'noHeroes') { w.awaitNewHero('Ash', 'f'); out.push(`d${w.day}: waited for a new hero`); }
      if (w.phase === 'fallen') { fellDay = w.day; break; }
      if (w.phase !== 'town') break;
      const me = w.playerHero();
      equipBest(w);
      const full = SLOTS.every((s) => me.equipment[s]);
      const lvl = Math.max(1, me.highestCleared);
      const gear = Math.floor(SLOTS.reduce((n, s) => n + (me.equipment[s]?.floor ?? 0), 0) / SLOTS.length);
      const target = !full ? 1 : gear >= lvl ? lvl + 1 : Math.max(1, Math.min(lvl, gear + 1));
      const out0 = w.playerTown();
      // Settlers: let the jobless and heroes beyond the first two go; keep the rest.
      for (const o of [...w.settlerOffers]) {
        const p = w.person(o.personId);
        if (w.living().filter((q) => !q.isPlayer).length > 8 && (!p.job || p.role === 'hero') ) { st.moved += w.household(p).length; w.acceptSettler(p.id); }
        else if (o.until <= w.day) { st.declined++; w.declineSettler(p.id); }
      }
      // Travel: a week in the new town every three weeks once it exists.
      const live = w.outposts.find((t) => !t.fallen);
      if (live && !out0 && day >= awayUntil + 14 && w.canTravel().ok) { w.travelTo(live.id); awayUntil = day + 7; out.push(`d${w.day}: travelled to ${live.name}`); }
      else if (out0 && (day >= awayUntil || out0.fallen) && w.canTravel().ok) { w.travelTo(null); out.push(`d${w.day}: travelled home`); }
      else {
        const heart = w.heartHere();
        const c = w.corrupt;
        const raidReady = !c.cleansed && full && day >= raidRest && lvl >= towerFloor(c.age) + 4 && w.playerHero().inventory.length > 0 && w.canRaid().ok;
        if (heart && !heart.down && w.canAttackHeart().ok) {
          const b = w.attackHeart(); const r = playFloor(b, false); w.exitTower(); out.push(`d${w.day}: fought the heart over ${w.hereName()}'s fountain: ${r}`);
        } else if (raidReady) {
          st.raids++;
          // Bring along every free hero of this town who is at least level 5 (not the one on guard).
          for (const p of w.hereFolk()) if (p.role === 'hero' && !p.isPlayer && p.hero && p.hero.highestCleared >= 5 && p.assignment === 'climb' && w.party.length < 4) w.invite(p.id);
          let b = w.startRaid();
          let r = playFloor(b, false);
          if (r === 'cleared' && low(b) > 0.5) { b = w.raidOn(); r = playFloor(b, false); if (r === 'cleared') st.raidWins++; }
          w.exitTower();
          if (r !== 'cleared') raidRest = day + 10;
          out.push(`d${w.day}: raided ${c.name} with ${w.climbedWith.length} (age ${Math.round(c.age)}, fights like floor ${towerFloor(c.age)}): ${r}`);
          if (w.canCleanse()) {
            const bag = [...w.playerHero().inventory].sort((a, b2) => a.value - b2.value);
            if (bag.length) { const v = w.depositCorrupt([bag[0].id]); st.cleansed++; cleanseDay = w.day; out.push(`d${w.day}: cleansed ${c.name} with a ${v}-Value item`); }
            else out.push(`d${w.day}: heart down but nothing in the bag to cleanse with`);
          }
          if (w.phase === 'chooseHero' || w.phase === 'noHeroes') { st.deaths++; out.push(`d${w.day}: your hero died raiding`); }
        } else if (w.canEnterTower().ok) {
          st.climbs++;
          let b = w.enterTower();
          for (;;) {
            if (b.puzzle) st.puzzles++;
            const r = playFloor(b, b.floor >= target);
            if (r !== 'cleared') { if (r === 'fled') st.fled++; if (r === 'bailed') st.bailed++; if (r === 'lost') st.lost++; break; }
            st.best = Math.max(st.best, b.floor);
            if (b.floor >= target || low(b) < 0.65) break;
            equipBest(w);
            b = w.climbOn();
          }
          w.exitTower();
          if (w.phase === 'chooseHero' || w.phase === 'noHeroes') { st.deaths++; out.push(`d${w.day}: your hero died in the tower`); }
        }
      }
      if (w.phase !== 'town') continue;
      equipBest(w);
      for (const p of w.allLiving()) if (p.hero) for (const it of [...p.hero.inventory, ...Object.values(p.hero.equipment)]) {
        if (!it || seen.has(it.id)) continue;
        seen.add(it.id);
        if (it.rarity === 'unique') { st.uniques++; out.push(`d${w.day}: ${p.name.split(' ')[0]} found the Unique ${it.name}`); }
        if (it.rarity === 'set') st.sets++;
        if (it.rarity === 'cursed') { st.cursed++; out.push(`d${w.day}: ${p.name.split(' ')[0]} found cursed ${it.name}`); }
        if (it.rarity === 'artifact') st.artifacts++;
      }
      // Keep the cheapest item if a raid may come soon; deposit the rest where you are.
      const inv = [...w.playerHero().inventory].sort((a, b2) => a.value - b2.value);
      const keep = !w.corrupt.cleansed && inv.length > 1 ? 1 : 0;
      if (inv.length > keep) w.deposit(inv.slice(keep).map((i) => i.id));
      if (w.playerTown()) st.daysAway++;
      const spireBefore = w.corrupt.name;
      const r = w.endDay();
      if (w.corrupt.name !== spireBefore) { st.spires++; out.push(`d${r.day}: a new corrupted tower: ${w.corrupt.name}`); }
      if (r.change) out.push(`d${r.day}: ${w.town.name} level ${r.change.from} -> ${r.change.to}`);
      for (const n of w.notices) if (/fell in the tower|heart takes root|fallen|grows to level|drops to level|fountain is empty|flared|stranger|pack.* up|in the night/i.test(n)) out.push(`d${r.day}: ${n.slice(0, 140)}`);
      w.notices.length = 0;
      if (day % 10 === 0) {
        const t = w.outposts[0];
        out.push(`  day ${w.day}: home L${w.town.level} ${w.town.reserve}V heroes ${w.heroes().length} pop ${w.living().length} | me lvl ${w.playerHero().highestCleared} | spire ${w.corrupt.cleansed ? 'cleansed' : `${w.corrupt.name} age ${Math.round(w.corrupt.age)} slime ${w.slimeFromTown().toFixed(1)}h out`}${t ? ` | ${t.name} L${t.level} ${t.reserve}V pop ${w.residents(t.id).filter((p) => !p.isPlayer).length} heroes ${w.residents(t.id).filter((p) => p.role === 'hero' && !p.isPlayer).length}${t.fallen ? ' FALLEN' : ''}` : ''}`);
      }
    }
    const mh = w.playerHero();
    out.push(`end: ${w.player().name} ${mh.classId} lvl ${mh.highestCleared}; empty slots: ${SLOTS.filter((s2) => !mh.equipment[s2]).join(',') || 'none'}; gear floors ${SLOTS.map((s2) => mh.equipment[s2]?.floor ?? '-').join('/')}`);
    process.stdout.write(`\n=== seed ${seed}: ${fellDay ? `HOME FELL day ${fellDay}` : `day ${w.day} home L${w.town.level} ${w.town.reserve}V`}; me lvl ${w.playerHero()?.highestCleared}; cleansed day ${cleanseDay || '-'}; ${JSON.stringify(st)}\n`);
    process.stdout.write(out.join('\n') + '\n');
  }
});
