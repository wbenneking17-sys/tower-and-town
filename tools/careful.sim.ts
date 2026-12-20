import { test } from 'vitest';
import { World, CLIMB_STATS, riskStyle } from '../src/world/world';
test('falls over time', () => {
  const N = Number(process.env.SIM_N ?? 30);
  for (const who of ['dace', 'brannoc']) {
    for (const k of Object.keys(CLIMB_STATS)) delete CLIMB_STATS[k];
    const by: Record<string, { climbs: number; fell: number; dep: number; floors: number; dead40: number; n: number }> = {};
    for (let s = 1; s <= N; s++) {
      const w = World.create(s * 17, 'T', 'f');
      const p = w.person(who); if (who === 'dace') (w as any).awaken(p);
      p.personality.courage = (s % 10) / 10 + 0.05;
      const st = riskStyle(p); const r0 = by[st] ??= { climbs: 0, fell: 0, dep: 0, floors: 0, dead40: 0, n: 0 }; r0.n++;
      for (let d = 0; d < 40 && !p.gone; d++) { const r = w.npcClimb(p); r0.climbs++; r0.dep += r.deposited; r0.floors += r.floors; if (r.fell) { r0.fell++; r0.dead40++; } }
    }
    for (const [st, r] of Object.entries(by)) process.stdout.write(`${who} ${st}: ${r.n} heroes, died within 40 days ${(100 * r.dead40 / r.n).toFixed(0)}%, per climb ${(100 * r.fell / r.climbs).toFixed(2)}%, avg floors ${(r.floors / r.climbs).toFixed(1)}, avg deposit ${(r.dep / r.climbs).toFixed(0)}\n`);
    process.stdout.write(`${who} endings ${JSON.stringify(CLIMB_STATS)}\n`);
  }
});
