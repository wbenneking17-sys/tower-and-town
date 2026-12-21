import { describe, expect, it } from 'vitest';
import { World } from '../src/world/world';
import { fightIntensity, pickMood, sfxForEvent, townDanger } from '../src/audio/mood';
import { deg } from '../src/audio/music';

const make = (seed = 7) => World.create(seed, 'Tamsin', 'f');

describe('music and sound choices', () => {
  it('plays the town tune in town, calm while the slime is far off', () => {
    const w = make();
    const m = pickMood(w);
    expect(m.track).toBe('town');
    expect(m.danger).toBe(townDanger(w));
    expect(pickMood(null).track).toBe('town');
  });

  it('the town tune darkens as the slime comes close, and a heart over the fountain is the worst', () => {
    const w = make();
    const calm = townDanger(w);
    w.slime = () => w.corrupt.hours; // the slime at the walls
    expect(townDanger(w)).toBe(1);
    expect(townDanger(w)).toBeGreaterThan(calm);
    const w2 = make();
    w2.heart = { due: w2.day + 3, down: false, paid: 0, need: 100 };
    expect(townDanger(w2)).toBe(1);
  });

  it('the tower drones until enemies are close, then the fight loop takes over and grows with lost HP', () => {
    const w = make();
    const b = w.enterTower();
    const hero = b.units.find((u) => u.kind === 'hero')!;
    for (const u of b.units) if (u.kind === 'enemy') { u.x = hero.x + 20; u.y = hero.y + 20; }
    expect(pickMood(w).track).toBe('tower');
    const foe = b.units.find((u) => u.kind === 'enemy')!;
    foe.x = hero.x + 1; foe.y = hero.y;
    expect(pickMood(w).track).toBe('fight');
    expect(fightIntensity(b)).toBe(0);
    hero.hp = Math.round(hero.maxHp * 0.15);
    expect(fightIntensity(b)).toBe(1);
  });

  it('each fight event gets a fitting sound', () => {
    expect(sfxForEvent({ kind: 'attack', unitId: 'hero0', targetId: 'e1', amount: 5, text: 'x hits y for 5.' })).toBe('hit');
    expect(sfxForEvent({ kind: 'attack', unitId: 'hero0', targetId: 'e1', amount: 9, text: 'x hits y for 9 (critical!).' })).toBe('crit');
    expect(sfxForEvent({ kind: 'attack', unitId: 'e1', targetId: 'hero0', amount: 5, text: 'y hits x for 5.' })).toBe('hurt');
    expect(sfxForEvent({ kind: 'attack', targetId: 'hero0', amount: 3, text: 'Spikes jab up under x for 3!' })).toBe('trap');
    expect(sfxForEvent({ kind: 'info', unitId: 'hero0', text: 'A snare catches x\'s foot. They lose their next Move.' })).toBe('trap');
    expect(sfxForEvent({ kind: 'death', unitId: 'e1', text: 'y falls.' })).toBe('enemyDie');
    expect(sfxForEvent({ kind: 'death', unitId: 'hero0', text: 'x falls.' })).toBe('heroDie');
    expect(sfxForEvent({ kind: 'loot', text: 'Coins: 12.' })).toBe('coins');
    expect(sfxForEvent({ kind: 'move', unitId: 'e1', text: '' })).toBeNull();
  });

  it('scale degrees wrap into octaves', () => {
    const major = [0, 2, 4, 5, 7, 9, 11];
    expect(deg(major, 0)).toBe(0);
    expect(deg(major, 7)).toBe(12);
    expect(deg(major, -1)).toBe(-1);
    expect(deg(major, 9)).toBe(16);
  });
});
