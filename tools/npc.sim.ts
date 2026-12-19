import { test } from 'vitest';
import { World } from '../src/world/world';
test('npc', () => {
  let fell = 0, floors = 0, dep = 0; const N = 200; const texts: Record<string, number> = {};
  for (let s = 1; s <= N; s++) { const w = World.create(s * 13, 'T', 'f'); const r = w.npcClimb(w.person('brannoc')); if (r.fell) fell++; floors += r.floors; dep += r.deposited; const k = r.fell ? "fell" : `floors ${r.floors}`; texts[k] = (texts[k] ?? 0) + 1; }
  process.stdout.write(`brannoc solo: fell ${fell}/${N}, avg floors ${(floors / N).toFixed(1)}, avg deposit ${(dep / N).toFixed(0)} ${JSON.stringify(texts)}\n`);
});
