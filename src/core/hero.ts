import { isRangedWeapon } from './items';
import type { Item, Slot, Stats } from './types';
import { INVENTORY_SLOTS, SLOTS, ZERO_STATS } from './types';

export type HeroClassId = 'bulwark' | 'lumen';

export type AbilityTarget = 'self' | 'enemy' | 'tile';

export interface AbilityDef {
  id: string;
  name: string;
  path: string;
  target: AbilityTarget;
  range: number;
  mana: number;
  /** Turns before it can be used again. 0 means every turn. */
  cooldown: number;
  oncePerFloor?: boolean;
  description: string;
}

export interface HeroClassDef {
  id: HeroClassId;
  name: string;
  blurb: string;
  paths: string[];
  abilities: AbilityDef[];
}

export const CLASSES: Record<HeroClassId, HeroClassDef> = {
  bulwark: {
    id: 'bulwark',
    name: 'Bulwark',
    blurb: 'A sturdy melee fighter who shrugs off hits and bashes foes senseless.',
    paths: ['Guard', 'Endure'],
    abilities: [
      { id: 'shieldBash', name: 'Shield Bash', path: 'Guard', target: 'enemy', range: 1, mana: 6, cooldown: 2,
        description: 'Deal weapon damage + half your Defense. 60% chance to stun for 1 turn.' },
      { id: 'brace', name: 'Brace', path: 'Guard', target: 'self', range: 0, mana: 5, cooldown: 4,
        description: 'Take 50% less damage until your next turn.' },
      { id: 'cleave', name: 'Cleave', path: 'Endure', target: 'self', range: 0, mana: 8, cooldown: 2,
        description: 'Hit every adjacent enemy for weapon damage.' },
      { id: 'secondWind', name: 'Second Wind', path: 'Endure', target: 'self', range: 0, mana: 0, cooldown: 0, oncePerFloor: true,
        description: 'Restore 30% of your max HP. Once per floor.' },
    ],
  },
  lumen: {
    id: 'lumen',
    name: 'Lumen',
    blurb: 'A ranged caster who bends light into lances, blinds foes and mends wounds.',
    paths: ['Radiance', 'Mending'],
    abilities: [
      { id: 'lightLance', name: 'Light Lance', path: 'Radiance', target: 'enemy', range: 4, mana: 6, cooldown: 2,
        description: 'Deal 75% of weapon damage + Magic Power at range 4.' },
      { id: 'dazzle', name: 'Dazzle', path: 'Radiance', target: 'enemy', range: 5, mana: 6, cooldown: 3,
        description: 'Target moves 2 fewer tiles and has half Hit Chance for 2 turns.' },
      { id: 'mend', name: 'Mend', path: 'Mending', target: 'self', range: 0, mana: 10, cooldown: 3,
        description: 'Heal the most hurt ally within 3 tiles (you included) for weapon damage + Magic Power.' },
      { id: 'flare', name: 'Flare', path: 'Mending', target: 'tile', range: 5, mana: 15, cooldown: 0, oncePerFloor: true,
        description: 'Burst of light on a tile and its neighbors for 1.2x (weapon damage + Magic Power). Once per floor.' },
    ],
  },
};

export interface Hero {
  name: string;
  classId: HeroClassId;
  /** Highest floor cleared. Your level, and the highest floor of gear you can wear. */
  highestCleared: number;
  equipment: Partial<Record<Slot, Item>>;
  inventory: Item[];
  coins: number;
  /** Potions bought from an alchemist, drunk in the tower (at most 3 in all). */
  potions?: { heal: number; mana: number };
  /** Extra bag slots from a pack horse while climbing (the stables). */
  bagExtra?: number;
}

export const MAX_POTIONS = 3;

/** How many items the bag holds right now: 16, plus a pack horse's slots while climbing. */
export function bagLimit(hero: Hero): number {
  return INVENTORY_SLOTS + (hero.bagExtra ?? 0);
}

export function heroLevel(hero: Hero): number {
  return Math.max(1, hero.highestCleared);
}

/** Base stats from level and class, before gear. A game adaptation, tuned for play. */
export function baseStats(classId: HeroClassId, level: number): Stats {
  const s: Stats = {
    ...ZERO_STATS,
    hp: 20 + 5 * level,
    dmg: Math.round(4 + 1.5 * level),
    mp: 20 + 2 * level,
    def: 2,
    dodge: 10 + 1.5 * level,
    hit: 0.85,
    crit: 0.01,
  };
  if (classId === 'bulwark') {
    s.hp = Math.round(s.hp * 1.4) + 10;
    s.def += 5;
  } else {
    s.mp = Math.round(s.mp * 1.4);
    s.magic = 2 * level;
  }
  return s;
}

export function totalStats(hero: Hero): Stats {
  const s = baseStats(hero.classId, heroLevel(hero));
  for (const slot of SLOTS) {
    const item = hero.equipment[slot];
    if (!item) continue;
    for (const [k, v] of Object.entries(item.stats)) {
      s[k as keyof Stats] += v ?? 0;
    }
    for (const e of item.effects ?? []) if (e.kind === 'extraMove') s.move += 0.1 * e.amount;
  }
  s.hit = Math.min(0.99, s.hit);
  return s;
}

/** Tiles per move. Casters are a step slower than fighters. */
export function moveTiles(stats: Stats, classId: HeroClassId = 'bulwark'): number {
  return (classId === 'lumen' ? 3 : 4) + Math.floor(stats.move * 10);
}

export function basicAttackRange(hero: Hero): number {
  return isRangedWeapon(hero.equipment.mainHand) ? 3 : 1;
}

export function canEquip(hero: Hero, item: Item): boolean {
  if (item.rarity === 'artifact') return false;
  return item.floor <= heroLevel(hero);
}

export type InvResult = { ok: true } | { ok: false; reason: string };

/** Moves an item from inventory into its slot. The old item goes back to inventory. */
export function equip(hero: Hero, itemId: string): InvResult {
  const idx = hero.inventory.findIndex((i) => i.id === itemId);
  if (idx < 0) return { ok: false, reason: 'Item is not in your bag.' };
  const item = hero.inventory[idx];
  if (item.rarity === 'artifact') return { ok: false, reason: 'Artifacts are not worn. Take them to the fountain.' };
  if (!canEquip(hero, item)) {
    return { ok: false, reason: `You need level ${item.floor} to wear this (you are level ${heroLevel(hero)}).` };
  }
  const old = hero.equipment[item.slot];
  hero.inventory.splice(idx, 1);
  hero.equipment[item.slot] = item;
  if (old) hero.inventory.push(old);
  return { ok: true };
}

export function unequip(hero: Hero, slot: Slot): InvResult {
  const item = hero.equipment[slot];
  if (!item) return { ok: false, reason: 'Nothing equipped there.' };
  if (hero.inventory.length >= bagLimit(hero)) return { ok: false, reason: 'Your bag is full.' };
  delete hero.equipment[slot];
  hero.inventory.push(item);
  return { ok: true };
}

export function addToInventory(hero: Hero, item: Item): boolean {
  if (hero.inventory.length >= bagLimit(hero)) return false;
  hero.inventory.push(item);
  return true;
}

export function discard(hero: Hero, itemId: string): InvResult {
  const idx = hero.inventory.findIndex((i) => i.id === itemId);
  if (idx < 0) return { ok: false, reason: 'Item is not in your bag.' };
  hero.inventory.splice(idx, 1);
  return { ok: true };
}

export function starterGear(classId: HeroClassId): Item[] {
  const weapon: Item = classId === 'bulwark'
    ? { id: 'starter-weapon', name: 'Worn Blade', slot: 'mainHand', weaponKind: 'blade', floor: 1, value: 8, rarity: 'common', stats: { dmg: 6, crit: 0.02 }, effects: [] }
    : { id: 'starter-weapon', name: 'Twig Wand', slot: 'mainHand', weaponKind: 'wand', floor: 1, value: 8, rarity: 'common', stats: { dmg: 5, magic: 4 }, effects: [] };
  const chest: Item = { id: 'starter-chest', name: 'Patched Tunic', slot: 'chest', floor: 1, value: 8, rarity: 'common', stats: { def: 5, hp: 8 }, effects: [] };
  const extra: Item = classId === 'bulwark'
    ? { id: 'starter-off', name: 'Plank Buckler', slot: 'offHand', weaponKind: 'shield', floor: 1, value: 8, rarity: 'common', stats: { def: 6, hp: 10 }, effects: [] }
    : { id: 'starter-off', name: 'Cloudy Lens', slot: 'offHand', weaponKind: 'focus', floor: 1, value: 8, rarity: 'common', stats: { mp: 10, magic: 4 }, effects: [] };
  return [weapon, chest, extra];
}

export function newHero(name: string, classId: HeroClassId): Hero {
  const hero: Hero = { name, classId, highestCleared: 0, equipment: {}, inventory: [], coins: 0 };
  for (const item of starterGear(classId)) hero.equipment[item.slot] = item;
  return hero;
}
