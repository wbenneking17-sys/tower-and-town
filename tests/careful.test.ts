import { describe, expect, it } from 'vitest';
import { World, fleeRisk, riskStyle, emptySlots } from '../src/world/world';

const make = (seed = 7) => World.create(seed, 'Tamsin', 'f');

describe('careful NPC heroes', () => {
  it('have a risk style from their courage', () => {
    const w = make();
    const p = w.person('brannoc');
    p.personality.courage = 0.2; expect(riskStyle(p)).toBe('careful');
    p.personality.courage = 0.6; expect(riskStyle(p)).toBe('calculated');
    p.personality.courage = 0.9; expect(riskStyle(p)).toBe('reckless');
  });

  it('a careful hero stays on floor 1 until every gear slot is filled; the reckless do not bother', () => {
    const w = make();
    const d = w.person('dace');
    (w as unknown as { awaken(p: unknown): void }).awaken(d);
    expect(emptySlots(d)).toBeGreaterThan(0);
    d.personality.courage = 0.2;
    const plan = w.climbPlan(d, [d]);
    expect(plan.floors).toBe(1);
    expect(plan.why).toMatch(/gear slots/);
    d.personality.courage = 0.9;
    expect(w.climbPlan(d, [d]).why).toBe('');
  });

  it('with every slot filled from their own level, they reach for the next floor', () => {
    const w = make();
    const d = w.person('dace');
    (w as unknown as { awaken(p: unknown): void }).awaken(d);
    d.personality.courage = 0.2;
    const base = d.hero!.equipment.mainHand!;
    for (const slot of ['legs', 'feet', 'hands'] as const) d.hero!.equipment[slot] = { ...base, id: `x-${slot}`, slot, floor: 1 };
    expect(emptySlots(d)).toBe(0);
    expect(w.climbPlan(d, [d]).floors).toBe(2);
  });

  it('running sooner is safer: the 5% risk is for running badly hurt', () => {
    expect(fleeRisk(0.25)).toBeCloseTo(0.05);
    expect(fleeRisk(0.45)).toBeLessThan(0.05);
    expect(fleeRisk(0.6)).toBe(0);
  });

  it('climb reports say why they stopped', () => {
    const w = make();
    const r = w.npcClimb(w.person('brannoc'));
    expect(r.text).toMatch(/\(Brannoc .+\.\)/);
  });
});
