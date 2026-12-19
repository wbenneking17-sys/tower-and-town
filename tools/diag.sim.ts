import { it } from 'vitest';
import { Battle } from '../src/core/battle';
import { smartTurn } from './bot';
import { newHero, equip, addToInventory } from '../src/core/hero';
import { generateItem } from '../src/core/items';
import { Rng } from '../src/core/rng';
import { SLOTS } from '../src/core/types';
const log = (...a: unknown[]) => process.stdout.write(a.join(' ') + '\n');
it('diag', () => {
  const cls = (process.env.CLS ?? 'lumen') as 'lumen'|'bulwark'; const f = Number(process.env.F ?? 10);
  const causes: Record<string, number> = {};
  for (let s = 1; s <= 40; s++) {
    const hero = newHero('A', cls); hero.highestCleared = f; const rng = new Rng(s*31+7);
    for (const slot of SLOTS) { let it = generateItem(f, rng, { slot }); for (let g=0; g<60; g++){ const want = slot==='mainHand'?(cls==='lumen'?'wand':'blade'):slot==='offHand'?(cls==='lumen'?'focus':'shield'):undefined; if(!want||it.weaponKind===want)break; it=generateItem(f,rng,{slot}); } addToInventory(hero,it); equip(hero,it.id); }
    const b = new Battle(hero, f, s*101); let t=0;
    while (b.phase==='player' && !b.bossDefeated && t<250) { t++; smartTurn(b); }
    if (!b.bossDefeated) {
      const hits = b.log.filter(e => e.kind==='attack' && e.targetId==='hero');
      const by: Record<string, number> = {}; for (const e of hits) { const u = b.units.find(u=>u.id===e.unitId)!; by[u.name]=(by[u.name]??0)+(e.amount??0); }
      const k = b.phase==='lost' ? 'dead' : 'stall'; causes[k]=(causes[k]??0)+1;
      if (s<=8) log(s, k, 't'+t, 'maxHp', b.heroUnit().maxHp, JSON.stringify(by), 'enemies', b.units.filter(u=>u.kind==='enemy').map(u=>`${u.name}:${u.stats.dmg}/${u.maxHp}`).join(' '));
    }
  }
  log(JSON.stringify(causes));
});
