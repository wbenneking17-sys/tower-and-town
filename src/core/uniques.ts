import { generateItem } from './items';
import type { Rng } from './rng';
import type { Item, ItemEffect, Slot } from './types';

/**
 * Uniques: hand-written, named gear, the reward for solving a puzzle floor. Each can be found
 * once per game. Stats are about Rare strength for the floor where it's found (so they don't
 * shift balance); what sets them apart is a signature effect random gear never rolls, and a
 * Value about five times a Rare's.
 */
export interface UniqueDef {
  id: string;
  name: string;
  slot: Slot;
  weaponKind?: Item['weaponKind'];
  effects: ItemEffect[];
  /** A line of flavour for the tooltip. */
  lore: string;
}

export const UNIQUES: readonly UniqueDef[] = [
  { id: 'lamplighterCoat', name: "The Lamplighter's Coat", slot: 'chest', effects: [{ kind: 'darkSight', amount: 2 }, { kind: 'trapSense' }], lore: 'Still smells faintly of lamp oil.' },
  { id: 'bellringerGauntlets', name: "Bellringer's Gauntlets", slot: 'hands', effects: [{ kind: 'stunnedBonus', pct: 0.5 }], lore: 'The knuckles are worn smooth from striking bronze.' },
  { id: 'pilgrimSandals', name: "The Pilgrim's Sandals", slot: 'feet', effects: [{ kind: 'landingRest', pct: 0.2 }], lore: 'Every stair feels like the last one.' },
  { id: 'vaultbreaker', name: 'The Vaultbreaker', slot: 'mainHand', weaponKind: 'mace', effects: [{ kind: 'eliteBonus', pct: 0.4 }], lore: 'Made to open what was meant to stay shut.' },
  { id: 'swarmcutter', name: 'Swarmcutter', slot: 'mainHand', weaponKind: 'blade', effects: [{ kind: 'crowdBonus', pct: 0.3 }], lore: 'It hums louder the more there are.' },
  { id: 'mirrorBuckler', name: 'The Mirror Buckler', slot: 'offHand', weaponKind: 'shield', effects: [{ kind: 'rangedReflect', pct: 0.5 }], lore: 'You can see the archer in it, wincing.' },
  { id: 'rootwovenLeggings', name: 'Rootwoven Leggings', slot: 'legs', effects: [{ kind: 'regen', pct: 0.03 }], lore: 'Tiny green shoots keep growing from the seams.' },
  { id: 'shrinekeeperWand', name: "The Shrinekeeper's Wand", slot: 'mainHand', weaponKind: 'wand', effects: [{ kind: 'blessingBoost', pct: 0.5 }], lore: 'Shrines glow a little brighter when it is near.' },
  { id: 'wardenslayer', name: 'Wardenslayer', slot: 'mainHand', weaponKind: 'bow', effects: [{ kind: 'bossBonus', pct: 0.2 }], lore: 'Strung with a bell-rope from the first floor.' },
  { id: 'maskmakerLens', name: "The Maskmaker's Lens", slot: 'offHand', weaponKind: 'focus', effects: [{ kind: 'darkSight', amount: 1 }, { kind: 'stunnedBonus', pct: 0.25 }], lore: 'Through it, every face looks like a mask.' },
  { id: 'stillwaterMail', name: 'Stillwater Mail', slot: 'chest', effects: [{ kind: 'firstHitWard' }], lore: 'The first blow always seems to slide off.' },
  { id: 'puzzlewrightBoots', name: "The Puzzlewright's Boots", slot: 'feet', effects: [{ kind: 'snareProof' }, { kind: 'trapSense' }], lore: 'The soles are covered in tiny diagrams.' },
];

export function uniqueDef(id: string | undefined): UniqueDef | undefined {
  return UNIQUES.find((u) => u.id === id);
}

/** Uniques not yet found this game. */
export function uniquesLeft(found: readonly string[]): UniqueDef[] {
  return UNIQUES.filter((u) => !found.includes(u.id));
}

/** Makes a Unique for the floor it's found on: Rare-strength stats in its slot, its own name and effects, five times a Rare's Value. */
export function makeUnique(def: UniqueDef, floor: number, rng: Rng): Item {
  const base = generateItem(floor, rng, { rarity: 'unique', slot: def.slot, weaponKind: def.weaponKind });
  return { ...base, name: def.name, weaponKind: def.weaponKind ?? base.weaponKind, effects: def.effects.map((e) => ({ ...e })), uniqueId: def.id };
}
