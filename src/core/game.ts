import { Battle } from './battle';
import { addToInventory, discard, heroLevel, newHero, totalStats } from './hero';
import type { Hero, HeroClassId } from './hero';
import { generateItem } from './items';
import { Rng } from './rng';
import { deposit, endDay, hasBuilding, heartyMealPrice, newTown, restBonus } from './town';
import type { DayReport, Town } from './town';
import type { Item, Stats } from './types';

export type GamePhase = 'morning' | 'tower' | 'evening' | 'fallen';

export interface FallenHero {
  name: string;
  classId: HeroClassId;
  level: number;
  day: number;
}

export const SAVE_VERSION = 1;

export interface SaveData {
  version: number;
  seed: number;
  rngState: number;
  entries: number;
  day: number;
  phase: GamePhase;
  hero: Hero | null;
  town: Town;
  fallen: FallenHero[];
  ateToday: boolean;
  heartyToday: boolean;
  market: Item[];
  lastReport: DayReport | null;
}

/** Days that pass before a new hero arrives after a death. */
export const DAYS_BETWEEN_HEROES = 7;

/** Run state: the town persists across heroes; each hero lives until they fall. */
export class Game {
  hero: Hero | null;
  town: Town;
  seed: number;
  day = 1;
  phase: GamePhase = 'morning';
  battle: Battle | null = null;
  fallen: FallenHero[] = [];
  ateToday = false;
  heartyToday = false;
  market: Item[] = [];
  lastReport: DayReport | null = null;
  private rng: Rng;
  private entries = 0;
  /** Bonus stats for the current trip into the tower. Ends when you exit. */
  private tripBonus: Partial<Stats> = {};

  constructor(name: string, classId: HeroClassId, seed: number) {
    this.seed = seed >>> 0;
    this.rng = new Rng(this.seed ^ 0x5bd1e995);
    this.hero = newHero(name, classId);
    this.town = newTown();
    this.restockMarket();
  }

  requireHero(): Hero {
    if (!this.hero) throw new Error('No hero');
    return this.hero;
  }

  // ---------- morning ----------

  canEat(): boolean {
    return this.phase === 'morning' && !this.ateToday && hasBuilding(this.town, 'inn');
  }

  eat(hearty: boolean): boolean {
    if (!this.canEat()) return false;
    const hero = this.requireHero();
    if (hearty) {
      if (!hasBuilding(this.town, 'market')) return false;
      const price = heartyMealPrice(this.town);
      if (hero.coins < price) return false;
      hero.coins -= price;
    }
    this.ateToday = true;
    this.heartyToday = hearty;
    return true;
  }

  currentRestBonus(): Partial<Stats> {
    return this.ateToday ? restBonus(this.town, this.heartyToday) : {};
  }

  // ---------- tower ----------

  maxEnterableFloor(): number {
    return this.requireHero().highestCleared + 1;
  }

  enterTower(floor: number): Battle {
    const hero = this.requireHero();
    if (this.phase !== 'morning') throw new Error('You can only enter the tower in the morning.');
    if (floor < 1 || floor > this.maxEnterableFloor()) throw new Error(`Floor ${floor} is locked.`);
    const bonus: Partial<Stats> = { ...this.currentRestBonus() };
    if (hasBuilding(this.town, 'shrine')) {
      bonus.hp = (bonus.hp ?? 0) + Math.round(totalStats(hero).hp * 0.1);
    }
    this.tripBonus = bonus;
    this.phase = 'tower';
    this.battle = this.newBattle(floor);
    return this.battle;
  }

  /** After clearing a floor, keep climbing with the HP and MP you have left. */
  climb(): Battle {
    const b = this.battle;
    if (!b || !b.bossDefeated || b.phase !== 'player') throw new Error('Clear this floor first.');
    const h = b.heroUnit();
    this.battle = this.newBattle(b.floor + 1, { hp: h.hp, mp: h.mp });
    return this.battle;
  }

  private newBattle(floor: number, carry?: { hp: number; mp: number }): Battle {
    this.entries += 1;
    const floorSeed = (this.seed ^ Math.imul(floor, 0x9e3779b1) ^ Math.imul(this.entries, 0x85ebca6b)) >>> 0;
    return new Battle(this.requireHero(), floor, floorSeed, { bonus: this.tripBonus, carry });
  }

  /** Call after the battle's phase changes to 'left' or 'lost'. */
  settleBattle(): void {
    const b = this.battle;
    if (!b) return;
    if (b.phase === 'left') {
      this.battle = null;
      this.tripBonus = {};
      this.phase = 'evening';
    } else if (b.phase === 'lost') {
      const hero = this.requireHero();
      this.fallen.push({ name: hero.name, classId: hero.classId, level: heroLevel(hero), day: this.day });
      this.battle = null;
      this.tripBonus = {};
      this.hero = null;
      this.phase = 'fallen';
    }
  }

  // ---------- town ----------

  depositItems(ids: string[]): number {
    const hero = this.requireHero();
    if (this.phase === 'tower' || this.phase === 'fallen') return 0;
    const items = hero.inventory.filter((i) => ids.includes(i.id));
    for (const i of items) discard(hero, i.id);
    return deposit(this.town, items);
  }

  sell(id: string): number {
    const hero = this.requireHero();
    if (!hasBuilding(this.town, 'market') || this.phase === 'tower') return 0;
    const item = hero.inventory.find((i) => i.id === id);
    if (!item) return 0;
    discard(hero, id);
    const coins = Math.max(1, Math.round(item.value * 0.6));
    hero.coins += coins;
    return coins;
  }

  marketPrice(item: Item): number {
    return item.value * 2;
  }

  buy(id: string): { ok: boolean; reason?: string } {
    const hero = this.requireHero();
    if (!hasBuilding(this.town, 'market') || this.phase === 'tower') return { ok: false, reason: 'The market is closed.' };
    const idx = this.market.findIndex((i) => i.id === id);
    if (idx < 0) return { ok: false, reason: 'Sold out.' };
    const item = this.market[idx];
    const price = this.marketPrice(item);
    if (hero.coins < price) return { ok: false, reason: `You need ${price} coins.` };
    if (!addToInventory(hero, item)) return { ok: false, reason: 'Your bag is full.' };
    hero.coins -= price;
    this.market.splice(idx, 1);
    return { ok: true };
  }

  private restockMarket(): void {
    const lvl = this.hero ? heroLevel(this.hero) : 1;
    this.market = [0, 1, 2].map(() => generateItem(lvl, this.rng));
  }

  /** Evening: pay upkeep, maybe level up or down, then a new morning. */
  endDay(): DayReport {
    if (this.phase !== 'evening' && this.phase !== 'morning') throw new Error('Finish your climb first.');
    const report = endDay(this.town);
    this.lastReport = report;
    this.day += 1;
    this.phase = 'morning';
    this.ateToday = false;
    this.heartyToday = false;
    this.restockMarket();
    return report;
  }

  /** A new hero arrives some days later. The town is as the last hero left it. */
  startNewHero(name: string, classId: HeroClassId): void {
    if (this.phase !== 'fallen') throw new Error('Your hero is still alive.');
    this.hero = newHero(name, classId);
    this.day += DAYS_BETWEEN_HEROES;
    this.phase = 'morning';
    this.ateToday = false;
    this.heartyToday = false;
    this.lastReport = null;
    this.restockMarket();
  }

  // ---------- saving ----------

  toSave(): SaveData {
    return {
      version: SAVE_VERSION,
      seed: this.seed,
      rngState: this.rng.getState(),
      entries: this.entries,
      day: this.day,
      // A save taken inside the tower loads as if you stumbled out that evening.
      phase: this.phase === 'tower' ? 'evening' : this.phase,
      hero: this.hero ? structuredClone(this.hero) : null,
      town: { ...this.town },
      fallen: [...this.fallen],
      ateToday: this.ateToday,
      heartyToday: this.heartyToday,
      market: structuredClone(this.market),
      lastReport: this.lastReport,
    };
  }

  static fromSave(d: SaveData): Game {
    if (d.version !== SAVE_VERSION) throw new Error(`Unsupported save version ${d.version}`);
    const g = Object.create(Game.prototype) as Game;
    g.seed = d.seed;
    g.rng = new Rng(d.rngState);
    g.entries = d.entries;
    g.day = d.day;
    g.phase = d.phase;
    g.hero = d.hero;
    g.town = d.town;
    g.fallen = d.fallen;
    g.ateToday = d.ateToday;
    g.heartyToday = d.heartyToday;
    g.market = d.market;
    g.lastReport = d.lastReport;
    g.battle = null;
    g.tripBonus = {};
    return g;
  }
}
