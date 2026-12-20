import { it } from 'vitest';
import { Battle } from '../src/core/battle';
import type { EnemyType } from '../src/core/battle';
import { autoplayFloor, smartTurn } from '../src/core/autoplay';
import { newHero } from '../src/core/hero';
import { World } from '../src/world/world';
import { LARKSPAN } from '../src/world/larkspan';
import { buildTownMap, nightGround } from '../src/world/townmap';

/** Night fights on open ground (old) against the town map at the east gate (new), same seeds. */
it('night fights on the town map vs open ground', () => {
  const town = (level: number) => buildTownMap({ buildings: [...LARKSPAN.start], level, people: 14 + level * 3 });
  type G = ReturnType<typeof nightGround>;
  const run = (mk: (s: number, g: G | undefined) => Battle, level: number, npc: boolean, N = 400) => {
    const m = town(level);
    const res: number[] = [];
    for (const onMap of [false, true]) {
      let win = 0;
      for (let s = 1; s <= N; s++) {
        const b = mk(s, onMap ? nightGround(m, s * 7919) : undefined);
        if (npc) { for (let t = 0; t < 60 && b.phase === 'player'; t++) { smartTurn(b); if (b.livingHeroes().some((u) => u.hp < u.maxHp * 0.3)) break; } }
        else autoplayFloor(b);
        if (b.phase === 'cleared') win++;
      }
      res.push(Math.round((100 * win) / N));
    }
    return `${res[0]}% -> ${res[1]}%`;
  };
  const w = World.create(7, 'T', 'f');
  const bran = w.person('brannoc').hero!;
  const strays: EnemyType[][] = [['gloop', 'needler'], ['husk', 'husk'], ['husk', 'husk', 'husk'], ['tusker', 'husk', 'husk'], ['husk', 'skulker', 'husk', 'husk']];
  for (const level of [1, 2, 3]) for (const set of strays) {
    for (const cls of ['bulwark', 'lumen'] as const) {
      process.stdout.write(`L${level} starter ${cls} vs ${set.join('+')}: ${run((s, g) => new Battle(newHero('A', cls), level, s * 101, { guard: { enemies: set, ground: g }, difficulty: 0.6 }), level, false)}\n`);
    }
    process.stdout.write(`L${level} npc brannoc vs ${set.join('+')}: ${run((s, g) => new Battle(JSON.parse(JSON.stringify(bran)), level, s * 101, { guard: { enemies: set, ground: g }, difficulty: 0.6 }), level, true)}\n`);
  }
  const waves: EnemyType[][] = [['husk', 'husk', 'husk', 'husk'], ['husk', 'skulker', 'husk', 'husk', 'skulker', 'husk'], ['husk', 'husk', 'skulker', 'behemoth', 'husk', 'husk', 'skulker', 'husk']];
  for (const level of [4, 6, 9]) for (const set of waves) {
    const party = () => [bran, bran, bran].map((h, i) => { const c = JSON.parse(JSON.stringify(h)); c.name = `H${i}`; return c; });
    process.stdout.write(`L${level} wave x${set.length} vs 3 heroes (auto): ${run((s, g) => new Battle(party(), 4 + Math.floor(level / 3), s * 101, { guard: { enemies: set, ground: g }, difficulty: 0.85 }), level, false)}\n`);
    process.stdout.write(`L${level} wave x${set.length} vs 3 heroes (npc): ${run((s, g) => new Battle(party(), 4 + Math.floor(level / 3), s * 101, { guard: { enemies: set, ground: g }, difficulty: 0.85 }), level, true)}\n`);
  }
});
