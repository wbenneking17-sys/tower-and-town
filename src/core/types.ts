export type StatKey =
  | 'dmg'
  | 'def'
  | 'hp'
  | 'mp'
  | 'hit'
  | 'crit'
  | 'dodge'
  | 'magic'
  | 'move';

export type Stats = Record<StatKey, number>;

export const ZERO_STATS: Stats = {
  dmg: 0, def: 0, hp: 0, mp: 0, hit: 0, crit: 0, dodge: 0, magic: 0, move: 0,
};

export type Slot = 'mainHand' | 'offHand' | 'chest' | 'legs' | 'feet' | 'hands';

export const SLOTS: readonly Slot[] = ['mainHand', 'offHand', 'chest', 'legs', 'feet', 'hands'];

export const SLOT_LABELS: Record<Slot, string> = {
  mainHand: 'Main Hand',
  offHand: 'Off-Hand',
  chest: 'Chest',
  legs: 'Legs',
  feet: 'Feet',
  hands: 'Hands',
};

/**
 * Gear tiers, plus Artifacts (boss-chest treasures with no stats, worth a fortune at the fountain)
 * and Uniques (one-off named gear, the reward for a puzzle floor).
 */
export type Rarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'artifact' | 'unique';
/** The tiers gear rolls from. Artifacts never roll this way; they come only from boss chests. */
export const RARITIES: readonly Rarity[] = ['common', 'uncommon', 'rare', 'epic', 'legendary'];
export const ALL_RARITIES: readonly Rarity[] = [...RARITIES, 'artifact', 'unique'];

export type Element = 'fire' | 'lightning' | 'frost';

export type ItemEffect =
  | { kind: 'elementalDamage'; element: Element; amount: number }
  | { kind: 'healOnKill'; chance: number; amount: number }
  | { kind: 'manaOnFloorEntrance'; amount: number }
  /** Heal this share of the damage you deal. */
  | { kind: 'lifesteal'; pct: number }
  /** Enemies that hit you in melee take this share back. */
  | { kind: 'thorns'; pct: number }
  /** +1 Move. */
  | { kind: 'extraMove'; amount: number }
  /** Critical hits deal this much more (on top of double). */
  | { kind: 'critDamage'; pct: number }
  /** Ability cooldowns are this many turns shorter. */
  | { kind: 'cooldownCut'; amount: number }
  /** Legendary: your first hit on each floor stuns. */
  | { kind: 'firstHitStun' }
  /** Legendary: once per floor, a killing blow leaves you at 1 HP. */
  | { kind: 'lastStand' }
  // Unique-only signature effects (never rolled on random gear).
  /** See this many more tiles on dark floors. */
  | { kind: 'darkSight'; amount: number }
  /** Spot traps within 2 tiles, as a lumen does. */
  | { kind: 'trapSense' }
  /** Hits on a stunned foe deal this share more. */
  | { kind: 'stunnedBonus'; pct: number }
  /** Hits on elites and vault guardians deal this share more. */
  | { kind: 'eliteBonus'; pct: number }
  /** Hits on bosses deal this share more. */
  | { kind: 'bossBonus'; pct: number }
  /** With 2 or more foes beside you, your hits deal this share more. */
  | { kind: 'crowdBonus'; pct: number }
  /** Ranged attackers take this share of their hit back. */
  | { kind: 'rangedReflect'; pct: number }
  /** Recover this share of max HP at the start of each of your turns. */
  | { kind: 'regen'; pct: number }
  /** Recover this share more HP and MP on the stairs between floors. */
  | { kind: 'landingRest'; pct: number }
  /** Shrine blessings you take are this share stronger. */
  | { kind: 'blessingBoost'; pct: number }
  /** Snares can't catch you. */
  | { kind: 'snareProof' }
  /** The first hit that lands on you each floor does nothing. */
  | { kind: 'firstHitWard' };

export interface Item {
  id: string;
  name: string;
  slot: Slot;
  /** Weapon family, for main-hand items. Ranged weapons let basic attacks reach further. */
  weaponKind?: 'blade' | 'mace' | 'bow' | 'wand' | 'shield' | 'focus';
  floor: number;
  value: number;
  rarity: Rarity;
  stats: Partial<Stats>;
  effects: ItemEffect[];
  /** Improved once at a blacksmith. */
  improved?: boolean;
  /** For Unique items: which one of the hand-written Uniques this is. Each is found once per game. */
  uniqueId?: string;
}

export const INVENTORY_SLOTS = 16;
