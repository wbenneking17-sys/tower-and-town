import { test } from 'vitest';
import { smartHeroAct, smartTurn } from '../src/core/autoplay';
import type { Battle } from '../src/core/battle';

const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
/** A careful player's turn: when the player's own hero is badly hurt, walk back to the start orb and leave. */
function carefulTurn(b: Battle, retreat: boolean): void {
  if (!retreat) return smartTurn(b);
  const turn = b.turn;
  for (const u of b.livingHeroes()) {
    if (b.phase !== 'player' || b.turn !== turn) return;
    b.selectHero(u.heroIdx!);
    if (u.heroIdx === 0) {
      if (b.onStartOrb()) { b.leave(); return; }
      let best: { x: number; y: number } | null = null;
      for (const k of b.reachable().keys()) { const [x, y] = k.split(',').map(Number); if (!best || dist({ x, y }, b.startOrb) < dist(best, b.startOrb)) best = { x, y }; }
      if (best && dist(best, b.startOrb) < dist(u, b.startOrb)) b.heroMove(best.x, best.y);
      if (b.onStartOrb()) { b.leave(); return; }
    } else smartHeroAct(b);
  }
  if (b.phase === 'player' && b.turn === turn) b.endTurn();
}
import { canEquip, equip, heroLevel, totalStats } from '../src/core/hero';
import type { Item } from '../src/core/types';
import { World, levelThreshold, upkeep } from '../src/world/world';

const out = (s: string) => process.stdout.write(s + '\n');
const score = (i?: Item) => (i ? (i.stats.dmg ?? 0) * 2 + (i.stats.def ?? 0) + (i.stats.hp ?? 0) * 0.5 + (i.stats.magic ?? 0) * 1.5 + (i.stats.mp ?? 0) * 0.3 : 0);

function equipBest(w: World): void {
  const h = w.playerHero();
  for (const it of [...h.inventory].sort((a, b) => score(b) - score(a))) if (canEquip(h, it) && score(it) > score(h.equipment[it.slot]) * 1.02) equip(h, it.id);
}

function runOne(seed: number, maxDays: number, verbose: boolean) {
  const w = World.create(seed, 'Wren', 'f');
  w.openingSeen = true;
  w.invite('brannoc');
  const firstLevelDay: Record<number, number> = {};
  let deaths = 0; let fled = 0; let climbs = 0; let floorsTotal = 0; const notes: string[] = [];
  let hearts = 0, heartWins = 0, fellDay = 0;
  for (let day = 1; day <= maxDays; day++) {
    if (w.phase === 'fallen') { fellDay = w.day; break; }
    if (w.phase === 'chooseHero') { const h = w.heroes().filter((p) => !p.isPlayer)[0]; w.continueAs(h.id); notes.push(`d${w.day}: continued as ${h.name}`); }
    if (w.phase === 'noHeroes') { w.awaitNewHero('Ash', 'm'); notes.push(`d${w.day}: no heroes, waited a week`); }
    if (w.election?.open) { w.castVote(w.playerId); }
    if (w.election && !w.election.open) w.election = null;
    if (w.pendingChoice) w.putChoiceToVote();
    // morning: invite up to 3 heroes who are not much weaker, eat, spar, potions
    for (const p of w.heroes()) if (!p.isPlayer && w.party.length < 4) w.invite(p.id);
    const me = w.player();
    if (w.workerSkill('alchemist', 'alchemist') !== null) while (me.coins > w.potionPrice() + 10 && w.buyPotion('heal').ok) { /* buy */ }
    if (w.canSpar().ok && me.coins > 10) w.spar();
    const meal = w.meals().includes('fordPlatter') && me.coins >= w.mealPrice('fordPlatter') + 5 ? 'fordPlatter' : 'eelSupper';
    if (w.canEat() && me.coins >= w.mealPrice(meal)) w.eat(meal);
    if (w.heart && !w.heart.down && w.canAttackHeart().ok) {
      hearts++;
      const hb = w.attackHeart();
      for (let t = 0; t < 200 && hb.phase === 'player'; t++) smartTurn(hb);
      if (hb.phase === 'player') hb.phase = 'left';
      if (hb.phase === 'cleared') heartWins++;
      w.exitTower();
      if (w.phase !== 'town') continue;
    } else if (!w.canEnterTower().ok) { notes.push(`d${w.day}: can't climb: ${w.canEnterTower().reason}`); }
    else {
      climbs++;
      let b = w.enterTower();
      for (;;) {
        // play the floor; leave by the start orb if the player gets badly hurt early... (bot can't walk back, so just fight)
        for (let t = 0; t < 200 && b.phase === 'player'; t++) {
          // drink a potion when low
          const u = b.heroUnit(0);
          if (u.hp > 0 && u.hp < u.maxHp * 0.35 && b.hero === w.playerHero() && (w.playerHero().potions?.heal ?? 0) > 0 && !u.acted) { b.selectHero(0); b.drinkPotion('heal'); }
          const pu = b.heroUnit(0);
          const retreat = !b.bossDefeated && pu.hp > 0 && pu.hp < pu.maxHp * 0.45;
          carefulTurn(b, retreat);
        }
        if (b.phase !== 'cleared') { if (b.phase === 'left') { fled++; } break; }
        floorsTotal++;
        // equip upgrades for free, then decide whether to go up
        equipBest(w);
        const mine = b.heroUnits().find((x) => b.heroOf(x) === w.playerHero());
        const myLvl = heroLevel(w.playerHero());
        if (!mine || mine.hp < mine.maxHp * 0.5 || b.floor >= myLvl + 1) break;
        b = w.climbOn();
      }
      if (w.battle) {
        if (w.battle.phase === 'player') { w.battle.phase = 'left'; }
        const lostBefore = w.player().gone;
        w.exitTower();
        if (!lostBefore && (w.phase === 'chooseHero' || w.phase === 'noHeroes')) { deaths++; notes.push(`d${w.day}: player hero died`); continue; }
      }
    }
    if (w.phase !== 'town') continue;
    equipBest(w);
    // deposit everything not worn, keep a little to sell if very poor
    const h = w.playerHero();
    const sellable = w.canSell() && w.player().coins < 15 ? h.inventory.slice(0, 2) : [];
    for (const it of sellable) w.sell(it.id);
    w.deposit(h.inventory.map((i) => i.id));
    const lvl = w.town.level;
    const r = w.endDay();
    if (r.change && r.change.to > r.change.from && !firstLevelDay[r.change.to]) firstLevelDay[r.change.to] = day;
    if (r.change && r.change.to < r.change.from) notes.push(`d${day}: town fell to ${r.change.to}`);
    for (const d of r.departures) notes.push(`d${day}: ${d}`);
    for (const n of w.notices) if (/fell|faded|retires|hero now|elected/.test(n)) notes.push(`d${day}: ${n}`);
    w.notices = [];
    if (verbose && (day % 5 === 0 || r.change)) out(`  day ${day}: L${w.town.level} reserve ${w.town.reserve} (next level at ${levelThreshold(w.town.level + 1)}, upkeep ${upkeep(w.town.level)}) heroes ${w.heroes().length} me lvl ${heroLevel(w.playerHero())} coins ${w.player().coins} pop ${w.living().length}`);
    void lvl;
    if (w.town.level >= 5 && firstLevelDay[5]) break;
  }
  return { seed, hearts, heartWins, fellDay, days: w.day - 1, level: w.town.level, firstLevelDay, deaths, fled, climbs, floorsTotal, notes, buildings: w.town.buildings.map((b) => b.defId), heroes: w.heroes().map((p) => `${p.name.split(' ')[0]}:${heroLevel(p.hero!)}`), stats: totalStats(w.playerHero()) };
}

test('full runs', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const r = runOne(seed * 1013, 120, seed === 1);
    out(`seed ${seed}: reached L${r.level} by day ${r.days}; level-up days ${JSON.stringify(r.firstLevelDay)}; player deaths ${r.deaths}; climbs ${r.climbs}; floors cleared ${r.floorsTotal}; hearts fought ${r.hearts} (won ${r.heartWins})${r.fellDay ? `; TOWN FELL day ${r.fellDay}` : ''}; heroes ${r.heroes.join(' ')}`);
    out(`   buildings: ${r.buildings.join(', ')}`);
    for (const n of r.notes.slice(0, 25)) out(`   ${n}`);
  }
}, 600000);
