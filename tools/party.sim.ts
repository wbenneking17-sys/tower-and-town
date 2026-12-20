import { it } from 'vitest';
import { Battle } from '../src/core/battle';
import { smartTurn } from '../src/core/autoplay';
import { newHero, equip, addToInventory } from '../src/core/hero';
import type { Hero, HeroClassId } from '../src/core/hero';
import { generateItem } from '../src/core/items';
import { Rng } from '../src/core/rng';
import { SLOTS } from '../src/core/types';

const N = Number(process.env.SIM_N ?? 40);
function geared(cls: HeroClassId, level: number, gearFloor: number, seed: number): Hero {
  const hero = newHero(cls, cls);
  hero.highestCleared = level;
  const rng = new Rng(seed * 31 + 7);
  for (const slot of SLOTS) {
    let item = generateItem(gearFloor, rng, { slot });
    for (let g = 0; g < 60; g++) {
      const want = slot === 'mainHand' ? (cls === 'lumen' ? 'wand' : 'blade') : slot === 'offHand' ? (cls === 'lumen' ? 'focus' : 'shield') : undefined;
      if (!want || item.weaponKind === want) break;
      item = generateItem(gearFloor, rng, { slot });
    }
    addToInventory(hero, item); equip(hero, item.id);
  }
  hero.inventory = [];
  return hero;
}
it('bulwark + lumen party at par', () => {
  for (const f of [2, 3, 5, 10]) {
    let win = 0, lumenDown = 0, bulDown = 0;
    for (let s = 1; s <= N; s++) {
      const b = new Battle([geared('bulwark', f, f, s), geared('lumen', f, f, s + 999)], f, s * 7919 + f);
      let t = 0; while (b.phase === 'player' && t < 400) { t++; smartTurn(b); }
      if (b.phase === 'cleared') win++;
      const [hb, hl] = b.heroUnits();
      if (hl.hp <= 0) lumenDown++; if (hb.hp <= 0) bulDown++;
    }
    process.stdout.write(`F${f}: win ${(100 * win / N).toFixed(0)}%  lumen fell ${(100 * lumenDown / N).toFixed(0)}%  bulwark fell ${(100 * bulDown / N).toFixed(0)}%\n`);
  }
});
