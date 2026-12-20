import { it } from 'vitest';
import { Battle } from '../src/core/battle';
import { smartTurn } from '../src/core/autoplay';
import { newHero, equip, addToInventory, totalStats } from '../src/core/hero';
import type { Hero, HeroClassId } from '../src/core/hero';
import { generateItem } from '../src/core/items';
import { Rng } from '../src/core/rng';
import { SLOTS } from '../src/core/types';

const log = (...a: unknown[]) => process.stdout.write(a.join(' ') + '\n');
const N = Number(process.env.SIM_N ?? 40);

function geared(cls: HeroClassId, level: number, gearFloor: number, seed: number): Hero {
  const hero = newHero('A', cls);
  hero.highestCleared = level;
  if (gearFloor < 1) return hero;
  const rng = new Rng(seed * 31 + 7);
  for (const slot of SLOTS) {
    let item = generateItem(gearFloor, rng, { slot });
    for (let g = 0; g < 60; g++) {
      const want = slot === 'mainHand' ? (cls === 'lumen' ? 'wand' : 'blade') : slot === 'offHand' ? (cls === 'lumen' ? 'focus' : 'shield') : undefined;
      if (!want || item.weaponKind === want) break;
      item = generateItem(gearFloor, rng, { slot });
    }
    addToInventory(hero, item);
    equip(hero, item.id);
  }
  hero.inventory = [];
  return hero;
}


it('bands at par', () => {
  for (const cls of ['bulwark', 'lumen'] as const) {
    const row: string[] = [];
    for (const f of [5, 7, 10, 12, 15, 17, 20, 25]) {
      let w = 0, to = 0;
      for (let s = 1; s <= N; s++) {
        const b = new Battle(geared(cls, f, f, s), f, s * 101 + f);
        let t = 0; while (b.phase === 'player' && t < 300) { t++; smartTurn(b); }
        if (b.phase === 'cleared') w++; if (b.phase === 'player') to++;
      }
      row.push(`F${f} ${Math.round(100 * w / N)}%${to ? ` (${to} stalls)` : ''}`);
    }
    log(`${cls}: ${row.join('  ')}`);
  }
});
