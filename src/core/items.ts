import { Rng } from './rng';
import type { Item, ItemEffect, Rarity, Slot, Stats } from './types';

/** Gear power grows steadily per floor, then about 10% per floor after floor 50. */
export function floorScale(floor: number): number {
  return floor <= 50 ? floor : 50 * Math.pow(1.1, floor - 50);
}

/** Item Value: about 5 x origin floor, minimum 8, rare x1.3. */
export function itemValue(floor: number, rarity: Rarity, rng?: Rng): number {
  let v = Math.max(8, 5 * floorScale(floor));
  if (rarity === 'rare') v *= 1.3;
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

function rollEffect(f: number, rng: Rng): ItemEffect {
  const roll = rng.int(0, 2);
  if (roll === 0) {
    return { kind: 'elementalDamage', element: rng.pick(['fire', 'lightning', 'frost'] as const), amount: Math.max(1, Math.round(2 + f * 0.4)) };
  }
  if (roll === 1) return { kind: 'healOnKill', chance: rng.pick([0.1, 0.25]), amount: Math.max(1, Math.round(1 + f / 10)) };
  return { kind: 'manaOnFloorEntrance', amount: Math.max(2, Math.round(3 + f / 8)) };
}

/** Rolls an original, procedurally named item from a given floor. */
export function generateItem(floor: number, rng: Rng, opts: { rarity?: Rarity; slot?: Slot } = {}): Item {
  const rarity: Rarity = opts.rarity ?? (rng.chance(0.12) ? 'rare' : 'normal');
  const candidates = opts.slot ? BASES.filter((b) => b.slot === opts.slot) : BASES;
  const base = rng.pick(candidates);
  const f = floorScale(floor);
  const boost = rarity === 'rare' ? 1.25 : 1;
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
  if (rarity === 'rare' || rng.chance(0.15)) effects.push(rollEffect(f, rng));

  const name = rarity === 'rare'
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

export function describeEffect(e: ItemEffect): string {
  switch (e.kind) {
    case 'elementalDamage':
      return `+${e.amount} ${e.element} damage to all attacks`;
    case 'healOnKill':
      return `${Math.round(e.chance * 100)}% chance to heal ${e.amount} HP on kill`;
    case 'manaOnFloorEntrance':
      return `+${e.amount} Mana on floor entrance`;
  }
}

export function isRangedWeapon(item: Item | undefined): boolean {
  return item?.weaponKind === 'bow' || item?.weaponKind === 'wand';
}
