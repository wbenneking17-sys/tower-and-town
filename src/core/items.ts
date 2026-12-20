import { Rng } from './rng';
import type { Curse, CursePenalty, Item, ItemEffect, Rarity, SetId, SetTweak, Slot, Stats } from './types';
import { ALL_RARITIES, RARITIES } from './types';

/** Stat strength by rarity. */
export const RARITY_POWER: Record<Rarity, number> = { common: 1, uncommon: 1.12, rare: 1.25, epic: 1.4, legendary: 1.6, artifact: 0, unique: 1.25, set: 1.8, cursed: 3.2 };
/** Fountain Value by rarity. */
export const RARITY_VALUE: Record<Rarity, number> = { common: 1, uncommon: 1.15, rare: 1.3, epic: 1.6, legendary: 2.2, artifact: 1, unique: 6.5, set: 5, cursed: 4 };
export const RARITY_LABEL: Record<Rarity, string> = { common: 'Common', uncommon: 'Uncommon', rare: 'Rare', epic: 'Epic', legendary: 'Legendary', artifact: 'Artifact', unique: 'Unique', set: 'Set', cursed: 'Cursed' };

/** Older saves called common gear "normal". */
export function rarityOf(item: { rarity?: string }): Rarity {
  return (ALL_RARITIES as readonly string[]).includes(item.rarity ?? '') ? (item.rarity as Rarity) : 'common';
}

/** Drop odds by floor: 70/20/8/1.8/0.2 at the bottom, tilting upward every 10 floors. */
export function rarityWeights(floor: number): Record<Rarity, number> {
  const t = Math.min(5, Math.floor(floor / 10));
  return { common: 70 - 2 * t, uncommon: 20 + t, rare: 8 + 0.7 * t, epic: 1.8 + 0.25 * t, legendary: 0.2 + 0.05 * t, artifact: 0, unique: 0, set: 0, cursed: 0 };
}

/** Rolls a rarity. `better` is the chance to step one tier up (chests, elites, vaults); `min` is a floor on the result. */
export function rollRarity(floor: number, rng: Rng, opts: { better?: number; min?: Rarity } = {}): Rarity {
  const w = rarityWeights(floor);
  const total = RARITIES.reduce((n, k) => n + w[k], 0);
  let x = rng.next() * total;
  let i = 0;
  for (; i < RARITIES.length - 1; i++) { x -= w[RARITIES[i]]; if (x <= 0) break; }
  if (opts.better && i < RARITIES.length - 1 && rng.chance(opts.better)) i++;
  if (opts.min) i = Math.max(i, RARITIES.indexOf(opts.min));
  return RARITIES[i];
}

/** Gear power grows steadily per floor, then about 10% per floor after floor 50. */
export function floorScale(floor: number): number {
  return floor <= 50 ? floor : 50 * Math.pow(1.1, floor - 50);
}

/** Item Value: about 5 x origin floor, minimum 8, rare x1.3. */
export function itemValue(floor: number, rarity: Rarity, rng?: Rng): number {
  let v = Math.max(8, 5 * floorScale(floor));
  v *= RARITY_VALUE[rarity] ?? 1;
  if (rng) v = rng.vary(v, 0.1);
  return Math.max(1, Math.round(v));
}

const PREFIXES = [
  'Ashen', 'Brindled', 'Copper', 'Dusky', 'Ember', 'Fernwoven', 'Gilded', 'Hollow', 'Ironbark',
  'Juniper', 'Knotted', 'Lantern', 'Mossy', 'Nightglass', 'Oaken', 'Pale', 'Quartz', 'Rusted',
  'Saltwind', 'Thistle', 'Umber', 'Vesper', 'Willow', 'Yarrow',
];

const RARE_SUFFIXES = [
  'of the Long Climb', 'of Quiet Steps', 'of the Ninth Bell', 'of Small Mercies',
  'of the Lantern Road', 'of Stubborn Roots', 'of Far Windows',
];

interface Base {
  slot: Slot;
  noun: string;
  weaponKind?: Item['weaponKind'];
}

const EPIC_PREFIXES = ['Storm-touched', 'Starbound', 'Oathsworn', 'Hallowed', 'Duskforged', 'Moonlit'];
const LEGEND_A = ['Thorn', 'Ash', 'Sky', 'Hollow', 'Bright', 'Grave', 'Lark', 'Ember', 'Frost', 'Wyrd', 'Dawn', 'Stone'];
const LEGEND_B = ['wake', 'fall', 'song', 'mourn', 'ward', 'heart', 'spire', 'call', 'brand', 'root', 'veil', 'reach'];

const BASES: Base[] = [
  { slot: 'mainHand', noun: 'Blade', weaponKind: 'blade' },
  { slot: 'mainHand', noun: 'Cudgel', weaponKind: 'mace' },
  { slot: 'mainHand', noun: 'Longbow', weaponKind: 'bow' },
  { slot: 'mainHand', noun: 'Wand', weaponKind: 'wand' },
  { slot: 'offHand', noun: 'Buckler', weaponKind: 'shield' },
  { slot: 'offHand', noun: 'Lens', weaponKind: 'focus' },
  { slot: 'chest', noun: 'Jerkin' },
  { slot: 'chest', noun: 'Coat' },
  { slot: 'legs', noun: 'Breeches' },
  { slot: 'legs', noun: 'Greaves' },
  { slot: 'feet', noun: 'Boots' },
  { slot: 'feet', noun: 'Treads' },
  { slot: 'hands', noun: 'Gloves' },
  { slot: 'hands', noun: 'Grips' },
];

const ARMOR_WEIGHT: Partial<Record<Slot, number>> = { chest: 1.1, legs: 1.0, feet: 0.85, hands: 0.9 };

export function newItemId(rng: Rng): string {
  return `it-${rng.int(0, 0x7fffffff).toString(36)}${rng.int(0, 0x7fffffff).toString(36)}`;
}

/** Rolls one special effect. Higher tiers open stronger kinds; `strong` boosts the amount. */
function rollEffect(f: number, rng: Rng, rarity: Rarity, strong: boolean, taken: Set<string>): ItemEffect | null {
  const tier = RARITIES.includes(rarity) ? RARITIES.indexOf(rarity) : RARITIES.length - 1;
  const k = strong ? 1.5 : 1;
  const kinds = ['elementalDamage', 'healOnKill', 'manaOnFloorEntrance'];
  if (tier >= 1) kinds.push('lifesteal', 'thorns', 'critDamage');
  if (tier >= 2) kinds.push('extraMove', 'cooldownCut');
  const open = kinds.filter((x) => !taken.has(x));
  if (!open.length) return null;
  const kind = rng.pick(open);
  taken.add(kind);
  switch (kind) {
    case 'elementalDamage': return { kind, element: rng.pick(['fire', 'lightning', 'frost'] as const), amount: Math.max(1, Math.round((2 + f * 0.4) * k)) };
    case 'healOnKill': return { kind, chance: rng.pick([0.1, 0.25]) * (strong ? 1.4 : 1), amount: Math.max(1, Math.round((1 + f / 10) * k)) };
    case 'manaOnFloorEntrance': return { kind, amount: Math.max(2, Math.round((3 + f / 8) * k)) };
    case 'lifesteal': return { kind, pct: strong ? 0.08 : 0.05 };
    case 'thorns': return { kind, pct: strong ? 0.25 : 0.15 };
    case 'critDamage': return { kind, pct: strong ? 0.5 : 0.3 };
    case 'extraMove': return { kind, amount: 1 };
    default: return { kind: 'cooldownCut', amount: 1 };
  }
}

/** Rolls an original, procedurally named item from a given floor. */
export function generateItem(floor: number, rng: Rng, opts: { rarity?: Rarity; slot?: Slot; weaponKind?: Item['weaponKind']; better?: number; min?: Rarity } = {}): Item {
  const rarity: Rarity = opts.rarity ?? rollRarity(floor, rng, { better: opts.better, min: opts.min });
  const candidates = opts.slot || opts.weaponKind ? BASES.filter((b) => (!opts.slot || b.slot === opts.slot) && (!opts.weaponKind || b.weaponKind === opts.weaponKind)) : BASES;
  const base = rng.pick(candidates);
  const f = floorScale(floor);
  const boost = RARITY_POWER[rarity];
  const r = (v: number) => Math.max(1, Math.round(rng.vary(v * boost, 0.15)));
  const stats: Partial<Stats> = {};

  if (base.slot === 'mainHand') {
    stats.dmg = r(4 + 2.1 * f);
    const edge = Math.min(1, f / 20);
    stats.hit = Math.round(rng.next() * 0.2 * edge * 100) / 100;
    stats.crit = Math.round((0.02 + rng.next() * 0.2 * edge) * 100) / 100;
    if (base.weaponKind === 'wand') stats.magic = r(5 + 0.8 * f);
    if (base.weaponKind === 'bow') stats.dmg = Math.round(stats.dmg * 0.9);
    if (rng.chance(0.4)) stats.mp = r(0.8 * f + 4);
  } else if (base.weaponKind === 'shield') {
    stats.def = r(8 + 1.9 * f);
    stats.hp = r(10 + 4 * f);
  } else if (base.weaponKind === 'focus') {
    stats.mp = r(10 + 1.2 * f);
    stats.magic = r(5 + 0.6 * f);
  } else {
    const w = ARMOR_WEIGHT[base.slot] ?? 1;
    stats.def = r((8 + 1.6 * f) * w);
    stats.hp = r((10 + 2.6 * f) * w);
    if (rng.chance(0.5)) stats.mp = r(0.8 * f + 3);
    if (rng.chance(0.5)) stats.dodge = r(0.6 * f + 2);
    if (rng.chance(0.1)) stats.move = 0.05;
  }

  const effects: ItemEffect[] = [];
  const taken = new Set<string>();
  const add = (strong: boolean) => { const e = rollEffect(f, rng, rarity, strong, taken); if (e) effects.push(e); };
  if (rarity === 'common') { if (rng.chance(0.15)) add(false); }
  else if (rarity === 'uncommon') add(false);
  else if (rarity === 'rare') add(true);
  else if (rarity !== 'set') { add(true); add(true); }
  if (rarity === 'legendary') effects.push(rng.chance(0.5) ? { kind: 'firstHitStun' } : { kind: 'lastStand' });

  const name = rarity === 'legendary'
    ? `${rng.pick(LEGEND_A)}${rng.pick(LEGEND_B)}, the ${base.noun}`
    : rarity === 'epic'
      ? `${rng.pick(EPIC_PREFIXES)} ${base.noun} ${rng.pick(RARE_SUFFIXES)}`
      : rarity === 'rare'
        ? `${base.noun} ${rng.pick(RARE_SUFFIXES)}`
        : `${rng.pick(PREFIXES)} ${base.noun}`;

  return {
    id: newItemId(rng),
    name,
    slot: base.slot,
    weaponKind: base.weaponKind,
    floor,
    value: itemValue(floor, rarity, rng),
    rarity,
    stats,
    effects,
  };
}

/** Artifacts start dropping from boss chests on this floor. */
export const ARTIFACT_FLOOR = 40;

/** Chance a boss chest holds an Artifact: 10% on floor 40, rising to 20% by floor 60. */
export function artifactChance(floor: number): number {
  if (floor < ARTIFACT_FLOOR) return 0;
  return Math.min(0.2, 0.1 + (0.1 * (floor - ARTIFACT_FLOOR)) / 20);
}

export function isArtifact(item: { rarity?: string }): boolean {
  return item.rarity === 'artifact';
}

const ARTIFACT_NOUNS = ['Reliquary', 'Effigy', 'Idol', 'Censer', 'Amphora', 'Bell', 'Lantern', 'Mask', 'Urn', 'Orrery', 'Totem', 'Crown-stone'];
const ARTIFACT_ADJ = ['Sleeping', 'Weeping', 'Gilded', 'Shattered', 'Humming', 'Last', 'Hollow', 'Patient', 'Silent', 'Burning'];

/**
 * An Artifact from a boss chest: no stats and nothing to wear, but worth about 20x normal gear
 * (2,000 to 5,000 Value on floor 40, growing with gear past that). It bears the likeness of the boss it came from.
 */
export function generateArtifact(floor: number, rng: Rng, bossName?: string): Item {
  const noun = rng.pick(ARTIFACT_NOUNS);
  const name = bossName ? `${noun} of ${bossName.replace(/^The /, 'the ')}` : `The ${rng.pick(ARTIFACT_ADJ)} ${noun}`;
  const value = Math.round(rng.int(2000, 5000) * floorScale(floor) / floorScale(ARTIFACT_FLOOR));
  return { id: newItemId(rng), name, slot: 'chest', floor, value, rarity: 'artifact', stats: {}, effects: [] };
}

// ---------------------------------------------------------------- Sets

/** Set pieces start dropping from boss chests on this floor. */
export const SET_FLOOR = 50;
/** Chance a boss chest from floor 50 holds a set piece for each hero in the party. */
export const SET_CHANCE = 0.25;
/** The five set slots. The weapon stays your own pick. */
export const SET_SLOTS: readonly Slot[] = ['offHand', 'chest', 'legs', 'feet', 'hands'];

export interface SetDef {
  id: SetId;
  name: string;
  classId: 'bulwark' | 'lumen';
  /** The off-hand piece's kind: a shield for the Bulwark, a focus for the Lumen. */
  offHand: 'shield' | 'focus';
  pieces: Record<'offHand' | 'chest' | 'legs' | 'feet' | 'hands', { name: string; tweak: SetTweak }>;
  /** The power that wakes with all five pieces worn. */
  full: SetTweak;
}

export const SETS: Record<SetId, SetDef> = {
  unbrokenGate: {
    id: 'unbrokenGate', name: 'the Unbroken Gate', classId: 'bulwark', offHand: 'shield',
    pieces: {
      offHand: { name: 'Gatewarden\'s Bulwark', tweak: 'bashAlwaysStuns' },
      chest: { name: 'Gatewarden\'s Hauberk', tweak: 'braceStronger' },
      legs: { name: 'Gatewarden\'s Greaves', tweak: 'cleaveHarder' },
      feet: { name: 'Gatewarden\'s Sabatons', tweak: 'secondWindStronger' },
      hands: { name: 'Gatewarden\'s Gauntlets', tweak: 'bashFullDefense' },
    },
    full: 'braceCoversAllies',
  },
  lanternwake: {
    id: 'lanternwake', name: 'the Lanternwake Vestments', classId: 'lumen', offHand: 'focus',
    pieces: {
      offHand: { name: 'Lanternwake Prism', tweak: 'mendReach' },
      chest: { name: 'Lanternwake Robe', tweak: 'mendStronger' },
      legs: { name: 'Lanternwake Leggings', tweak: 'lanceReach' },
      feet: { name: 'Lanternwake Slippers', tweak: 'dazzleLonger' },
      hands: { name: 'Lanternwake Gloves', tweak: 'flareWide' },
    },
    full: 'mendEveryone',
  },
};

export function setForClass(classId: string): SetDef | undefined {
  return Object.values(SETS).find((s) => s.classId === classId);
}

const TWEAK_TEXT: Record<SetTweak, string> = {
  bashAlwaysStuns: 'Shield Bash always stuns',
  braceStronger: 'Brace blocks 65% of damage (was 50%)',
  cleaveHarder: 'Cleave hits 30% harder',
  secondWindStronger: 'Second Wind restores 45% of max HP (was 30%)',
  bashFullDefense: 'Shield Bash adds your full Defense (was half)',
  braceCoversAllies: 'Brace also covers every ally next to you',
  mendReach: 'Mend reaches allies 5 tiles away (was 3)',
  mendStronger: 'Mend heals 30% more',
  lanceReach: 'Light Lance reaches 6 tiles (was 4)',
  dazzleLonger: 'Dazzle lasts 3 turns (was 2)',
  flareWide: 'Flare bursts 2 tiles wide (was 1)',
  mendEveryone: 'Mend heals every ally in reach, not just the most hurt',
};

export function describeTweak(t: SetTweak): string {
  return TWEAK_TEXT[t];
}

/**
 * A set piece for a class, about 5x the Value of normal gear from its floor and a bit stronger than legendary.
 * `have` lists the set slots the hero already owns; a missing piece is picked first.
 */
export function generateSetPiece(floor: number, rng: Rng, classId: string, have: readonly Slot[] = []): Item | null {
  const def = setForClass(classId);
  if (!def) return null;
  const missing = SET_SLOTS.filter((s) => !have.includes(s));
  const slot = rng.pick(missing.length ? missing : SET_SLOTS) as keyof SetDef['pieces'];
  const base = generateItem(floor, rng, { rarity: 'set', slot, weaponKind: slot === 'offHand' ? def.offHand : undefined });
  const piece = def.pieces[slot];
  return { ...base, name: piece.name, set: def.id, effects: [{ kind: 'setTweak', tweak: piece.tweak }] };
}

// ---------------------------------------------------------------- Cursed gear

/** Cursed gear can turn up in boss chests and vaults from this floor. */
export const CURSE_FLOOR = 20;
/** Chance a boss chest or vault from floor 20 holds a cursed item. */
export const CURSE_CHANCE = 0.05;
/** Max HP lost to a 'maxHp' curse. */
export const CURSE_HP_CUT = 0.3;

const CURSED_A = ['Hungering', 'Grasping', 'Whispering', 'Thirsting', 'Gnawing', 'Bloodbound', 'Mourning', 'Unquiet'];
const CURSED_B = ['of Ill Bargains', 'of the Hollow Oath', 'of Long Debts', 'of the Leech-King', 'of Bitter Gifts', 'of the Drowned Bell'];

const PENALTY_TEXT: Record<CursePenalty, string> = {
  maxHp: `Max HP -${Math.round(CURSE_HP_CUT * 100)}%`,
  noPotions: 'You can\'t drink potions',
  slimeDrain: 'The slime drains you twice as fast',
};

export function describePenalty(p: CursePenalty): string {
  return PENALTY_TEXT[p];
}

export function describeCurseGoal(c: Curse): string {
  const what = c.goal === 'bosses' ? 'defeat' : 'clear';
  const noun = c.goal === 'bosses' ? 'bosses' : 'floors';
  return `${what} ${c.need} ${noun} with it on (${Math.min(c.progress, c.need)}/${c.need} so far)`;
}

/** Still locked on: the goal isn't met yet. */
export function isLocked(item: Item | undefined): boolean {
  return !!item?.curse && item.curse.progress < item.curse.need;
}

/**
 * A cursed item: about twice legendary's stats, two strong effects and a legendary one, paid for with a
 * heavy penalty. It won't come off until 10 bosses fall or 15 floors are cleared with it on.
 */
export function generateCursed(floor: number, rng: Rng): Item {
  const base = generateItem(floor, rng, { rarity: 'cursed' });
  const noun = base.name.split(' ').pop() ?? 'Relic';
  const curse: Curse = rng.chance(0.5)
    ? { goal: 'bosses', need: 10, progress: 0, penalty: rng.pick(['maxHp', 'noPotions', 'slimeDrain'] as const) }
    : { goal: 'floors', need: 15, progress: 0, penalty: rng.pick(['maxHp', 'noPotions', 'slimeDrain'] as const) };
  const effects: ItemEffect[] = [...base.effects, rng.chance(0.5) ? { kind: 'firstHitStun' } : { kind: 'lastStand' }];
  return { ...base, name: `${rng.pick(CURSED_A)} ${noun} ${rng.pick(CURSED_B)}`, effects, curse };
}

export function describeEffect(e: ItemEffect): string {
  switch (e.kind) {
    case 'elementalDamage':
      return `+${e.amount} ${e.element} damage to all attacks`;
    case 'healOnKill':
      return `${Math.round(e.chance * 100)}% chance to heal ${e.amount} HP on kill`;
    case 'manaOnFloorEntrance':
      return `+${e.amount} Mana on floor entrance`;
    case 'lifesteal':
      return `Heal ${Math.round(e.pct * 100)}% of the damage you deal`;
    case 'thorns':
      return `Melee attackers take ${Math.round(e.pct * 100)}% of their hit back`;
    case 'extraMove':
      return `+${e.amount} Move`;
    case 'critDamage':
      return `Critical hits deal ${Math.round(e.pct * 100)}% more`;
    case 'cooldownCut':
      return `Ability cooldowns ${e.amount} turn shorter`;
    case 'firstHitStun':
      return 'Legendary: your first hit on each floor stuns';
    case 'lastStand':
      return 'Legendary: once per floor, a killing blow leaves you at 1 HP';
    case 'darkSight':
      return `See ${e.amount} more tiles on dark floors`;
    case 'trapSense':
      return 'Spot traps within 2 tiles';
    case 'stunnedBonus':
      return `Hits on stunned foes deal ${Math.round(e.pct * 100)}% more`;
    case 'eliteBonus':
      return `Hits on elites deal ${Math.round(e.pct * 100)}% more`;
    case 'bossBonus':
      return `Hits on bosses deal ${Math.round(e.pct * 100)}% more`;
    case 'crowdBonus':
      return `With 2+ foes beside you, your hits deal ${Math.round(e.pct * 100)}% more`;
    case 'rangedReflect':
      return `Ranged attackers take ${Math.round(e.pct * 100)}% of their hit back`;
    case 'regen':
      return `Recover ${Math.round(e.pct * 100)}% max HP each turn`;
    case 'landingRest':
      return `Recover ${Math.round(e.pct * 100)}% more HP and MP on the stairs`;
    case 'blessingBoost':
      return `Shrine blessings are ${Math.round(e.pct * 100)}% stronger`;
    case 'snareProof':
      return "Snares can't catch you";
    case 'firstHitWard':
      return 'The first hit on you each floor does nothing';
    case 'setTweak':
      return describeTweak(e.tweak);
  }
}

export function isRangedWeapon(item: Item | undefined): boolean {
  return item?.weaponKind === 'bow' || item?.weaponKind === 'wand';
}
