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
  // 60 days, player never climbs; how do towns fare with Brannoc guarding vs not?
  for (const mode of ['auto', 'climb'] as const) {
    let through = 0, nights = 0, threats = 0, reserve = 0, killed = 0, fell = 0;
    for (let s = 1; s <= 20; s++) {
      const w = World.create(s * 7, 'T', 'f');
      if (mode === 'climb') w.setAssignment('brannoc', 'climb');
      for (let d = 0; d < 60 && w.phase === 'town'; d++) {
        const r = w.endDay(); nights++;
        if (r.night && !/quiet|Nothing came/.test(r.night.lines[0])) threats++;
        if (r.night?.through) through++;
      }
      reserve += w.town.reserve; killed += w.people.filter((p) => p.gone === 'killed').length; fell += w.people.filter((p) => p.gone === 'fell').length;
    }
    process.stdout.write(`brannoc ${mode}: threats ${(100*threats/nights).toFixed(0)}% of nights, got through ${(100*through/nights).toFixed(0)}%, avg reserve day 60 ${Math.round(reserve/20)}, killed ${killed}, heroes fell ${fell}\n`);
  }
});
