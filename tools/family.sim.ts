import { it } from 'vitest';
import { homeRoom } from '../src/world/family';
import { isAdult } from '../src/world/people';
import { World } from '../src/world/world';

// How families refill a town over 150 days, with the fountain held at a level and normal night threats.
it('families over 150 days', () => {
  for (const level of [1, 3]) {
    let born = 0, grown = 0, working = 0, couples = 0, pop = 0, killed = 0, first = 0, firsts = 0;
    const N = 30;
    for (let s = 1; s <= N; s++) {
      const w = World.create(s * 13, 'T', 'f');
      for (let d = 0; d < 150 && w.phase === 'town'; d++) {
        w.town.reserve = level === 1 ? 3000 : 40000;
        w.endDay();
        if (!first && w.people.some((p) => p.parents)) first = w.day;
      }
      if (first) { firsts += first; first = 0; }
      const kids = w.people.filter((p) => p.parents);
      born += kids.length;
      grown += kids.filter((p) => isAdult(p)).length;
      working += kids.filter((p) => p.job).length;
      couples += w.living().filter((p) => Object.values(p.bonds).includes('spouse')).length / 2;
      pop += w.living().length;
      killed += w.people.filter((p) => p.gone === 'killed').length;
    }
    process.stdout.write(`level ${level} (room ${homeRoom(level)}): children ${(born / N).toFixed(1)}, grown ${(grown / N).toFixed(1)}, working ${(working / N).toFixed(1)}, married couples ${(couples / N).toFixed(1)}, living day 150 ${(pop / N).toFixed(1)}, killed ${(killed / N).toFixed(1)}, first child day ${(firsts / N).toFixed(0)}\n`);
  }
});
