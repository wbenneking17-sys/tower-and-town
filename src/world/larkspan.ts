import { addToInventory, equip, newHero } from '../core/hero';
import type { HeroClassId } from '../core/hero';
import { generateItem } from '../core/items';
import type { Rng } from '../core/rng';
import { SLOTS } from '../core/types';
import type { JobId } from './jobs';
import { DAYS_PER_YEAR, rollProficiency } from './people';
import type { Gender, Person, Personality } from './people';

/** Larkspan Ford: a misty river crossing in chalk hills. Eels and flax. */
export const LARKSPAN = {
  name: 'Larkspan Ford',
  theme: 'A shallow, reedy river ford in rolling chalk downs, often misty. Eels from the weirs, flax on the hills.',
  /** Buildings standing at the start (town level 1). */
  start: ['houses', 'inn', 'eelWeirs', 'flaxField', 'palisade'],
  /** Mandatory buildings each town level brings. */
  mandatory: { 2: ['townHall'], 3: ['well'], 4: ['market'] } as Record<number, string[]>,
  /** Notes on what else each level changes (looks only). */
  looks: {
    2: 'More houses go up and the paths are graveled.',
    3: 'The palisade\'s gaps start to close.',
    4: 'Cobbles appear around the fountain.',
    5: 'The palisade becomes a stone wall.',
  } as Record<number, string>,
  townPool: ['eelSmokehouse', 'rettingPond', 'ferryLanding', 'herbalistGarden', 'watermill', 'linenWeavery', 'chalkQuarry', 'goatPens', 'beehives', 'greatWatermill', 'linenHall'],
  generalPool: ['stables', 'blacksmith', 'armory', 'bathhouse', 'library', 'alchemist', 'arcaneStudy'],
  /** The mayor's choice at level 5. Later choices draw two rare buildings from the pools. */
  choice5: ['greatWatermill', 'linenHall'],
  ingredients: ['smoked eel', 'flaxseed', 'watercress', 'chalk-spring water'],
};

interface PersonSeed {
  id: string;
  name: string;
  gender: Gender;
  years: number;
  job: JobId | null;
  workplace: string | null;
  role: Person['role'];
  personality: Personality;
  proficiency: Partial<Record<JobId, number>>;
  coins: number;
  mood: number;
  ageLimit: number;
  wish: string;
  secret: string;
  hero?: { classId: HeroClassId; level: number };
  /** A hero who stays home on guard instead of climbing. */
  assignment?: 'climb' | 'rest' | 'guard';
  /** A child's parents, by id. */
  parents?: string[];
}

const P = (warmth: number, courage: number, greed: number, curiosity: number, pride: number, diligence: number): Personality =>
  ({ warmth, courage, greed, curiosity, pride, diligence });

export const LARKSPAN_PEOPLE: PersonSeed[] = [
  {
    id: 'brannoc', name: 'Brannoc Tull', gender: 'm', years: 38, job: 'hero', workplace: null, role: 'hero',
    personality: P(0.45, 0.8, 0.2, 0.3, 0.6, 0.85), proficiency: { hero: 0.7, guard: 0.8, captain: 0.75 },
    coins: 40, mood: 45, ageLimit: 52, hero: { classId: 'bulwark', level: 10 },
    wish: 'wants someone to share the climbing with before it breaks him',
    secret: 'counts the grey in his beard every morning and fears his age limit',
  },
  {
    id: 'maud', name: 'Maud Penlow', gender: 'f', years: 71, job: null, workplace: null, role: 'bygone',
    personality: P(0.3, 0.7, 0.3, 0.4, 0.9, 0.7), proficiency: { mayor: 0.72, clerk: 0.6, trainer: 0.8 },
    coins: 60, mood: 35, ageLimit: 60, hero: { classId: 'lumen', level: 22 },
    wish: 'wants the town hall back, and says so to anyone who will listen',
    secret: 'was mayor until the town slipped and the hall simply vanished',
  },
  {
    id: 'isel', name: 'Isel Varga', gender: 'f', years: 44, job: 'innkeeper', workplace: 'inn', role: 'bygone',
    personality: P(0.85, 0.4, 0.35, 0.6, 0.4, 0.6), proficiency: { innkeeper: 0.55, cook: 0.18, clerk: 0.9, mayor: 0.85, steward: 0.88 },
    coins: 35, mood: 60, ageLimit: 40, hero: { classId: 'lumen', level: 12 },
    wish: 'wants the inn full every night, the way it was before she stopped climbing',
    secret: 'is a poor cook but keeps immaculate books',
  },
  {
    id: 'cobb', name: 'Cobb Ferrant', gender: 'm', years: 33, job: 'weirKeeper', workplace: 'eelWeirs', role: 'townsfolk',
    personality: P(0.5, 0.35, 0.3, 0.2, 0.3, 0.75), proficiency: { weirKeeper: 0.72, smoker: 0.82, netMender: 0.6 },
    coins: 18, mood: 55, ageLimit: 0,
    wish: 'wants a smokehouse so the eels keep through winter',
    secret: 'leaves a bit of bread at the ford every dawn, for luck',
  },
  {
    id: 'nell', name: 'Nell Ferrant', gender: 'f', years: 31, job: 'flaxFarmer', workplace: 'flaxField', role: 'townsfolk',
    personality: P(0.7, 0.5, 0.25, 0.4, 0.35, 0.8), proficiency: { flaxFarmer: 0.76, weaver: 0.7, fieldBoss: 0.65 },
    coins: 20, mood: 58, ageLimit: 0,
    wish: 'wants the houses to feel less empty, and Pip to have friends',
    secret: 'has been sewing small clothes in the evenings',
  },
  {
    id: 'sefa', name: 'Sefa Lunn', gender: 'f', years: 26, job: 'flaxFarmer', workplace: 'flaxField', role: 'townsfolk',
    personality: P(0.45, 0.3, 0.15, 0.95, 0.2, 0.5), proficiency: { flaxFarmer: 0.32, herbalist: 0.8, researcher: 0.96, librarian: 0.7 },
    coins: 12, mood: 50, ageLimit: 0,
    wish: 'wants to know why some herbs by the ford glow at night',
    secret: 'has a notebook full of patterns she sees in the tower\'s light',
  },
  {
    id: 'dace', name: 'Dace Morrow', gender: 'm', years: 17, job: 'guard', workplace: 'palisade', role: 'townsfolk',
    personality: P(0.55, 0.95, 0.3, 0.6, 0.65, 0.4), proficiency: { guard: 0.5, hero: 0.88, trainer: 0.3 },
    coins: 8, mood: 62, ageLimit: 0,
    wish: 'wants to be a hero more than anything',
    secret: 'practises with a rusty spear at night when he thinks no one sees',
  },
  {
    id: 'hollis', name: 'Hollis Brack', gender: 'm', years: 50, job: 'guard', workplace: 'palisade', role: 'townsfolk',
    personality: P(0.4, 0.55, 0.3, 0.3, 0.6, 0.8), proficiency: { clerk: 0.6, smith: 0.78, quarrier: 0.65, guard: 0.55 },
    coins: 25, mood: 42, ageLimit: 0,
    wish: 'wants his clerk work back; he took up a spear at the gate when the hall vanished',
    secret: 'has been mending Isel\'s shutters for free, every week',
  },
  {
    id: 'garrow', name: 'Garrow Hale', gender: 'm', years: 46, job: 'hero', workplace: null, role: 'hero',
    personality: P(0.5, 0.6, 0.2, 0.25, 0.55, 0.9), proficiency: { hero: 0.6, guard: 0.85, captain: 0.82, trainer: 0.7 },
    coins: 70, mood: 48, ageLimit: 50, hero: { classId: 'bulwark', level: 18 }, assignment: 'guard',
    wish: 'wants a hero strong enough to take over the gate so he can rest',
    secret: 'stopped climbing after a floor he will not talk about',
  },
  {
    id: 'wynn', name: 'Wynn Corley', gender: 'f', years: 24, job: 'guard', workplace: 'palisade', role: 'townsfolk',
    personality: P(0.6, 0.7, 0.25, 0.45, 0.4, 0.65), proficiency: { guard: 0.62, trainer: 0.4, stablehand: 0.6 },
    coins: 10, mood: 55, ageLimit: 0,
    wish: 'wants Garrow to teach her properly, not just shout at her',
    secret: 'came to Larkspan Ford running from a debt in another town',
  },
  {
    id: 'pip', name: 'Pip Ferrant', gender: 'm', years: 9, job: null, workplace: null, role: 'townsfolk',
    personality: P(0.65, 0.5, 0.25, 0.7, 0.3, 0.6), proficiency: { weirKeeper: 0.4, flaxFarmer: 0.4 }, parents: ['cobb', 'nell'],
    coins: 0, mood: 70, ageLimit: 0,
    wish: 'wants to see inside the tower, just once',
    secret: 'has a pet eel in a bucket behind the weirs',
  },
];

/** Starting feelings between townsfolk (one-way: from -> to). */
export const LARKSPAN_FEELINGS: Array<[string, string, number]> = [
  ['hollis', 'isel', 55], ['isel', 'hollis', 45],
  ['maud', 'hollis', -25], ['hollis', 'maud', -20],
  ['cobb', 'nell', 80], ['nell', 'cobb', 80],
  ['brannoc', 'maud', 35], ['maud', 'brannoc', 40],
  ['dace', 'brannoc', 60], ['brannoc', 'dace', 25],
  ['isel', 'maud', 30], ['maud', 'isel', 20],
  ['sefa', 'nell', 35], ['nell', 'sefa', 40],
  ['isel', 'brannoc', 35], ['brannoc', 'isel', 30],
  ['dace', 'sefa', 20], ['sefa', 'dace', 10],
  ['garrow', 'brannoc', 45], ['brannoc', 'garrow', 50],
  ['wynn', 'garrow', 30], ['garrow', 'wynn', 20],
  ['dace', 'garrow', 50], ['hollis', 'wynn', 25],
  ['pip', 'cobb', 75], ['pip', 'nell', 80], ['cobb', 'pip', 85], ['nell', 'pip', 90],
  ['pip', 'dace', 40],
];

export const LARKSPAN_BONDS: Array<[string, string, 'spouse' | 'courting']> = [
  ['cobb', 'nell', 'spouse'],
  ['hollis', 'isel', 'courting'],
];

function geared(classId: HeroClassId, name: string, level: number, rng: Rng) {
  const hero = newHero(name, classId);
  hero.highestCleared = level;
  hero.inventory = [];
  for (const slot of SLOTS) {
    let item = generateItem(Math.max(1, level - rng.int(0, 2)), rng, { slot });
    for (let g = 0; g < 40; g++) {
      const want = slot === 'mainHand' ? (classId === 'lumen' ? 'wand' : 'blade') : slot === 'offHand' ? (classId === 'lumen' ? 'focus' : 'shield') : undefined;
      if (!want || item.weaponKind === want) break;
      item = generateItem(Math.max(1, level - 1), rng, { slot });
    }
    addToInventory(hero, item);
    equip(hero, item.id);
  }
  hero.inventory = [];
  return hero;
}

export function makeLarkspanPeople(rng: Rng): Person[] {
  const people: Person[] = LARKSPAN_PEOPLE.map((s) => ({
    id: s.id, name: s.name, gender: s.gender, age: s.years * DAYS_PER_YEAR + rng.int(0, 300),
    role: s.role, job: s.job, workplace: s.workplace, personality: s.personality,
    proficiency: rollProficiency(rng, s.proficiency), coins: s.coins, mood: s.mood,
    hero: s.hero ? geared(s.hero.classId, s.name, s.hero.level, rng) : undefined,
    ageLimit: s.ageLimit, feelings: {}, bonds: {}, outOfWorkDays: s.job || s.role !== 'townsfolk' ? 0 : 3,
    assignment: s.assignment ?? (s.role === 'hero' ? 'climb' : 'rest'), ...(s.assignment ? { assignmentSet: true } : {}),
    ...(s.parents ? { parents: s.parents } : {}), isPlayer: false, wish: s.wish, secret: s.secret, lastTalkDay: -1,
  }));
  const byId = new Map(people.map((p) => [p.id, p]));
  for (const [a, b, v] of LARKSPAN_FEELINGS) byId.get(a)!.feelings[b] = v;
  for (const [a, b, k] of LARKSPAN_BONDS) {
    byId.get(a)!.bonds[b] = k;
    byId.get(b)!.bonds[a] = k;
  }
  return people;
}
