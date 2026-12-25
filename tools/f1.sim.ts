import { test } from 'vitest';
import { World } from '../src/world/world';
import { smartTurn } from '../src/core/autoplay';
import type { Battle } from '../src/core/battle';
const low = (b: Battle) => b.livingHeroes().reduce((m, u) => Math.min(m, u.hp / u.maxHp), 1);
function retreatTurn(b: Battle): boolean {
  const turn = b.turn;
  for (const u of b.livingHeroes()) {
    if (b.phase !== 'player' || b.turn !== turn) return false;
    if (!b.selectHero(u.heroIdx!)) continue;
    if (b.onStartOrb()) { b.leave(); return true; }
    const h = b.heroUnit();
    let best: { x: number; y: number } | null = null;
    const d = (p: { x: number; y: number }) => Math.abs(p.x - b.startOrb.x) + Math.abs(p.y - b.startOrb.y);
    for (const k of b.reachable().keys()) { const [x, y] = k.split(',').map(Number); if (!best || d({ x, y }) < d(best)) best = { x, y }; }
    if (best && d(best) < d(h)) b.heroMove(best.x, best.y);
    if (b.onStartOrb()) { b.leave(); return true; }
  }
  if (b.phase === 'player' && b.turn === turn) b.endTurn();
  return false;
}
test('fresh solo floor 1', () => {
  const r: Record<string, number> = {};
  for (let s = 0; s < 300; s++) {
    const w = World.create(s * 7 + 3, 'Wren', 'f');
    const b = w.enterTower();
    let running = false, res = 'stall';
    for (let t = 0; t < 300 && b.phase === 'player'; t++) {
      if (!running && !b.bossDefeated && low(b) < 0.5 && process.env.POT === '1' && (b.hero.potions?.heal ?? 0) > 0 && b.selectHero(b.livingHeroes().sort((a, c) => a.hp / a.maxHp - c.hp / c.maxHp)[0].heroIdx!) && b.drinkPotion('heal')) { if (b.phase === 'player') b.endTurn(); continue; }
      if (!running && !b.bossDefeated && low(b) < Number(process.env.RUN ?? 0.5)) running = true;
      if (running) { if (retreatTurn(b)) { res = 'fled'; break; } } else smartTurn(b);
    }
    if (b.phase === 'cleared') res = 'cleared'; if (b.phase === 'lost') res = running ? 'diedRunning' : 'diedFighting';
    r[res] = (r[res] ?? 0) + 1;
  }
  process.stdout.write(JSON.stringify(r) + '\n');
});
