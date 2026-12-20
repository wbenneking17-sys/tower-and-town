import type { Rng } from '../core/rng';
import type { JobId } from './jobs';

export type BuildingPool = 'mandatory' | 'town' | 'general';
export type Rarity = 'common' | 'uncommon' | 'rare' | 'veryRare';

export const RARITY_WEIGHT: Record<Rarity, number> = { common: 10, uncommon: 4, rare: 1.2, veryRare: 0.25 };

export interface BuildingDef {
  id: string;
  name: string;
  pool: BuildingPool;
  rarity: Rarity;
  /** Job slots at building levels 1..5 (index 0 = level 1). */
  jobs: Array<Partial<Record<JobId, number>>>;
  description: string;
  /** Can be offered as one of the mayor's two choices at town levels 5, 10, 15, 20. */
  choice?: boolean;
}

/** Shorthand: job slots that grow by level. */
function slots(...levels: Array<Partial<Record<JobId, number>>>): Array<Partial<Record<JobId, number>>> {
  const out = [...levels];
  while (out.length < 5) out.push(out[out.length - 1] ?? {});
  return out;
}

export const BUILDING_DEFS: Record<string, BuildingDef> = {
  houses: { id: 'houses', name: 'Houses', pool: 'mandatory', rarity: 'common', jobs: slots({}), description: 'Homes. More appear as the town grows.' },
  inn: {
    id: 'inn', name: 'The Weir Lantern (inn)', pool: 'mandatory', rarity: 'common',
    jobs: slots({ innkeeper: 1 }, { innkeeper: 1, innStaff: 2 }, { innkeeper: 1, innStaff: 2, cook: 1 }, { innkeeper: 1, innStaff: 3, cook: 1 }, { innkeeper: 1, innStaff: 3, cook: 1, stablehand: 1 }),
    description: 'Meals and a bed. Its meals give a Rest Bonus until you leave the tower. Older inns cook better.',
  },
  eelWeirs: {
    id: 'eelWeirs', name: 'Eel weirs', pool: 'mandatory', rarity: 'common',
    jobs: slots({ weirKeeper: 1 }, { weirKeeper: 2 }, { weirKeeper: 2, netMender: 1 }, { weirKeeper: 3, netMender: 1 }, { weirKeeper: 3, netMender: 1, smoker: 1 }),
    description: 'Wicker traps across the ford. Eels for the inn.',
  },
  flaxField: {
    id: 'flaxField', name: 'Flax field', pool: 'mandatory', rarity: 'common',
    jobs: slots({ flaxFarmer: 2 }, { flaxFarmer: 3 }, { flaxFarmer: 3, fieldBoss: 1 }, { flaxFarmer: 4, fieldBoss: 1 }, { flaxFarmer: 5, fieldBoss: 1 }),
    description: 'Blue-flowered flax on the downs. Seed for bread, fibre for linen.',
  },
  palisade: {
    id: 'palisade', name: 'Palisade and training yard', pool: 'mandatory', rarity: 'common',
    jobs: slots({ guard: 3 }, { guard: 3 }, { guard: 3, trainer: 1 }, { guard: 4, trainer: 1 }, { guard: 4, trainer: 1, captain: 1 }),
    description: 'A crumbling timber wall. Repairs come with town levels, and it becomes stone at level 5.',
  },
  townHall: {
    id: 'townHall', name: 'Town hall', pool: 'mandatory', rarity: 'common',
    jobs: slots({ mayor: 1 }, { mayor: 1, clerk: 1 }, { mayor: 1, clerk: 2 }, { mayor: 1, clerk: 2, steward: 1 }, { mayor: 1, clerk: 3, steward: 1 }),
    description: 'Seat of the mayor. Its arrival triggers an election.',
  },
  well: { id: 'well', name: 'Town well', pool: 'mandatory', rarity: 'common', jobs: slots({}), description: 'Clean chalk-spring water. Lifts everyone\'s mood a little.' },
  market: {
    id: 'market', name: 'Market square', pool: 'mandatory', rarity: 'common',
    jobs: slots({ stallkeeper: 2 }, { stallkeeper: 2 }, { stallkeeper: 3 }, { stallkeeper: 3 }, { stallkeeper: 4 }),
    description: 'Stalls that buy gear for coin and restock on a timer.',
  },
  // ---- Larkspan's own pool ----
  eelSmokehouse: { id: 'eelSmokehouse', name: 'Eel smokehouse', pool: 'town', rarity: 'common', jobs: slots({ smoker: 1 }, { smoker: 2 }), description: 'Smoked eel keeps for weeks and makes a heartier meal.' },
  rettingPond: { id: 'rettingPond', name: 'Retting pond', pool: 'town', rarity: 'common', jobs: slots({ retter: 1 }, { retter: 2 }), description: 'Soaks flax so its fibres can be worked.' },
  ferryLanding: { id: 'ferryLanding', name: 'Ferry landing', pool: 'town', rarity: 'common', jobs: slots({ ferryman: 1 }), description: 'Carries travellers across when the ford runs high.' },
  herbalistGarden: { id: 'herbalistGarden', name: 'Herbalist\'s garden', pool: 'town', rarity: 'uncommon', jobs: slots({ herbalist: 1 }), description: 'Watercress beds and healing herbs.' },
  watermill: { id: 'watermill', name: 'Watermill', pool: 'town', rarity: 'uncommon', jobs: slots({ miller: 1 }, { miller: 2 }), description: 'Grinds flaxseed and grain.' },
  linenWeavery: { id: 'linenWeavery', name: 'Linen weavery', pool: 'town', rarity: 'uncommon', jobs: slots({ weaver: 1 }, { weaver: 2 }, { weaver: 3 }), description: 'Turns flax into fine cloth.' },
  chalkQuarry: { id: 'chalkQuarry', name: 'Chalk quarry', pool: 'town', rarity: 'uncommon', jobs: slots({ quarrier: 2 }, { quarrier: 3 }), description: 'White stone from the downs.' },
  goatPens: { id: 'goatPens', name: 'Goat pens', pool: 'town', rarity: 'uncommon', jobs: slots({ goatherd: 1 }, { goatherd: 2 }), description: 'Milk and cheese.' },
  beehives: { id: 'beehives', name: 'Beehives', pool: 'town', rarity: 'rare', jobs: slots({ beekeeper: 1 }), description: 'Flax-blossom honey.' },
  greatWatermill: { id: 'greatWatermill', name: 'Great Watermill', pool: 'town', rarity: 'rare', choice: true, jobs: slots({ miller: 2 }, { miller: 3 }, { miller: 4 }), description: 'Milling and power on a grand scale; opens grain trade deals.' },
  linenHall: { id: 'linenHall', name: 'Linen Hall', pool: 'town', rarity: 'rare', choice: true, jobs: slots({ weaver: 2 }, { weaver: 3 }, { weaver: 4 }), description: 'Fine textiles; opens trade deals for padded cloth gear.' },
  // ---- general pool (any town) ----
  stables: { id: 'stables', name: 'Stables', pool: 'general', rarity: 'common', jobs: slots({ stablehand: 1 }, { stablehand: 2 }), description: 'Horses for travel.' },
  blacksmith: { id: 'blacksmith', name: 'Blacksmith', pool: 'general', rarity: 'common', jobs: slots({ smith: 1 }, { smith: 2 }), description: 'Buys gear for coin and mends tools.' },
  armory: { id: 'armory', name: 'Armory', pool: 'general', rarity: 'uncommon', jobs: slots({ armorer: 1 }), description: 'Stores and fits gear for the guard.' },
  bathhouse: { id: 'bathhouse', name: 'Bathhouse', pool: 'general', rarity: 'uncommon', jobs: slots({ attendant: 1 }, { attendant: 2 }), description: 'Warm water; lifts moods.' },
  library: { id: 'library', name: 'Library', pool: 'general', rarity: 'rare', jobs: slots({ librarian: 1 }), description: 'Books, maps and records.' },
  alchemist: { id: 'alchemist', name: 'Alchemist\'s workshop', pool: 'general', rarity: 'rare', jobs: slots({ alchemist: 1 }), description: 'Tonics and strange brews.' },
  arcaneStudy: { id: 'arcaneStudy', name: 'Arcane study', pool: 'general', rarity: 'veryRare', jobs: slots({ researcher: 1 }), description: 'A place to research magic, and perhaps to see what is hidden.' },
};

/** A building standing in a town. It levels up with the town and grows fancier with age. */
export interface Building {
  defId: string;
  level: number;
  /** Town level-ups this building has stood through. */
  age: number;
  /** Days left until repairs after a corruption wave; no work gets done meanwhile. */
  damaged?: number;
}

export function buildingDef(b: Building | string): BuildingDef {
  const id = typeof b === 'string' ? b : b.defId;
  const d = BUILDING_DEFS[id];
  if (!d) throw new Error(`Unknown building ${id}`);
  return d;
}

export function jobSlots(b: Building): Partial<Record<JobId, number>> {
  const d = buildingDef(b);
  return d.jobs[Math.min(d.jobs.length, Math.max(1, b.level)) - 1] ?? {};
}

/** How fancy a building looks, from its age. */
export function fanciness(b: Building): string {
  if (b.age >= 8) return 'grand';
  if (b.age >= 4) return 'handsome';
  if (b.age >= 2) return 'well-kept';
  if (b.age >= 1) return 'settled';
  return 'new';
}

/** A small boost that grows with age: +4% per town level the building has seen, up to +40%. */
export function ageBoost(b: Building): number {
  return 1 + Math.min(0.4, 0.04 * b.age);
}

/** How many buildings beyond the guaranteed one arrive on a level-up (0, 1 or 2). Higher towns roll more. */
export function rollExtraBuildings(townLevel: number, rng: Rng): number {
  const p0 = Math.max(0.1, 0.5 - 0.04 * townLevel);
  const p2 = Math.min(0.45, 0.15 + 0.03 * townLevel);
  const r = rng.next();
  if (r < p0) return 0;
  if (r < p0 + p2) return 2;
  return 1;
}

/** Weighted pick from the pools, never repeating a building the town has. */
export function pickBuilding(
  pool: string[],
  owned: Set<string>,
  rng: Rng,
  weightOf: (d: BuildingDef) => number = (d) => RARITY_WEIGHT[d.rarity],
): string | null {
  const cands = pool.filter((id) => !owned.has(id));
  const weights = cands.map((id) => weightOf(buildingDef(id)));
  const total = weights.reduce((a, b) => a + b, 0);
  if (total <= 0) return null;
  let r = rng.next() * total;
  for (let i = 0; i < cands.length; i++) {
    r -= weights[i];
    if (r <= 0) return cands[i];
  }
  return cands[cands.length - 1] ?? null;
}
