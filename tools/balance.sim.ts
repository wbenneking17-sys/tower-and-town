import { it } from 'vitest';
import { Battle, dist } from '../src/core/battle';
import { newHero, equip, addToInventory } from '../src/core/hero';
import { generateItem } from '../src/core/items';
import { Rng } from '../src/core/rng';
import { SLOTS } from '../src/core/types';
function play(b: Battle) {
  let t=0;
  while (b.phase==='player' && !b.bossDefeated && t<300) {
    t++;
    const h=b.heroUnit(); const foes=b.enemies().sort((a,c)=>dist(h,a)-dist(h,c)); const tg=foes[0];
    if (dist(h,tg)>h.range){let best:any=null; for(const k of b.reachable().keys()){const [x,y]=k.split(',').map(Number); if(!best||dist({x,y},tg)<dist(best,tg)) best={x,y};} if(best&&dist(best,tg)<dist(h,tg)) b.heroMove(best.x,best.y);}
    if (b.phase!=='player') break;
    if(!b.heroActed && dist(b.heroUnit(),tg)<=h.range) b.heroAttack(tg.id);
    if(b.phase==='player') b.endTurn();
  }
}
it('sim', () => {
  for (const floor of [1, 5, 10, 25, 50]) for (const cls of ['bulwark','lumen'] as const) {
    let wins=0, hpLeft=0;
    for (let seed=1; seed<=20; seed++) {
      const hero = newHero('A', cls);
      hero.highestCleared = floor-1;
      const rng = new Rng(seed*7);
      if (floor>1) for (const slot of SLOTS) { const it = generateItem(floor-1, rng, {slot}); if (cls==='lumen'&&slot==='mainHand') it.weaponKind='wand'; if(cls==='lumen'&&slot==='offHand'){it.weaponKind='focus';} addToInventory(hero,it); equip(hero,it.id); }
      hero.inventory=[];
      const b = new Battle(hero, floor, seed);
      play(b);
      if (b.bossDefeated) { wins++; hpLeft += b.heroUnit().hp / b.heroUnit().maxHp; }
    }
    console.log(`floor ${floor} ${cls}: wins ${wins}/20, avg hp left ${(hpLeft/Math.max(1,wins)*100).toFixed(0)}%`);
  }
});
