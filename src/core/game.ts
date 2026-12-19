import { Battle } from './battle';
import { newHero } from './hero';
import type { Hero, HeroClassId } from './hero';

/** Top-level run state: one hero, a seed, and the current floor if inside the tower. */
export class Game {
  hero: Hero;
  seed: number;
  day = 1;
  battle: Battle | null = null;
  /** Floors entered so far, used to vary each floor's seed. */
  private entries = 0;

  constructor(name: string, classId: HeroClassId, seed: number) {
    this.hero = newHero(name, classId);
    this.seed = seed >>> 0;
  }

  /** Floors you may enter: any floor up to one past your highest clear. */
  maxEnterableFloor(): number {
    return this.hero.highestCleared + 1;
  }

  enterFloor(floor: number): Battle {
    if (floor < 1 || floor > this.maxEnterableFloor()) throw new Error(`Floor ${floor} is locked.`);
    this.entries += 1;
    const floorSeed = (this.seed ^ Math.imul(floor, 0x9e3779b1) ^ Math.imul(this.entries, 0x85ebca6b)) >>> 0;
    this.battle = new Battle(this.hero, floor, floorSeed);
    return this.battle;
  }

  /** After a floor ends by leaving: back outside the tower. */
  exitTower(): void {
    this.battle = null;
  }
}
