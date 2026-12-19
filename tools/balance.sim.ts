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

export const outcomes: Record<string, number> = {};
function run(b: Battle): { win: boolean; hpLeft: number; turns: number } {
  let t = 0;
  while (b.phase === "player" && t < 300) { t++; smartTurn(b); }
  const h = b.heroUnit();
  outcomes[b.phase] = (outcomes[b.phase] ?? 0) + 1;
  return { win: b.phase === "cleared", hpLeft: b.phase === "cleared" ? h.hp / h.maxHp : 0, turns: t };
}

function scenario(name: string, make: (seed: number) => Battle) {
  let wins = 0, hp = 0, turns = 0;
  for (const k of Object.keys(outcomes)) delete outcomes[k];
  for (let s = 1; s <= N; s++) { const r = run(make(s)); if (r.win) { wins++; hp += r.hpLeft; } turns += r.turns; }
  log(`${name.padEnd(38)} win ${String(Math.round((wins / N) * 100)).padStart(3)}%  hp left ${String(Math.round((hp / Math.max(1, wins)) * 100)).padStart(3)}%  turns ${(turns / N).toFixed(0)}  ${JSON.stringify(outcomes)}`);
}

it('balance', () => {
  for (const cls of ['bulwark', 'lumen'] as const) {
    log(`--- ${cls}`);
    scenario(`F1 starter gear (new hero)`, (s) => new Battle(newHero('A', cls), 1, s * 101));
    scenario(`F2 starter gear (lvl 1)`, (s) => { const h = newHero('A', cls); h.highestCleared = 1; return new Battle(h, 2, s * 101); });
    for (const f of [2, 3, 5, 10, 20, 40]) {
      scenario(`F${f} frontier (lvl ${f - 1}, F${f - 1} gear)`, (s) => new Battle(geared(cls, f - 1, f - 1, s), f, s * 101));
      scenario(`F${f} par (lvl ${f}, F${f} gear)`, (s) => new Battle(geared(cls, f, f, s), f, s * 101));
    }
    for (const L of [1, 3, 5, 10]) {
      let reachPar = 0, frontier = 0, hpAtPar = 0;
      for (let seed = 1; seed <= N; seed++) {
        const hero = geared(cls, L, L, seed);
        let carry: { hp: number; mp: number } | undefined;
        let ok = true;
        for (let f = 1; f <= L + 1 && ok; f++) {
          const b = new Battle(hero, f, seed * 977 + f, { heroes: [{ carry }] });
          const r = run(b);
          if (!r.win) { ok = false; break; }
          const h = b.heroUnit();
          carry = { hp: h.hp, mp: h.mp };
          if (f === L) { reachPar++; hpAtPar += h.hp / h.maxHp; }
          if (f === L + 1) frontier++;
        }
        hero.highestCleared = L;
      }
      log(`daily climb lvl ${L}: clear F1-F${L} ${Math.round((reachPar / N) * 100)}% (hp left ${Math.round((hpAtPar / Math.max(1, reachPar)) * 100)}%), then F${L + 1} ${Math.round((frontier / N) * 100)}%`);
    }
    for (const f of [5, 10]) scenario(`F${f - 2} two below (lvl ${f})`, (s) => new Battle(geared(cls, f, f, s), f - 2, s * 101));
  }
  void totalStats;
});
