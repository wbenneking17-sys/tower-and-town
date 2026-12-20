import { it } from 'vitest';
import { World } from '../src/world/world';
import { generateItem } from '../src/core/items';
import { Rng } from '../src/core/rng';

// The second town left to itself: the player cleanses on day 1 with a seed deposit, stays home, and accepts
// every settler. How do the towns fare over DAYS days?
it('outpost', () => {
  const N = Number(process.env.SIM_N ?? 12), DAYS = Number(process.env.DAYS ?? 80), SEED = Number(process.env.SEED_VAL ?? 500);
  const rows: string[] = [];
  for (let s = 0; s < N; s++) {
    const w = World.create(1000 + s, 'Ash', 'f');
    w.time = 9 * 60;
    w.startRaid(); for (const u of w.battle!.units) if (u.kind === 'enemy') u.hp = 0; w.battle!.phase = 'cleared';
    w.raidOn(); for (const u of w.battle!.units) if (u.kind === 'enemy') u.hp = 0; w.battle!.phase = 'cleared';
    w.exitTower();
    const it0 = generateItem(3, new Rng(s)); it0.value = SEED; w.playerHero().inventory.push(it0);
    w.depositCorrupt([it0.id]);
    const t = w.outposts[0];
    let moved = 0, spireDay = 0, maxRes = 0, heartDay = 0;
    for (let d = 0; d < DAYS && w.phase === 'town'; d++) {
      for (const o of [...w.settlerOffers]) { moved += w.household(w.person(o.personId)).length; w.acceptSettler(o.personId); }
      w.night = { threat: null };
      w.endDay();
      if (!spireDay && !w.corrupt.cleansed) spireDay = w.day;
      if (!heartDay && t.heart) heartDay = w.day;
      maxRes = Math.max(maxRes, w.residents(t.id).length);
    }
    const res = w.residents(t.id);
    rows.push(`seed ${s}: home L${w.town.level} ${w.living().length}p ${w.town.reserve}V | ${t.name} L${t.level} ${t.reserve}V res ${res.length} (heroes ${res.filter((p) => p.role === 'hero').length}, max ${maxRes}) moved ${moved} spire d${spireDay} heart d${heartDay}${t.fallen ? ' FALLEN' : ''} slime ${t.slime.toFixed(1)}/${t.hours} phase ${w.phase}`);
  }
  process.stdout.write(rows.join('\n') + '\n');
}, 600000);
