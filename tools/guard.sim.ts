import { it } from 'vitest';
import { Battle } from '../src/core/battle';
import type { EnemyType } from '../src/core/battle';
import { autoplayFloor } from '../src/core/autoplay';
import { newHero } from '../src/core/hero';
import { World } from '../src/world/world';
it('night watch odds', () => {
  for (const cls of ['bulwark', 'lumen'] as const) {
    for (const set of [['gloop','needler'], ['gloop','needler','gloop'], ['tusker','gloop'], ['tusker','needler','gloop']] as EnemyType[][]) {
      let win = 0; const N = 200;
      for (let s = 1; s <= N; s++) { const b = new Battle(newHero('A', cls), 1, s * 101, { guard: { enemies: set }, difficulty: 0.6 }); autoplayFloor(b); if (b.phase === 'cleared') win++; }
      process.stdout.write(`${cls} starter vs ${set.join('+')}: ${Math.round(100 * win / N)}%\n`);
    }
  }
  // Two strong NPC heroes, the player stays home. Both climb, or one guards.
  for (const mode of ['both climb', 'one guards'] as const) {
    let through = 0, nights = 0, reserve = 0, killed = 0, fell = 0, life = 0, lvl2 = 0;
    for (let s = 1; s <= 30; s++) {
      const w = World.create(s * 7, 'T', 'f');
      const b = w.person('brannoc');
      const x = w.living().find((p) => p.role === 'townsfolk' && p.id !== 'dace')!;
      (w as any).awaken(x);
      x.hero = JSON.parse(JSON.stringify(b.hero)); x.hero!.name = x.name;
      x.personality.courage = b.personality.courage;
      x.feelings[b.id] = -50; // keep them from teaming up, so the comparison is clean
      w.setAssignment('brannoc', 'climb');
      w.setAssignment(x.id, mode === 'both climb' ? 'climb' : 'guard');
      w.setAssignment = () => {};
      for (let d = 0; d < 60 && w.phase === 'town'; d++) {
        const r = w.endDay(); nights++;
        if (r.night?.through) through++;
      }
      reserve += w.town.reserve; life += w.town.lifetimeDeposits; if (w.town.level >= 2) lvl2++;
      killed += w.people.filter((p) => p.gone === 'killed').length; fell += w.people.filter((p) => p.gone === 'fell').length;
    }
    process.stdout.write(`${mode}: through ${(100*through/nights).toFixed(0)}% of nights, avg fountain day 60 ${Math.round(reserve/30)}, reached L2 ${lvl2}/30, townsfolk killed ${killed}, heroes fell ${fell}\n`);
  }
});
