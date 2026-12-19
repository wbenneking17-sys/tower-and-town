import type { Item, Stats } from './types';

/** Buildings in the order the town gains them. Losing a level loses the newest. */
export const BUILDINGS = [
  { level: 1, id: 'inn', name: 'Inn', description: 'Serves a morning meal that gives a Rest Bonus until you exit the tower.' },
  { level: 2, id: 'market', name: 'Market', description: 'Buy gear for coins with the merchant, or sell items for coins instead of donating them.' },
  { level: 3, id: 'shrine', name: 'Shrine', description: 'Its blessing adds 10% to your max HP.' },
  { level: 4, id: 'watchtower', name: 'Watchtower', description: 'Will warn of corrupted towers (coming with Corruption).' },
] as const;

export type BuildingId = (typeof BUILDINGS)[number]['id'];

export interface Town {
  name: string;
  level: number;
  /** Value held by the fountain. Pays upkeep, and builds toward the next level. */
  reserve: number;
  /** Total Value ever deposited, for the town's records. */
  lifetimeDeposits: number;
}

export function newTown(name = 'Brindlemere'): Town {
  return { name, level: 0, reserve: 0, lifetimeDeposits: 0 };
}

/** Daily upkeep: 100 x town level. Level 0 costs nothing. */
export function upkeep(level: number): number {
  return 100 * level;
}

/** Value needed to reach a level: 300 x level squared. */
export function levelCost(level: number): number {
  return 300 * level * level;
}

export function hasBuilding(town: Town, id: BuildingId): boolean {
  const b = BUILDINGS.find((x) => x.id === id);
  return !!b && town.level >= b.level;
}

export function buildingsOf(town: Town) {
  return BUILDINGS.filter((b) => town.level >= b.level);
}

export function deposit(town: Town, items: Item[]): number {
  const total = items.reduce((n, i) => n + i.value, 0);
  town.reserve += total;
  town.lifetimeDeposits += total;
  return total;
}

export interface DayReport {
  upkeepPaid: number;
  levelBefore: number;
  levelAfter: number;
  gained: string[];
  lost: string[];
  short: boolean;
}

/**
 * End of day: pay upkeep from the reserve. If the reserve can't cover it, the town drops a level,
 * loses its newest building and the reserve resets to zero. Otherwise surplus can buy new levels.
 */
export function endDay(town: Town): DayReport {
  const levelBefore = town.level;
  const before = buildingsOf(town).map((b) => b.name);
  const cost = upkeep(town.level);
  let paid = 0;
  let short = false;
  if (town.reserve >= cost) {
    town.reserve -= cost;
    paid = cost;
    while (town.reserve >= levelCost(town.level + 1)) {
      town.reserve -= levelCost(town.level + 1);
      town.level += 1;
    }
  } else {
    short = true;
    paid = town.reserve;
    town.reserve = 0;
    town.level = Math.max(0, town.level - 1);
  }
  const after = buildingsOf(town).map((b) => b.name);
  return {
    upkeepPaid: paid,
    levelBefore,
    levelAfter: town.level,
    gained: after.filter((n) => !before.includes(n)),
    lost: before.filter((n) => !after.includes(n)),
    short,
  };
}

/** The inn's meal: scales with town level. A hearty meal from the market adds half again. */
export function restBonus(town: Town, hearty: boolean): Partial<Stats> {
  if (!hasBuilding(town, 'inn')) return {};
  const m = hearty ? 1.5 : 1;
  return {
    hp: Math.round(10 * town.level * m),
    mp: Math.round(5 * town.level * m),
    def: Math.round(2 * town.level * m),
  };
}

export function heartyMealPrice(town: Town): number {
  return 15 * Math.max(1, town.level);
}
