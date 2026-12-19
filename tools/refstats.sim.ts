import { it } from 'vitest';
const log = (...a: unknown[]) => process.stdout.write(a.join(' ') + '\n');
import { newHero, equip, addToInventory, totalStats } from '../src/core/hero';
import { generateItem } from '../src/core/items';
import { Rng } from '../src/core/rng';
import { SLOTS } from '../src/core/types';
it('ref', () => {
  for (const f of [1, 2, 3, 5, 10, 20, 30, 50]) for (const cls of ['bulwark', 'lumen'] as const) {
    const acc = { hp: 0, def: 0, dmg: 0, dodge: 0, magic: 0, mp: 0 }; const N = 200;
    for (let s = 0; s < N; s++) {
      const hero = newHero('A', cls); hero.highestCleared = f; const rng = new Rng(s * 13 + 1);
      for (const slot of SLOTS) { let it = generateItem(f, rng, { slot }); let g=0; while (cls==='lumen'&&slot==='mainHand'&&it.weaponKind!=='wand'&&g++<50) it=generateItem(f,rng,{slot}); g=0; while (slot==='offHand'&&it.weaponKind!==(cls==='lumen'?'focus':'shield')&&g++<50) it=generateItem(f,rng,{slot}); addToInventory(hero, it); equip(hero, it.id); }
      const t = totalStats(hero); for (const k of Object.keys(acc) as (keyof typeof acc)[]) acc[k] += t[k] / N;
    }
    log(f, cls, Object.entries(acc).map(([k, v]) => `${k}=${v.toFixed(0)}`).join(' '));
  }
  for (const cls of ['bulwark','lumen'] as const) { const t = totalStats(newHero('A', cls)); log('starter', cls, JSON.stringify(t)); }
});
