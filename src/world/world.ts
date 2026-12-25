import { smartTurn } from '../core/autoplay';
import { Battle, newTrip, tripFromSave, tripToSave } from '../core/battle';
import type { BattleSave, EnemyType, TripSave } from '../core/battle';
import type { HeroOptions, Trip } from '../core/battle';
import { CLASSES, MAX_POTIONS, bagLimit, canEquip, discard, equip, heroLevel, newHero, totalStats } from '../core/hero';
import { generateItem, isArtifact, rarityOf } from '../core/items';
import type { Hero, HeroClassId } from '../core/hero';
import { Rng } from '../core/rng';
import type { Item, Stats } from '../core/types';
import { INVENTORY_SLOTS, SLOTS } from '../core/types';
import { ageBoost, buildingDef, jobSlots, pickBuilding, RARITY_WEIGHT, rollExtraBuildings } from './buildings';
import type { Building } from './buildings';
import { rollMoment } from './events';
import type { Moment } from './events';
import { JOBS, aJob, jobName } from './jobs';
import type { JobId } from './jobs';
import { LARKSPAN, makeLarkspanPeople } from './larkspan';
import { ageStep, comeOfAge, familyMood, familyNight } from './family';
import { adjustFeeling, DAYS_PER_YEAR, feeling, isAdult, partnerOf, randomPersonality, rollProficiency, years } from './people';
import type { Assignment, Gender, Person } from './people';
import { helpReveal, talk } from './talk';
import { buildTownMap, nightGround } from './townmap';
import type { NightGround, TownMap } from './townmap';
import { crowDist, generateRegion, placeTower, slimeField, travelField } from './region';
import type { Pt, Region } from './region';

export const SAVE_VERSION = 2;
export const DAY_START = 6 * 60;
export const TOWER_CLOSES = 15 * 60;
export const DINNER = 18 * 60;
export const BEDTIME = 22 * 60;
const BLOCKS = [9 * 60, 12 * 60, 15 * 60, 18 * 60, 21 * 60];
/** Hours that pass outside while heroes are in the tower (morning to dinner). */
export const OUTSIDE_HOURS = 9;
/** Chance an NPC party solves a floor's puzzle on the way through. */
export const NPC_PUZZLE_CHANCE = 0.25;
/** A new town can't lose a level to a dry fountain in its first week. */
/** A new town's fountain: enough for ten days of level 1 upkeep with nobody climbing. */
export const START_RESERVE = 1000;

export type WorldPhase = 'town' | 'tower' | 'chooseHero' | 'noHeroes' | 'fallen';

export interface TownState {
  name: string;
  level: number;
  reserve: number;
  lifetimeDeposits: number;
  buildings: Array<Building & { addedAt: number }>;
  /** The highest level the town has reached. Climbing back to a level it held restores what it lost. */
  peak?: number;
  /** Buildings lost when the town dropped a level, kept for when it climbs back. */
  lost?: Array<Building & { addedAt: number }>;
  /** Artifact Value still seeping into the fountain: at most one level's worth a day. */
  seeping?: number;
}

export interface JournalEntry {
  day: number;
  text: string;
}

export interface LevelChange {
  from: number;
  to: number;
  added: string[];
  lost: string[];
  promoted: string[];
  looks?: string;
}

export interface DayReport {
  day: number;
  upkeep: number;
  short: boolean;
  change: LevelChange | null;
  ledger: string[];
  departures: string[];
  /** What happened at the palisade tonight. */
  night?: { lines: string[]; through: boolean };
}

/** Something coming at the town tonight. */
export interface Threat {
  enemies: EnemyType[];
  floor: number;
  /** Small enough for townsfolk guards to handle alone. */
  weak: boolean;
  beasts: boolean;
  /** A real wave from the corrupted tower (town level 4 and up). */
  wave?: boolean;
  /** Foes the town's own guards cut down before the fight. */
  thinned?: number;
  difficulty?: number;
}

/** The corrupted tower a few hours from town. */
export interface CorruptTower {
  name: string;
  hours: number;
  /** Days of growth. Young under 30, middle-aged under 60, old after. */
  age: number;
  lastRaidDay: number;
  /** Waves in a row that got through. Each makes the next bigger. */
  stacked: number;
  nextWaveDay: number | null;
  lastWaveDay: number | null;
  /** After its heart falls: the last day you can deposit to cleanse it. */
  exposedUntil: number;
  cleansePaid: number;
  cleansed: boolean;
  /** How far the purple slime has spread from the tower toward town, in hours of road (0 to hours). */
  slime?: number;
  /** The slime band the town last saw, for morning notices. */
  slimeBand?: SlimeBand;
  /** After a cleansing: the day a new corrupted tower takes root. */
  nextSpireDay?: number | null;
  /** How many corrupted towers have been cleansed. */
  cleansedCount?: number;
  /** Where it stands on the world map. */
  pos?: Pt;
  /** How far its slime field reaches over the map, in hours of slime from the tower (for the map). */
  reach?: number;
}

/** How close the slime is to town. */
export type SlimeBand = 'far' | 'horizon' | 'doorstep' | 'inTown';
/** Hours of road the slime already covers around a new corrupted tower. */
export const SLIME_START = 1;
/** Hours of road the slime spreads each night: faster as the tower ages, and faster still if no one raids it. */
export function slimeSpread(age: number, unraidedDays: number): number {
  return (0.12 + 0.06 * towerStage(age)) * (unraidedDays > 20 ? 1.5 : 1);
}
/** Per adult townsperson per night, before courage and mood: the chance they flee the slime. */
export const SLIME_FLEE = { doorstep: 0.005, inTown: 0.04 };
/** With nothing in its fountain to resist, the slime races over a town at least this fast. */
export const SLIME_UNRESISTED = 0.3;
/** The fountain pushes the slime back in a circle this many hours of road around town, wider at each level. */
export function pushRadius(level: number): number {
  return level <= 0 ? 0 : 0.75 * level;
}
/** The slime's HP drain each turn for a hero standing in it. Same interval always; thicker slime, where it has
 *  covered the ground longer, drains harder. depth: hours of road behind the slime's front. */
export function slimeDrain(depth: number): number {
  if (depth <= 0) return 0;
  return Math.round(Math.min(0.05, 0.01 + 0.012 * depth) * 1000) / 1000;
}
export function slimeBandFor(hoursFromTown: number): SlimeBand {
  return hoursFromTown <= 0 ? 'inTown' : hoursFromTown <= 1 ? 'doorstep' : hoursFromTown <= 2 ? 'horizon' : 'far';
}

/** A town grown from a cleansed corrupted tower. It works by the same fountain rules as the first. */
export interface OutTown {
  id: string;
  name: string;
  level: number;
  reserve: number;
  lifetimeDeposits: number;
  buildings: Array<Building & { addedAt: number }>;
  peak: number;
  founded: number;
  /** Hours of road to the current corrupted tower. */
  hours: number;
  /** How far the slime has come along its road, in hours (0 to hours, more once it is in the streets). */
  slime: number;
  slimeBand?: SlimeBand;
  heart: FountainHeart | null;
  nightsUnguarded: number;
  /** The corruption took it; its people fled. */
  fallen?: boolean;
  /** What happened there last night. */
  news?: string[];
  /** Where it stands on the world map: where its corrupted tower stood. */
  pos?: Pt;
}

/** What the map and side panel need to draw the town you are in. */
export interface TownView {
  id: string | null; name: string; level: number; reserve: number; buildings: Array<Building & { addedAt: number }>; people: Person[];
  fromTown: number; depth: number; hill: boolean; map: TownMap; heart: FountainHeart | null;
}

/** Where you are while camped between towns on a two-day leg. */
const ROAD = '__road';

/** A townsperson asking to move to another town. */
export interface SettlerOffer { personId: string; townId: string; until: number }

/** Buildings an outpost has at each level: it starts with houses only. */
export const OUTPOST_BUILDINGS: Record<number, string[]> = { 1: ['houses'], 2: ['palisade', 'inn'], 3: ['well'], 4: ['market'], 5: ['townHall'] };
/** Names for towns grown from cleansed towers, in order. */
const OUTPOST_NAMES = ['Greyfen Rise', 'Cindle Brae', 'Hollin Knap', 'Ashby Tor'];
/** Names for the corrupted towers that take root after one is cleansed. */
const NEXT_SPIRES = ['the Ashmoor Spire', 'the Wrythe Spire', 'the Sallow Spire', 'the Morrow Spire'];
/** Days after a cleansing before a new corrupted tower takes root farther off. */
export const NEXT_SPIRE_DAYS: [number, number] = [18, 28];

/** A heart grown over the town's own fountain. */
export interface FountainHeart { due: number; down: boolean; paid: number; need: number }

export const TOWER_STAGES = ['young', 'middle-aged', 'old'] as const;
export function towerStage(age: number): number {
  return age < 30 ? 0 : age < 60 ? 1 : 2;
}
/** The floor a corrupted tower's troops fight like. */
export function towerFloor(age: number): number {
  return 4 + Math.floor(age / 6);
}
/** Corruption ignores towns below this level; from here on, real waves come. */
export const WAVE_LEVEL = 4;
/** Standing in the slime at the corrupted tower: the heart sits where it is thickest, the outskirts a little out. */
export function auraFor(slime: number, atHeart: boolean): { drain: number; slow: number } {
  return { drain: slimeDrain(atHeart ? slime + 0.5 : slime - 0.3), slow: 0 };
}
export const WAVE_DIFFICULTY = 0.85;
export const HEART_DAYS = 7;

/** Night threats are far gentler than a tower floor. */
export const NIGHT_DIFFICULTY = 0.6;

/** Chance something comes at the town tonight. */
export function threatChance(level: number, nightsUnguarded: number, reserve: number, townGuards: number): number {
  const base = 0.3 + 0.03 * Math.max(0, level - 1) + 0.06 * Math.min(6, nightsUnguarded) + Math.min(0.15, reserve / (3000 * Math.max(1, level)));
  return Math.min(0.8, base * (1 - Math.min(0.3, 0.12 * townGuards)));
}

export interface Election {
  candidates: string[];
  votes: Record<string, number>;
  /** The player still has to cast a vote. */
  open: boolean;
  winner: string | null;
}

export interface ClimbReport {
  who: string;
  /** Others who climbed with them. */
  with?: string[];
  floors: number;
  deposited: number;
  fell: boolean;
  text: string;
}

export const MEALS = {
  eelSupper: { name: 'Eel supper', price: 3, mult: 1, needs: null },
  heartyEel: { name: 'Hearty smoked eel', price: 6, mult: 1.35, needs: 'eelSmokehouse' },
  fordPlatter: { name: 'Ford platter (eel, flaxseed bread, watercress)', price: 8, mult: 1.6, needs: null },
} as const;

/** What each enemy is, for the library's bestiary. */
export const BESTIARY: Record<string, string> = {
  gloop: 'Gloop: a sloshing blob that rolls at the nearest hero.',
  needler: 'Needler: shoots from 4 tiles away at the nearest hero. Fragile up close.',
  brute: 'Lump Brute: slow, thick-skinned, hits hard. Goes for whoever is closest.',
  bellWarden: 'Bell Warden: the floor boss. Every third turn it raises its bell and marks a cross of tiles; get out of them. It chases whoever hit it last.',
  shardling: 'Shardling: cracks into two quick shards when it dies. Have something left for them.',
  shard: 'Shard: a fast, fragile piece of a shardling.',
  lanternmoth: 'Lanternmoth: mends other monsters instead of attacking whenever one is hurt. Kill it first.',
  husk: 'Corrupted husk: the corruption\'s foot soldier. Drops nothing.',
  skulker: 'Skulker: quick and slippery. In a wave, skulkers slip past the palisade guards to sabotage a building.',
  behemoth: 'Behemoth: what old corrupted towers send. Slow, huge and hits very hard.',
  heart: 'Corruption heart: rooted in place. Lashes out from 3 tiles and tears husks free every third turn.',
  broodmother: 'Broodmother (boss, floors 5 to 9): swells, then births grubs every fourth turn. Kill the grubs or rush her.',
  grub: 'Grub: a weak hatchling of the Broodmother. Drops nothing.',
  ramhorn: 'Ramhorn (boss, floors 10 to 14): lowers its horns along a marked line, then charges down it for double damage. Step aside.',
  mason: 'Mason (boss, floors 15 to 19): marks a line through you, then raises stone walls there for four turns. Anyone still standing on the line is crushed.',
  thornback: 'Thornback: hitting it up close pricks you for a quarter of the damage.',
  sporecap: 'Sporecap: shoots spores from 3 tiles that slow you for a turn.',
  glasswing: 'Glasswing: fast and very hard to hit.',
  prismeye: 'Prism Eye: aims one turn, then fires a heavy beam from 5 tiles. Break its line or close in.',
  cinderhound: 'Cinderhound: fast, and hits harder when another hound is beside its prey.',
  ashwraith: 'Ash Wraith: its touch from 3 tiles drains mana.',
  tusker: 'River tusker: a bristled beast from the river woods. Charges far and hits hard, but its hide is thin.',
  burrower: 'Burrower: hides under the floor where nothing can touch it, then bursts up beside whoever hit it last.',
};

export const POTION_PRICE = 10;
export const SPAR_PRICE = 3;
export const SOAK_PRICE = 2;
export const CHEST_SLOTS = 20;
export type MealId = keyof typeof MEALS;

/** 1 to 2 tower hours per floor near your level, much less far below it. */
export function floorHours(floor: number, partyLevel: number): number {
  const r = Math.max(0.2, Math.min(1.2, floor / Math.max(1, partyLevel)));
  return 1.5 * r * r + 0.2;
}

/** Daily upkeep from the fountain: 100 x town level. */
export function upkeep(level: number): number {
  return 100 * level;
}

/** The step in fountain Value from one level to the next. */
export function levelCost(level: number): number {
  // Ten times the original curve: level 2 costs 5,000, then 3,000 x level squared.
  if (level === 2) return 5000;
  return 3000 * level * level;
}

/** The fountain Value a town needs to hold a level. Level 1 is anything at all; level 2 is 5,000; level 3 is 32,000. */
export function levelThreshold(level: number): number {
  if (level <= 0) return 0;
  if (level === 1) return 1;
  let t = 0;
  for (let k = 2; k <= level; k++) t += levelCost(k);
  return t;
}
/** A town's level follows its fountain, up and down. */
export function levelFor(value: number): number {
  let L = 0;
  while (value >= levelThreshold(L + 1)) L++;
  return L;
}

/** A town needs more heroes than its level, and has room for only so many. */
export function heroesNeeded(level: number): number {
  return level + 1;
}
export function heroRoom(level: number): number {
  return level + 2 + Math.floor((level * level) / 10);
}

/** Daily chance the tower sends the town a new hero while it has fewer than it needs. Grows with the town. */
export function arrivalChance(level: number, heroes: number, stirred = false): number {
  const base = 1 / (14 - Math.min(7, Math.max(0, level - 1)));
  const cap = heroesNeeded(level);
  // A soft cap: at or past what the town needs, each extra hero is far less likely, but never impossible.
  const over = Math.max(0, heroes - cap + 1);
  return Math.min(0.5, base * (stirred ? 3 : 1) * Math.pow(SOFT_CAP_FACTOR, over));
}
export const SOFT_CAP_FACTOR = 0.03;
/** Training gained per cleared day beside a higher-level hero (0..1 in all). */
export const TRAINING_STEP = 0.05;
/** Mutual feeling heroes need before they team up without you. */
export const NPC_PARTY_FEELING = 15;

/** Training's edge in the tower: a little accuracy and footwork. */
export function trainingBonus(p: Person): Partial<Stats> {
  const t = p.training ?? 0;
  if (t <= 0) return {};
  return { hit: Math.round(t * 0.05 * 100) / 100, dodge: Math.round(t * 3) };
}
/** How a hero weighs risk in the tower. Most are careful; some take calculated risks; a few charge in. */
export type RiskStyle = 'careful' | 'calculated' | 'reckless';
export function riskStyle(p: Person): RiskStyle {
  const c = p.personality.courage;
  return c >= 0.85 ? 'reckless' : c >= 0.55 ? 'calculated' : 'careful';
}
export const RISK_LABEL: Record<RiskStyle, string> = { careful: 'Careful', calculated: 'Takes calculated risks', reckless: 'Reckless' };
/** Gear slots a hero has nothing in. */
export function emptySlots(p: Person): number {
  return p.hero ? SLOTS.filter((s) => !p.hero!.equipment[s]).length : 0;
}

/** Running for the start orb: 5% that someone doesn't make it when badly hurt (30% HP or less), less when they run sooner. */
export function fleeRisk(hpShare: number): number {
  return 0.05 * Math.max(0, Math.min(1, (0.6 - hpShare) / 0.3));
}

/** Counts of how NPC climbs end, for sims. */
export const CLIMB_STATS: Record<string, number> = {};
function stat(k: string): void { CLIMB_STATS[k] = (CLIMB_STATS[k] ?? 0) + 1; }

/** Days the tower stays restless after a hero falls. */
export const STIR_DAYS = 5;

const STRANGER_NAMES = {
  f: ['Odile', 'Petra', 'Wenna', 'Ilsa', 'Corra', 'Tamsin', 'Hollis', 'Mire', 'Junia', 'Rhosyn'],
  m: ['Aldo', 'Garrick', 'Fennel', 'Osric', 'Teo', 'Bram', 'Lorne', 'Silas', 'Edric', 'Pell'],
  last: ['Ashdown', 'Quarrel', 'Merrow', 'Tilbury', 'Vance', 'Holloway', 'Crane', 'Wick', 'Dunmore', 'Saltash'],
};

function gearScore(i: Item | undefined): number {
  if (!i) return 0;
  const s = i.stats;
  const score = (s.dmg ?? 0) * 2 + (s.def ?? 0) + (s.hp ?? 0) * 0.5 + (s.magic ?? 0) * 1.5 + (s.mp ?? 0) * 0.3 + (s.dodge ?? 0) * 0.5 + (s.hit ?? 0) * 50 + (s.crit ?? 0) * 50;
  // A set piece's ability tweak, and the pull of finishing the set, are worth a little more than raw stats.
  return i.set ? score * 1.15 : score;
}

/** Class tends to follow personality: the brave and protective guard, the curious study light. */
function classFor(p: Person, rng: Rng): HeroClassId {
  const b = p.personality.courage + (1 - p.personality.curiosity) * 0.5;
  const l = p.personality.curiosity + p.personality.warmth * 0.5;
  return rng.chance(b / (b + l)) ? 'bulwark' : 'lumen';
}

export class World {
  seed: number;
  rng: Rng;
  day = 1;
  time = DAY_START;
  phase: WorldPhase = 'town';
  town: TownState;
  people: Person[];
  playerId: string;
  journal: Record<string, JournalEntry[]> = {};
  moments: Moment[] = [];
  /** People going into the tower with you today (ids, the player first). */
  party: string[] = [];
  climbedToday = false;
  /** Everyone who went up with you today (they don't climb again alone). */
  climbedWith: string[] = [];
  ateToday: MealId | null = null;
  battle: Battle | null = null;
  trip: Trip | null = null;
  tripHours = 0;
  npcClimbsDone = false;
  climbReports: ClimbReport[] = [];
  lastReport: DayReport | null = null;
  election: Election | null = null;
  /** The mayor (when it's you) must pick between two buildings. */
  pendingChoice: { level: number; options: [string, string] } | null = null;
  /** Shown once, at the start. */
  openingSeen = false;
  /** Short notices to show the player next (deaths, promotions, retirements). */
  notices: string[] = [];
  /** Today's gear at the market. */
  marketStock: Item[] = [];
  /** A travelling trader off the ferry, when one is in town. */
  trader: Item | null = null;
  /** The armory's shared town chest. */
  chest: Item[] = [];
  /** Enemy types the town's heroes have met (the library's bestiary). */
  seenEnemies: string[] = [];
  /** Once-a-day services already used today. */
  usedToday: string[] = [];
  /** Uniques found so far this game (each can be found once). */
  uniquesFound: string[] = [];
  /** Days left in which the tower is restless after a death (new heroes come more often). */
  stirDays = 0;
  /** Today's finds were split evenly across the party. */
  splitToday = false;
  /** Nights in a row with no hero on guard. */
  nightsUnguarded = 0;
  /** The NPC hero who took guard duty today on their own. */
  guardDuty: string | null = null;
  /** Tonight's threat, once rolled, and how your own watch went. */
  night: { threat: Threat | null; watch?: 'quiet' | 'repelled' | 'fled' | 'lost'; with?: string[] } | null = null;
  /** You are fighting tonight's threat yourself. */
  watching = false;
  corrupt: CorruptTower = { name: 'the Greyfen Spire', hours: 4, age: 10, lastRaidDay: 0, stacked: 0, nextWaveDay: null, lastWaveDay: null, exposedUntil: 0, cleansePaid: 0, cleansed: false, slime: SLIME_START, slimeBand: 'far' };
  heart: FountainHeart | null = null;
  /** Towns grown from cleansed corrupted towers. */
  outposts: OutTown[] = [];
  /** Townsfolk asking to move to another town. */
  settlerOffers: SettlerOffer[] = [];
  /** A fight away from the tower floors: raiding the corrupted tower, or the heart over our fountain. */
  raid: 'outskirts' | 'heart' | 'fountainHeart' | null = null;

  private constructor(seed: number) {
    this.seed = seed >>> 0;
    this.rng = new Rng(this.seed ^ 0x2c1b3c6d);
    this.town = { name: LARKSPAN.name, level: 1, reserve: START_RESERVE, lifetimeDeposits: 0, buildings: [], peak: 1 };
    this.people = [];
    this.playerId = 'player';
  }

  static create(seed: number, name: string, gender: Gender): World {
    const w = new World(seed);
    for (const id of LARKSPAN.start) w.town.buildings.push({ defId: id, level: 1, age: 0, addedAt: 1 });
    w.people = makeLarkspanPeople(w.rng);
    w.people.push(w.spawnHero(name, gender, true));
    // Everyone has a first impression of a hero who fell out of the tower in a burst of light.
    for (const p of w.people) if (!p.isPlayer) p.feelings[w.playerId] = Math.round(5 + p.personality.warmth * 10);
    w.restockMarket();
    w.party = [w.playerId];
    w.placeFirstTower(4);
    return w;
  }

  /** Puts the corrupted tower on the map about this many hours of slime from town. */
  private placeFirstTower(hours: number, keepHours = false): void {
    const r = this.region();
    const c = this.corrupt;
    c.pos = placeTower(r, hours, this.seed);
    if (!keepHours) c.hours = Math.max(2, Math.round(slimeField(r, c.pos)[r.home.y * r.w + r.home.x] * 10) / 10);
    c.reach ??= this.slime();
  }

  /** The tower spawns a new hero. */
  private spawnHero(name: string, gender: Gender, isPlayer: boolean): Person {
    // Every person needs their own id: the first hero is 'player', anyone the tower sends later gets a fresh one.
    let id = isPlayer && !this.people.some((q) => q.id === 'player') ? 'player' : `hero-${this.day}-${this.rng.int(0, 99999)}`;
    while (this.people.some((q) => q.id === id)) id = `hero-${this.day}-${this.rng.int(0, 99999)}`;
    const p: Person = {
      id, name, gender, age: this.rng.int(19, 30) * DAYS_PER_YEAR, role: 'hero', job: 'hero', workplace: null,
      personality: randomPersonality(this.rng), proficiency: rollProficiency(this.rng, { hero: 0.7 }), coins: 10, mood: 60,
      ageLimit: this.rng.int(45, 72), feelings: {}, bonds: {}, outOfWorkDays: 0, assignment: 'climb', isPlayer,
      wish: 'wants to understand why the tower chose them', secret: 'remembers nothing before the light', lastTalkDay: -1,
    };
    p.hero = newHero(name, classFor(p, this.rng));
    // The very first hero wakes with two healing potions in their pack.
    if (isPlayer && id === 'player') p.hero.potions = { heal: 2, mana: 0 };
    if (isPlayer) this.playerId = id;
    return p;
  }

  // ---------- lookups ----------

  person(id: string): Person {
    const p = this.people.find((x) => x.id === id);
    if (!p) throw new Error(`No person ${id}`);
    return p;
  }

  player(): Person {
    return this.person(this.playerId);
  }

  playerHero(): Hero {
    const h = this.player().hero;
    if (!h) throw new Error('The player has no hero');
    return h;
  }

  /** The people of the first town (and you, while you are there). */
  living(): Person[] {
    return this.people.filter((p) => !p.gone && !p.townId);
  }

  /** Everyone alive, in every town. */
  allLiving(): Person[] {
    return this.people.filter((p) => !p.gone);
  }

  /** The people of an outpost. */
  residents(townId: string): Person[] {
    return this.people.filter((p) => !p.gone && p.townId === townId);
  }

  /** The outpost you are in, or null when you are in the first town. */
  playerTown(): OutTown | null {
    const id = this.player().townId;
    return id ? this.outposts.find((t) => t.id === id) ?? null : null;
  }

  private regionCache: Region | null = null;
  /** The world map, drawn from the world's seed (the same seed always draws the same land). */
  region(): Region {
    return (this.regionCache ??= generateRegion(this.seed));
  }

  /** Where a town of yours stands on the map (null = the first town). */
  townPos(townId: string | null): Pt {
    if (!townId) return this.region().home;
    return this.outpost(townId).pos ?? this.region().home;
  }

  /** Hours of travel between two of your towns on the map. */
  legHours(from: string | null, to: string | null): number {
    const a = this.townPos(from), b = this.townPos(to);
    const r = this.region();
    const slime = this.slimeMap();
    const f = travelField(r, a, (i) => slime[i] > 0);
    return Math.round(f[b.y * r.w + b.x] * 10) / 10;
  }

  /** Days a leg takes: a day for 12 hours of road or less, two for more. */
  legDays(from: string | null, to: string | null): number {
    return this.legHours(from, to) > 12 ? 2 : 1;
  }

  /** How thick the slime lies on each map square, 0 where there is none. Shaped by the land, held off each of
   *  your towns as far as that town's own fountain holds it. */
  slimeMap(): Float32Array {
    const r = this.region();
    const out = new Float32Array(r.w * r.h);
    const c = this.corrupt;
    const reach = c.reach ?? this.slime();
    if (!c.pos || reach <= 0) return out;
    const field = slimeField(r, c.pos);
    const towns: Array<{ pos: Pt; clear: number; depth: number }> = [
      { pos: r.home, clear: c.cleansed ? 0 : this.slimeFromTown(), depth: c.cleansed ? 0 : this.slimeDepthAtTown() },
      ...this.outposts.filter((t) => !t.fallen && t.pos).map((t) => ({ pos: t.pos!, clear: c.cleansed ? 0 : Math.max(0, t.hours - t.slime), depth: c.cleansed ? 0 : Math.max(0, t.slime - t.hours) })),
    ];
    for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) {
      const i = y * r.w + x;
      const d = field[i];
      if (d > reach) continue;
      let v = Math.min(1, 0.25 + (reach - d) / 4);
      for (const t of towns) {
        const cd = crowDist({ x, y }, t.pos);
        if (t.depth > 0 && cd < 1) { v = Math.max(0.2, Math.min(1, t.depth)); break; }
        if (cd < t.clear + 0.5) { v = 0; break; }
      }
      out[i] = v;
    }
    return out;
  }

  /** The heart over the fountain of the town you are in. */
  heartHere(): FountainHeart | null {
    const t = this.playerTown();
    return t ? t.heart : this.heart;
  }

  heroes(): Person[] {
    return this.living().filter((p) => p.role === 'hero');
  }

  townsfolk(): Person[] {
    return this.living().filter((p) => !p.isPlayer);
  }

  hasBuilding(id: string): boolean {
    return this.town.buildings.some((b) => b.defId === id);
  }

  building(id: string): (Building & { addedAt: number }) | undefined {
    return this.town.buildings.find((b) => b.defId === id);
  }

  mayor(): Person | undefined {
    return this.living().find((p) => p.job === 'mayor');
  }

  /** Job slots in town and who fills them. */
  jobBoard(): Array<{ building: string; job: JobId; slots: number; workers: Person[] }> {
    const out: Array<{ building: string; job: JobId; slots: number; workers: Person[] }> = [];
    for (const b of this.town.buildings) {
      for (const [job, n] of Object.entries(jobSlots(b)) as Array<[JobId, number]>) {
        out.push({ building: b.defId, job, slots: n, workers: this.living().filter((p) => p.job === job && p.workplace === b.defId) });
      }
    }
    return out;
  }

  note(personId: string, text: string): boolean {
    const list = (this.journal[personId] ??= []);
    if (list.some((e) => e.text === text)) return false;
    list.push({ day: this.day, text });
    return true;
  }

  clock(): string {
    const h = Math.floor(this.time / 60);
    const m = this.time % 60;
    return `${h}:${m.toString().padStart(2, '0')}`;
  }

  // ---------- time ----------

  /** Spends time in town; small moments happen as the day passes. */
  spend(minutes: number): void {
    const from = this.time;
    this.time = Math.min(24 * 60 - 1, this.time + minutes);
    for (const b of BLOCKS) if (from < b && this.time >= b) this.onBlock(b, this.phase !== 'tower');
    if (from < DINNER && this.time >= DINNER) this.resolveNpcClimbs();
  }

  private onBlock(at: number, present: boolean): void {
    const m = rollMoment({ day: this.day, time: at, rng: this.rng, people: this.living(), playerPresent: present });
    if (!m) return;
    if (!present) m.text = `While you were away: ${m.text}`;
    this.moments.push(m);
    if (this.moments.length > 60) this.moments.splice(0, this.moments.length - 60);
    if (present || m.big) for (const f of m.facts ?? []) this.note(f.who, f.text);
  }

  /** Working hours: 7:00 to 17:00. */
  atWork(p: Person): boolean {
    if ((p.injuredDays ?? 0) > 0) return false;
    return !!p.job && p.job !== 'hero' && !!p.workplace && this.time >= 7 * 60 && this.time + 60 <= 17 * 60;
  }

  canAct(minutes: number): boolean {
    return this.phase === 'town' && this.time + minutes <= 24 * 60 - 1;
  }

  // ---------- people ----------

  talkTo(id: string): { lines: string[]; facts: string[] } {
    const p = this.person(id);
    if (!this.canAct(30)) return { lines: ['It is too late for that.'], facts: [] };
    this.spend(30);
    const r = talk(p, this.player(), this.living(), this.rng);
    if (p.lastTalkDay !== this.day) {
      adjustFeeling(p, this.playerId, 2 + p.personality.warmth * 3);
      adjustFeeling(this.player(), p.id, 2);
      p.lastTalkDay = this.day;
    }
    const fresh = r.facts.filter((f) => this.note(id, f));
    return { lines: r.lines, facts: fresh };
  }

  helpWork(id: string): { lines: string[]; facts: string[] } {
    const p = this.person(id);
    if (!p.job || p.job === 'hero') return { lines: [`${p.name.split(' ')[0]} has no work for you to help with.`], facts: [] };
    if (!this.atWork(p)) return { lines: [`${p.name.split(' ')[0]} isn't at work right now. Work runs from 7:00 to 17:00.`], facts: [] };
    if (!this.canAct(60)) return { lines: ['It is too late for that.'], facts: [] };
    this.spend(60);
    adjustFeeling(p, this.playerId, 4 + p.personality.diligence * 3);
    p.mood = Math.min(100, p.mood + 3);
    p.coins += 1;
    const r = helpReveal(p);
    const fresh = r.facts.filter((f) => this.note(id, f));
    return { lines: r.lines, facts: fresh };
  }

  /** Gift an item from your bag, or 10 coins. Greedy people care about Value; warm ones about the thought. */
  gift(id: string, what: { itemId: string } | { coins: number }): string {
    const p = this.person(id);
    const me = this.player();
    if (!this.canAct(15)) return 'It is too late for that.';
    let worth = 0;
    let label = '';
    if ('coins' in what) {
      if (me.coins < what.coins) return 'You don\'t have that many coins.';
      me.coins -= what.coins;
      p.coins += what.coins;
      worth = what.coins;
      label = `${what.coins} coins`;
    } else {
      const hero = this.playerHero();
      const item = hero.inventory.find((i) => i.id === what.itemId);
      if (!item) return 'That item is not in your bag.';
      discard(hero, item.id);
      if (p.hero && canEquip(p.hero, item) && this.willWear(p, item) && gearScore(item) > gearScore(p.hero.equipment[item.slot])) {
        p.hero.inventory.push(item);
        equip(p.hero, item.id);
      } else {
        p.coins += Math.round(item.value * 0.5);
      }
      worth = item.value;
      label = item.name;
    }
    this.spend(15);
    const delta = 3 + p.personality.warmth * 4 + Math.min(10, worth / 5) * (0.5 + p.personality.greed);
    adjustFeeling(p, me.id, delta);
    p.mood = Math.min(100, p.mood + 4);
    const first = p.name.split(' ')[0];
    if (delta > 10) return `${first} is delighted by the ${label}.`;
    if (delta > 6) return `${first} thanks you warmly for the ${label}.`;
    return `${first} accepts the ${label} with a nod.`;
  }

  canCourt(id: string): { ok: boolean; reason?: string } {
    const p = this.person(id);
    const me = this.player();
    if (p.gender === me.gender) return { ok: false, reason: 'Not a match in this world.' };
    if (!isAdult(p) || !isAdult(me)) return { ok: false, reason: 'Too young.' };
    if (partnerOf(p) && partnerOf(p) !== me.id) return { ok: false, reason: `${p.name.split(' ')[0]} is spoken for.` };
    if (partnerOf(me) && partnerOf(me) !== p.id) return { ok: false, reason: 'You are spoken for.' };
    if (feeling(p, me.id) < 40) return { ok: false, reason: 'You need to be closer first.' };
    return { ok: true };
  }

  /** Spend time together. Moves courtship along: courting, then engaged, then married. */
  court(id: string): string {
    const p = this.person(id);
    const me = this.player();
    const c = this.canCourt(id);
    if (!c.ok) return c.reason ?? 'Not now.';
    if (!this.canAct(60)) return 'It is too late for that.';
    this.spend(60);
    adjustFeeling(p, me.id, 4 + p.personality.warmth * 3);
    adjustFeeling(me, p.id, 4);
    const first = p.name.split(' ')[0];
    const bond = p.bonds[me.id];
    const f = feeling(p, me.id);
    if (!bond) {
      p.bonds[me.id] = 'courting';
      me.bonds[p.id] = 'courting';
      this.note(id, 'Courting you.');
      return `You and ${first} walk by the ford until the mist rolls in. You're courting now.`;
    }
    if (bond === 'courting' && f >= 80) {
      p.bonds[me.id] = 'engaged';
      me.bonds[p.id] = 'engaged';
      this.note(id, 'Engaged to you.');
      return `You ask ${first} to marry you. "Yes," they say, before you finish.`;
    }
    if (bond === 'engaged' && f >= 90) {
      p.bonds[me.id] = 'spouse';
      me.bonds[p.id] = 'spouse';
      for (const o of this.living()) o.mood = Math.min(100, o.mood + 6);
      this.note(id, 'Married to you.');
      this.moments.push({ day: this.day, time: this.time, text: `You and ${first} marry by the fountain. The whole town comes.`, who: [id, me.id], big: true });
      return `You and ${first} marry by the fountain. The whole town comes.`;
    }
    return `You spend an hour with ${first}. It's easy, being around them.`;
  }

  setAssignment(id: string, a: Assignment): void {
    const p = this.person(id);
    if (p.role === 'hero' && !p.isPlayer) {
      p.assignment = a;
      p.assignmentSet = true;
      if (this.guardDuty === id && a !== 'guard') this.guardDuty = null;
    }
  }

  // ---------- party and meals ----------

  invite(id: string): { ok: boolean; reason?: string } {
    const p = this.person(id);
    if (p.role !== 'hero' || p.gone || p.isPlayer) return { ok: false, reason: 'Only heroes can enter the tower.' };
    if ((p.townId ?? null) !== (this.player().townId ?? null)) return { ok: false, reason: `${p.name.split(' ')[0]} lives in another town.` };
    if (this.climbedToday || this.phase !== 'town' || this.time >= TOWER_CLOSES) return { ok: false, reason: 'It is too late to climb today.' };
    if (this.party.includes(id)) return { ok: true };
    if (this.party.length >= 4) return { ok: false, reason: 'A party is at most four.' };
    if (feeling(p, this.playerId) < -10) return { ok: false, reason: `${p.name.split(' ')[0]} won't climb with you.` };
    this.party.push(id);
    if (this.guardDuty === id) this.guardDuty = null;
    return { ok: true };
  }

  uninvite(id: string): void {
    this.party = this.party.filter((x) => x !== id || x === this.playerId);
  }

  partyPeople(): Person[] {
    if (!this.party.includes(this.playerId)) this.party.unshift(this.playerId);
    return this.party.map((id) => this.person(id)).filter((p) => !p.gone && p.hero);
  }

  /** Meals the inn can serve today. */
  meals(): MealId[] {
    return (Object.keys(MEALS) as MealId[]).filter((m) => !MEALS[m].needs || this.workerSkill(MEALS[m].needs!, 'smoker') !== null);
  }

  mealPrice(m: MealId): number {
    const each = Math.max(1, MEALS[m].price - (this.workerSkill('watermill', 'miller') !== null ? 1 : 0));
    return each * this.partyPeople().length;
  }

  canEat(): boolean {
    return this.phase === 'town' && !this.ateToday && !this.climbedToday && this.hasBuilding('inn');
  }

  /** Breakfast at the inn for the whole party. Its Rest Bonus lasts until you leave the tower. */
  eat(m: MealId): { ok: boolean; reason?: string } {
    if (!this.canEat()) return { ok: false, reason: 'Not now.' };
    if (!this.meals().includes(m)) return { ok: false, reason: 'The inn can\'t make that.' };
    const price = this.mealPrice(m);
    const me = this.player();
    if (me.coins < price) return { ok: false, reason: `You need ${price} coins.` };
    me.coins -= price;
    const keeper = this.living().find((p) => p.job === 'innkeeper');
    if (keeper) keeper.coins += price;
    this.ateToday = m;
    this.spend(30);
    return { ok: true };
  }

  restBonus(): Partial<Stats> {
    if (!this.ateToday) return {};
    const inn = this.building('inn');
    const cook = this.workerSkill('inn', 'cook', 'innkeeper') ?? 0.3;
    const extras = (this.workerSkill('goatPens', 'goatherd') !== null ? 0.1 : 0) + (this.workerSkill('beehives', 'beekeeper') !== null ? 0.1 : 0);
    const mult = MEALS[this.ateToday].mult * (inn ? ageBoost(inn) : 1) * (0.85 + cook * 0.3) * (1 + extras);
    const L = Math.max(1, this.town.level);
    return { hp: Math.round(10 * L * mult), mp: Math.round(5 * L * mult), def: Math.round(2 * L * mult) };
  }

  // ---------- building services ----------

  /** How good the best worker of a job at a building is (0..1), or null if no one works it. */
  workerSkill(defId: string, ...jobs: JobId[]): number | null {
    if (!this.hasBuilding(defId)) return null;
    if ((this.building(defId)?.damaged ?? 0) > 0) return null;
    const ws = this.living().filter((p) => p.workplace === defId && p.job && jobs.includes(p.job));
    if (!ws.length) return null;
    return Math.max(...ws.map((p) => p.proficiency[p.job!]));
  }

  /** Who works a service, by name, for flavor. */
  workerName(defId: string, ...jobs: JobId[]): string | null {
    const ws = this.living().filter((p) => p.workplace === defId && p.job && jobs.includes(p.job)).sort((a, b) => b.proficiency[b.job!] - a.proficiency[a.job!]);
    return ws[0] ? ws[0].name.split(' ')[0] : null;
  }

  private payWorkers(defId: string, jobs: JobId[], coins: number): void {
    const ws = this.living().filter((p) => p.workplace === defId && p.job && jobs.includes(p.job));
    if (!ws.length) return;
    const each = Math.floor(coins / ws.length);
    ws.forEach((p, i) => { p.coins += each + (i < coins - each * ws.length ? 1 : 0); });
  }

  private spendCoins(n: number): boolean {
    const me = this.player();
    if (me.coins < n) return false;
    me.coins -= n;
    return true;
  }

  /** The bathhouse: an evening soak, alone or with someone. */
  soak(withId: string | null): string {
    if (!this.hasBuilding('bathhouse')) return 'There is no bathhouse.';
    if (this.workerSkill('bathhouse', 'attendant') === null) return 'No attendant is working the bathhouse.';
    if (this.time < 17 * 60) return 'The baths open at 17:00.';
    if (!this.canAct(60)) return 'It is too late for that.';
    const price = SOAK_PRICE * (withId ? 2 : 1);
    if (!this.spendCoins(price)) return `You need ${price} coins.`;
    this.payWorkers('bathhouse', ['attendant'], price);
    this.spend(60);
    const me = this.player();
    me.mood = Math.min(100, me.mood + 10);
    if (!withId) return 'You soak until the ache of the tower leaves your shoulders.';
    const p = this.person(withId);
    p.mood = Math.min(100, p.mood + 10);
    adjustFeeling(p, me.id, 4 + p.personality.warmth * 4);
    adjustFeeling(me, p.id, 4);
    return `You and ${p.name.split(' ')[0]} soak in the warm water and talk about nothing in particular.`;
  }

  /** Market price to buy an item. */
  buyPrice(item: Item): number {
    return Math.max(2, Math.round(item.value * 1.5));
  }

  /** Restocks the market: a few pieces from floors up to the town level, plus padded linen if the town makes it. */
  restockMarket(): void {
    this.marketStock = [];
    if (!this.hasBuilding('market') || this.workerSkill('market', 'stallkeeper') === null) return;
    const top = Math.max(1, this.town.level);
    const n = 3 + Math.round((this.workerSkill('market', 'stallkeeper') ?? 0) * 2);
    for (let i = 0; i < n; i++) this.marketStock.push(generateItem(this.rng.int(1, top), this.rng, { rarity: this.rng.chance(0.25) ? 'uncommon' : 'common' }));
    if (this.hasBuilding('rettingPond') || this.hasBuilding('linenWeavery') || this.hasBuilding('linenHall')) {
      const pieces = this.hasBuilding('linenHall') ? 3 : this.hasBuilding('linenWeavery') ? 2 : 1;
      for (let i = 0; i < pieces; i++) this.marketStock.push(paddedLinen(top, this.rng));
    }
  }

  buy(itemId: string, from: 'market' | 'trader' = 'market'): { ok: boolean; reason?: string } {
    if (this.phase !== 'town') return { ok: false, reason: 'Not now.' };
    const item = from === 'market' ? this.marketStock.find((i) => i.id === itemId) : this.trader?.id === itemId ? this.trader : undefined;
    if (!item) return { ok: false, reason: 'That is gone.' };
    const price = from === 'market' ? this.buyPrice(item) : this.traderPrice(item);
    const hero = this.playerHero();
    if (hero.inventory.length >= INVENTORY_SLOTS) return { ok: false, reason: 'Your bag is full.' };
    if (!this.spendCoins(price)) return { ok: false, reason: `You need ${price} coins.` };
    hero.inventory.push(item);
    if (from === 'market') {
      this.marketStock = this.marketStock.filter((i) => i !== item);
      this.payWorkers('market', ['stallkeeper'], price);
    } else {
      this.trader = null;
    }
    return { ok: true };
  }

  traderPrice(item: Item): number {
    return Math.round(item.value * 2);
  }

  /** The blacksmith improves a piece of gear once: about 10%, more from a skilled smith. */
  improveCost(item: Item): number {
    return 10 + Math.round(item.value * 0.5);
  }

  improve(itemId: string): { ok: boolean; reason?: string; text?: string } {
    const skill = this.workerSkill('blacksmith', 'smith');
    if (skill === null) return { ok: false, reason: 'No smith is working the forge.' };
    if (!this.canAct(60)) return { ok: false, reason: 'It is too late for that.' };
    const hero = this.playerHero();
    const item = [...hero.inventory, ...SLOTS.map((s) => hero.equipment[s])].find((i) => i?.id === itemId);
    if (!item) return { ok: false, reason: 'You don\'t have that.' };
    if (isArtifact(item)) return { ok: false, reason: 'The smith won\'t touch an Artifact.' };
    if (item.improved) return { ok: false, reason: 'That has already been improved.' };
    const cost = this.improveCost(item);
    if (!this.spendCoins(cost)) return { ok: false, reason: `You need ${cost} coins.` };
    this.payWorkers('blacksmith', ['smith'], cost);
    this.spend(60);
    const mult = 1.06 + skill * 0.08;
    for (const k of Object.keys(item.stats) as Array<keyof Stats>) {
      const v = item.stats[k] ?? 0;
      item.stats[k] = k === 'hit' || k === 'crit' || k === 'move' ? Math.round(v * mult * 100) / 100 : Math.max(v + 1, Math.round(v * mult));
    }
    item.improved = true;
    item.name = `${item.name} (smithed)`;
    item.value = Math.round(item.value * 1.1);
    return { ok: true, text: `${this.workerName('blacksmith', 'smith')} hammers and files for an hour. The ${item.name} is about ${Math.round((mult - 1) * 100)}% better.` };
  }

  /** The armory's chest: put gear in, take gear out. */
  stash(itemId: string): boolean {
    if (!this.hasBuilding('armory') || this.chest.length >= CHEST_SLOTS) return false;
    const hero = this.playerHero();
    const item = hero.inventory.find((i) => i.id === itemId);
    if (!item) return false;
    discard(hero, itemId);
    this.chest.push(item);
    return true;
  }

  unstash(itemId: string): boolean {
    const hero = this.playerHero();
    const item = this.chest.find((i) => i.id === itemId);
    if (!item || hero.inventory.length >= INVENTORY_SLOTS) return false;
    this.chest = this.chest.filter((i) => i !== item);
    hero.inventory.push(item);
    return true;
  }

  potionPrice(): number {
    const skill = this.workerSkill('alchemist', 'alchemist') ?? 0;
    const garden = this.workerSkill('herbalistGarden', 'herbalist') !== null ? 3 : 0;
    return Math.max(3, Math.round(POTION_PRICE + 3 - skill * 6) - garden);
  }

  buyPotion(kind: 'heal' | 'mana'): { ok: boolean; reason?: string } {
    if (this.workerSkill('alchemist', 'alchemist') === null) return { ok: false, reason: 'No alchemist is working.' };
    const hero = this.playerHero();
    hero.potions ??= { heal: 0, mana: 0 };
    if (hero.potions.heal + hero.potions.mana >= MAX_POTIONS) return { ok: false, reason: `You can carry ${MAX_POTIONS} potions.` };
    const price = this.potionPrice();
    if (!this.spendCoins(price)) return { ok: false, reason: `You need ${price} coins.` };
    this.payWorkers('alchemist', ['alchemist'], price);
    hero.potions[kind] += 1;
    return { ok: true };
  }

  /** The training yard: spar before climbing for a damage bonus until you leave the tower. */
  canSpar(): { ok: boolean; reason?: string } {
    if (this.workerSkill('palisade', 'trainer', 'guard', 'captain') === null) return { ok: false, reason: 'No one is at the training yard.' };
    if (this.usedToday.includes('spar')) return { ok: false, reason: 'You already sparred today.' };
    if (this.climbedToday) return { ok: false, reason: 'Spar before you climb.' };
    if (!this.canAct(60)) return { ok: false, reason: 'It is too late for that.' };
    if (this.player().coins < SPAR_PRICE) return { ok: false, reason: `You need ${SPAR_PRICE} coins.` };
    return { ok: true };
  }

  spar(): string {
    const c = this.canSpar();
    if (!c.ok) return c.reason ?? 'Not now.';
    this.spendCoins(SPAR_PRICE);
    this.payWorkers('palisade', ['trainer', 'guard', 'captain'], SPAR_PRICE);
    this.spend(60);
    this.usedToday.push('spar');
    const who = this.workerName('palisade', 'trainer') ?? this.workerName('palisade', 'captain', 'guard');
    return `${who} drills you in the yard until your arms burn. You'll hit harder today: +${this.sparBonus()} Damage until you leave the tower.`;
  }

  sparBonus(): number {
    if (!this.usedToday.includes('spar')) return 0;
    const skill = this.workerSkill('palisade', 'trainer') ?? (this.workerSkill('palisade', 'captain', 'guard') ?? 0) * 0.6;
    return Math.max(1, Math.round(Math.max(1, this.town.level) * (1 + skill * 1.5)));
  }

  /** The library: read the town records and learn someone's hidden best job. Once a day. */
  readRecords(): string {
    if (this.workerSkill('library', 'librarian') === null) return 'No librarian is keeping the library.';
    if (this.usedToday.includes('library')) return 'You already spent time in the records today.';
    if (!this.canAct(60)) return 'It is too late for that.';
    const unknown = this.townsfolk().filter((p) => !(this.journal[p.id] ?? []).some((e) => e.text.startsWith('Records say:')));
    if (!unknown.length) return 'You have read everything the records say about everyone.';
    this.spend(60);
    this.usedToday.push('library');
    const p = this.rng.pick(unknown);
    const best = (Object.entries(p.proficiency) as Array<[JobId, number]>).filter(([j]) => j !== 'mayor').sort((a, b) => b[1] - a[1])[0];
    const text = `Records say: best suited to be ${aJob(best[0])}.`;
    this.note(p.id, text);
    return `In old ledgers and work rolls you find a pattern: ${p.name} would make a fine ${jobName(best[0]).toLowerCase()}.`;
  }

  /** The arcane study: research reveals something hidden about someone. Once a day. */
  study(): string {
    if (this.workerSkill('arcaneStudy', 'researcher') === null) return 'No researcher works the study.';
    if (this.usedToday.includes('arcane')) return 'Your head is too full for more study today.';
    if (!this.canAct(60)) return 'It is too late for that.';
    const hidden = this.townsfolk().filter((p) => !(this.journal[p.id] ?? []).some((e) => e.text.startsWith('Confided') || e.text.startsWith('Seen in the light')));
    this.spend(60);
    this.usedToday.push('arcane');
    if (!hidden.length) return 'The lenses show you nothing new.';
    const p = this.rng.pick(hidden);
    this.note(p.id, `Seen in the light: ${p.secret}.`);
    return `In the study's lenses, the tower's light bends around ${p.name}. You learn that they ${p.secret}.`;
  }

  /** The bonus a hero carries into the tower today: the meal, the training yard, and the arcane study for lumens. */
  tripBonus(p: Person): Partial<Stats> {
    const b: Partial<Stats> = { ...this.restBonus() };
    const spar = p.isPlayer ? this.sparBonus() : 0;
    if (spar) b.dmg = (b.dmg ?? 0) + spar;
    if (p.hero?.classId === 'lumen' && this.workerSkill('arcaneStudy', 'researcher') !== null) b.magic = (b.magic ?? 0) + 2 * Math.max(1, this.town.level);
    const t = trainingBonus(p);
    if (t.hit) b.hit = (b.hit ?? 0) + t.hit;
    if (t.dodge) b.dodge = (b.dodge ?? 0) + t.dodge;
    return b;
  }

  /** The mayor puts the building choice to a town vote. Townsfolk lean toward work they are good at. */
  putChoiceToVote(): { winner: string; votes: Record<string, number> } | null {
    const c = this.pendingChoice;
    if (!c) return null;
    const votes: Record<string, number> = { [c.options[0]]: 0, [c.options[1]]: 0 };
    for (const v of this.living()) {
      if (v.isPlayer || years(v) < 16) continue;
      const score = (id: string) => {
        const jobs = Object.keys(buildingDef(id).jobs[0] ?? {}) as JobId[];
        const fit = jobs.length ? Math.max(...jobs.map((j) => v.proficiency[j] ?? 0)) : 0.3;
        return fit + v.personality.curiosity * 0.2 + this.rng.next() * 0.3;
      };
      const pick = score(c.options[0]) >= score(c.options[1]) ? c.options[0] : c.options[1];
      votes[pick] += 1;
    }
    const winner = votes[c.options[0]] >= votes[c.options[1]] ? c.options[0] : c.options[1];
    this.choose(winner);
    this.notices.push(`The town votes ${votes[winner]} to ${votes[winner === c.options[0] ? c.options[1] : c.options[0]]} for the ${buildingDef(winner).name}.`);
    return { winner, votes };
  }

  // ---------- tower ----------

  canEnterTower(): { ok: boolean; reason?: string } {
    if (this.phase !== 'town') return { ok: false, reason: 'Not now.' };
    if (this.climbedToday) return { ok: false, reason: 'One trip a day. The tower is sealed to you until tomorrow.' };
    if (this.time >= TOWER_CLOSES) return { ok: false, reason: 'Too late in the day to climb.' };
    if (this.playerHero().inventory.length > INVENTORY_SLOTS) return { ok: false, reason: 'Unload the pack horse first: your bag holds 16.' };
    return { ok: true };
  }

  /** Every trip starts at floor 1. */
  enterTower(): Battle {
    const can = this.canEnterTower();
    if (!can.ok) throw new Error(can.reason);
    const party = this.partyPeople();
    this.trip = newTrip();
    this.tripHours = 0;
    this.climbedToday = true;
    this.splitToday = false;
    this.climbedWith = party.map((p) => p.id);
    this.phase = 'tower';
    for (const p of party) p.hero!.bagExtra = this.workerSkill('stables', 'stablehand') !== null ? 4 : 0;
    const opts: HeroOptions[] = party.map((p) => ({ bonus: this.tripBonus(p) }));
    this.battle = new Battle(party.map((p) => p.hero!), 1, this.floorSeed(1), { heroes: opts, trip: this.trip, uniquesFound: this.uniquesFound });
    // Time passes outside while you climb.
    this.spend(Math.max(0, 9 * 60 - this.time));
    return this.battle;
  }

  private floorSeed(floor: number): number {
    const here = this.player().townId;
    const townHash = here ? Math.imul(here.length * 131 + here.charCodeAt(here.length - 1), 0x27d4eb2f) : 0;
    return (this.seed ^ townHash ^ Math.imul(floor, 0x9e3779b1) ^ Math.imul(this.day * 7 + floor, 0x85ebca6b) ^ this.rng.int(0, 0xffff)) >>> 0;
  }

  private partyLevel(): number {
    return Math.max(1, ...this.partyPeople().map((p) => heroLevel(p.hero!)));
  }

  /** After clearing a floor: take the door to the next one. */
  climbOn(): Battle {
    const b = this.battle;
    if (!b || b.phase !== 'cleared') throw new Error('Clear the floor first.');
    this.tripHours += floorHours(b.floor, this.partyLevel());
    this.dropFallenFromParty(b);
    const party = this.partyPeople();
    this.splitToday = false;
    for (const u of b.units) if (u.kind === 'enemy' && u.enemyType && !this.seenEnemies.includes(u.enemyType)) this.seenEnemies.push(u.enemyType);
    const opts: HeroOptions[] = party.map((p) => {
      const u = b.heroUnits().find((x) => b.heroOf(x) === p.hero);
      return { bonus: this.tripBonus(p), carry: u ? { hp: u.hp, mp: u.mp } : undefined };
    });
    this.battle = new Battle(party.map((p) => p.hero!), b.floor + 1, this.floorSeed(b.floor + 1), { heroes: opts, trip: this.trip!, uniquesFound: this.uniquesFound });
    return this.battle;
  }

  /** At the end of a cleared floor: share today's finds evenly by Value across the living party. */
  splitFinds(): { ok: boolean; reason?: string; text?: string } {
    const b = this.battle;
    if (!b || b.phase !== 'cleared') return { ok: false, reason: 'Clear the floor first.' };
    const heroes = b.livingHeroes().map((u) => b.heroOf(u));
    if (heroes.length < 2) return { ok: false, reason: 'There is no one to split with.' };
    const finds: Item[] = [];
    for (const h of heroes) {
      for (const it of [...h.inventory]) if (b.trip.itemIds.has(it.id)) { finds.push(it); h.inventory = h.inventory.filter((x) => x !== it); }
    }
    finds.sort((a, c) => c.value - a.value);
    const share = new Map(heroes.map((h) => [h, 0]));
    for (const it of finds) {
      const open = heroes.filter((h) => h.inventory.length < bagLimit(h)).sort((a, c) => share.get(a)! - share.get(c)!);
      const to = open[0] ?? heroes[0];
      to.inventory.push(it);
      share.set(to, share.get(to)! + it.value);
    }
    this.splitToday = true;
    const others = this.partyPeople().filter((p) => !p.isPlayer && heroes.includes(p.hero!));
    for (const o of others) adjustFeeling(o, this.playerId, 2);
    return { ok: true, text: `You split today's finds: ${heroes.map((h) => `${h.name.split(' ')[0]} ${share.get(h)}`).join(', ')} Value.` };
  }

  private dropFallenFromParty(b: Battle): void {
    for (const h of b.fallen) {
      const p = this.living().find((x) => x.hero === h);
      if (p) this.onFall(p);
    }
    b.fallen = [];
  }

  private onFall(p: Person): void {
    p.gone = 'fell';
    this.stirDays = STIR_DAYS;
    this.party = this.party.filter((x) => x !== p.id);
    for (const o of this.living()) {
      const f = feeling(o, p.id);
      if (f > 20) o.mood = Math.max(0, o.mood - Math.round(f / 4));
    }
    this.notices.push(`${p.name} fell in the tower and faded away.`);
    this.moments.push({ day: this.day, time: this.time, text: `${p.name} did not come back from the tower. The town gathers at the fountain in silence.`, who: [p.id], big: true });
    for (const o of this.living()) for (const k of Object.keys(o.bonds)) if (k === p.id) delete o.bonds[k];
  }

  /** Call when the battle phase is 'cleared' (to leave), 'left' or 'lost'. */
  exitTower(): void {
    const b = this.battle;
    if (!b) return;
    if (this.watching) return this.endWatch(b);
    if (this.raid) this.endRaid(b);
    if (b.phase === 'cleared' || b.phase === 'player') this.tripHours += floorHours(b.floor, this.partyLevel());
    else this.tripHours += floorHours(b.floor, this.partyLevel()) * 0.6;
    const climbers = this.partyPeople();
    const cleared = b.phase === 'cleared';
    for (const u of b.units) if (u.kind === 'enemy' && u.enemyType && !this.seenEnemies.includes(u.enemyType)) this.seenEnemies.push(u.enemyType);
    for (const p of climbers) if (p.hero) p.hero.bagExtra = 0;
    this.dropFallenFromParty(b);
    // Climbing together builds bonds, more so after a good day.
    const alive = climbers.filter((p) => !p.gone);
    for (const a of alive) for (const c of alive) if (a !== c) adjustFeeling(a, c.id, cleared ? 8 : 4);
    if (cleared) this.trainParty(alive);
    // Kept most of the finds for yourself? Your companions notice.
    const me = alive.find((p) => p.isPlayer);
    if (cleared && me && alive.length > 1 && !this.splitToday) {
      const valueOf = (p: Person) => p.hero!.inventory.filter((i) => b.trip.itemIds.has(i.id)).reduce((n, i) => n + i.value, 0);
      const total = alive.reduce((n, p) => n + valueOf(p), 0);
      if (total > 0 && valueOf(me) / total > 1.5 / alive.length) {
        for (const o of alive) if (o !== me) adjustFeeling(o, me.id, -Math.round(2 + o.personality.greed * 6));
        this.notices.push(`You kept most of today's finds. ${alive.filter((o) => o !== me).map((o) => o.name.split(' ')[0]).join(' and ')} noticed.`);
      }
    }
    // Companions cash in their own share at the fountain, and the whole party shares the credit.
    const crew = alive.map((p) => p.id);
    for (const o of alive) {
      if (o.isPlayer || !o.hero || b.phase === 'lost') continue;
      const { deposited } = this.cashIn(o, crew);
      if (deposited > 0) this.notices.push(`${o.name.split(' ')[0]} deposits ${deposited} Value from today's climb.`);
    }
    this.battle = null;
    this.trip = null;
    // Tower time counts toward age instead of the hours that passed outside.
    for (const p of climbers) {
      if (!p.gone) p.age += (this.tripHours - OUTSIDE_HOURS) / 24;
    }
    for (const p of climbers) if (!p.gone && !p.isPlayer) this.checkRetirement(p);
    this.party = [this.playerId];
    this.phase = 'town';
    this.spend(Math.max(0, DINNER - this.time));
    if (this.player().gone) this.onPlayerFell();
  }

  private checkRetirement(p: Person): void {
    if (p.role !== 'hero') return;
    const y = years(p);
    const near = p.ageLimit - 8;
    if (y < near) return;
    const chance = Math.min(0.6, Math.pow((y - near) / 8, 2) * 0.5);
    if (this.rng.chance(chance)) {
      p.role = 'bygone';
      p.job = null;
      p.workplace = null;
      p.assignment = 'rest';
      this.notices.push(`${p.name} steps out of the tower for the last time and retires. They are a bygone hero now.`);
      this.moments.push({ day: this.day, time: this.time, text: `${p.name} retires from climbing.`, who: [p.id], big: true });
    }
  }

  private onPlayerFell(): void {
    const others = this.allLiving().filter((p) => p.role === 'hero' && !p.isPlayer);
    this.phase = others.length ? 'chooseHero' : 'noHeroes';
  }

  /** After your hero dies: continue as a surviving hero of the town. */
  continueAs(id: string): void {
    const p = this.person(id);
    if (this.phase !== 'chooseHero' || p.role !== 'hero' || p.gone) throw new Error('Pick a living hero.');
    this.player().isPlayer = false;
    p.isPlayer = true;
    this.playerId = p.id;
    this.party = [p.id];
    this.phase = 'town';
  }

  /** No heroes left: about a week passes, then the tower spawns someone new. */
  awaitNewHero(name: string, gender: Gender): void {
    if (this.phase !== 'noHeroes') throw new Error('There are still heroes.');
    this.phase = 'town';
    const old = this.player();
    old.isPlayer = false;
    for (let i = 0; i < 7 && this.phase === 'town'; i++) this.endDay();
    if ((this.phase as WorldPhase) === 'fallen') return;
    const p = this.spawnHero(name, gender, true);
    for (const o of this.living()) o.feelings[p.id] = Math.round(o.personality.warmth * 10);
    this.people.push(p);
    this.party = [p.id];
    this.notices.push(`A week passes. Then, one evening, the tower flares, and ${name} stumbles out into ${this.town.name}.`);
  }

  // ---------- NPC climbs ----------

  /** Heroes outside your party climb off-screen with the same rules, then deposit at the fountain. Friends team up. */
  private resolveNpcClimbs(): void {
    if (this.npcClimbsDone) return;
    this.npcClimbsDone = true;
    this.climbReports = [];
    this.pickGuardDuty();
    let free = this.heroes().filter((p) => !p.isPlayer && !this.party.includes(p.id) && !this.climbedWith.includes(p.id) && p.assignment === 'climb' && p.id !== this.guardDuty && p.hero);
    const hr = this.heartFight(free, null);
    if (hr) { this.climbReports.push(hr.report); free = free.filter((p) => !hr.went.includes(p)); }
    for (const g of this.npcParties(free)) this.climbReports.push(this.npcPartyClimb(g));
  }

  /** With two or more heroes and no one on guard, the most cautious free hero stays to protect the town. */
  pickGuardDuty(): void {
    if (this.guardDuty) return;
    const heroes = this.heroes();
    if (heroes.length < 2 || this.guards().length) return;
    const cands = heroes.filter((p) => !p.isPlayer && !this.party.includes(p.id) && !this.climbedWith.includes(p.id) && !p.assignmentSet && p.assignment === 'climb' && p.hero);
    if (!cands.length) return;
    cands.sort((a, c) => a.personality.courage - c.personality.courage);
    this.guardDuty = cands[0].id;
  }

  /** NPC heroes on guard tonight. */
  guards(): Person[] {
    return this.heroes().filter((p) => !p.isPlayer && !this.climbedWith.includes(p.id) && (p.assignment === 'guard' || p.id === this.guardDuty));
  }

  /** Townsfolk guards at the palisade, weighted by skill and the palisade's level. */
  townGuardPower(): number {
    const pal = this.building('palisade');
    if (!pal) return 0;
    return this.living().filter((p) => p.workplace === 'palisade' && (p.job === 'guard' || p.job === 'captain') && !(p.injuredDays ?? 0))
      .reduce((n, p) => n + p.proficiency[p.job!] * (p.job === 'captain' ? 1.5 : 1), 0) * (0.8 + 0.2 * pal.level);
  }

  private townGuardCount(): number {
    return this.living().filter((p) => p.workplace === 'palisade' && (p.job === 'guard' || p.job === 'captain') && !(p.injuredDays ?? 0)).length;
  }

  /** Rolls whether something comes tonight, and what. */
  rollThreat(): Threat | null {
    const L = Math.max(1, this.town.level);
    if (!this.rng.chance(threatChance(L, this.nightsUnguarded, this.town.reserve, this.townGuardCount()))) return null;
    const beasts = this.rng.chance(0.25);
    // The longer the town goes unguarded, the bolder the things outside get.
    const count = 2 + Math.floor(L / 3) + (this.rng.chance(0.3) ? 1 : 0) + Math.min(3, Math.floor(this.nightsUnguarded / 2));
    const pool: EnemyType[] = towerStage(this.corrupt.age) >= 1 ? ['husk', 'husk', 'skulker'] : ['husk'];
    const enemies: EnemyType[] = [];
    for (let i = 0; i < count; i++) enemies.push(beasts && i < Math.max(1, Math.floor(count / 2)) ? 'tusker' : this.rng.pick(pool));
    return { enemies, floor: L, weak: count <= 2 && !beasts, beasts };
  }

  /** What comes tonight: from level 4 a wave on its usual cadence (never announced, and never quite safe), otherwise strays. */
  tonightThreat(): Threat | null {
    const c = this.corrupt;
    if (c.cleansed) return this.rng.chance(1 / 3) ? this.rollThreat() : null;
    if (this.town.level >= WAVE_LEVEL) {
      if (c.nextWaveDay === null) c.nextWaveDay = this.day + this.rng.int(8, 12);
      if (this.day >= c.nextWaveDay || this.rng.chance(0.04)) return this.makeWave();
    }
    return this.rollThreat();
  }

  /** A wave from the corrupted tower, sized by its age, the town's level and the waves that got through before. */
  makeWave(): Threat {
    const c = this.corrupt;
    const st = towerStage(c.age);
    let count = Math.min(10, 4 + st + 2 * c.stacked + Math.floor(this.town.level / 4));
    const enemies: EnemyType[] = [];
    let behemoths = 0;
    for (let i = 0; i < count; i++) {
      if (st >= 2 && behemoths < 2 && this.rng.chance(0.2)) { enemies.push('behemoth'); behemoths++; continue; }
      enemies.push(st >= 1 && this.rng.chance(0.3) ? 'skulker' : 'husk');
    }
    // The palisade guards cut some down before anyone else arrives. Skulkers slip past them.
    const thin = Math.max(0, Math.min(count - 2, Math.round(this.townGuardPower() * 1.5)));
    let thinned = 0;
    for (let i = enemies.length - 1; i >= 0 && thinned < thin; i--) if (enemies[i] !== 'skulker') { enemies.splice(i, 1); thinned++; }
    count = enemies.length;
    return { enemies, floor: towerFloor(c.age), weak: false, beasts: false, wave: true, thinned, difficulty: WAVE_DIFFICULTY };
  }

  private threatName(t: Threat): string {
    const n = t.enemies.length;
    if (t.wave) return `a wave of ${n} from ${this.corrupt.name}`;
    return t.beasts ? `${n} corruption beasts and river tuskers` : `${n} corruption beasts`;
  }

  /** The town on its map: walls, buildings, homes, the river and the road from the Spire. */
  townMap(): TownMap {
    return buildTownMap({ buildings: this.town.buildings.map((b) => b.defId), level: this.town.level, people: this.living().length });
  }

  /** The town you are standing in, for the map and the side panel. */
  view(): TownView {
    const t = this.playerTown();
    if (!t) {
      return { id: null, name: this.town.name, level: this.town.level, reserve: this.town.reserve, buildings: this.town.buildings, people: this.living(),
        fromTown: this.slimeFromTown(), depth: this.slimeDepthAtTown(), hill: false, map: this.townMap(), heart: this.heart };
    }
    const people = this.residents(t.id);
    const map = buildTownMap({ buildings: t.buildings.map((b) => b.defId), level: Math.max(1, t.level), people: people.length, hill: true });
    const active = !this.corrupt.cleansed;
    return { id: t.id, name: t.name, level: t.level, reserve: t.reserve, buildings: t.buildings, people,
      fromTown: active ? Math.max(0, t.hours - t.slime) : 99, depth: active ? Math.max(0, t.slime - t.hours) : 0, hill: true, map, heart: t.heart };
  }

  /** The ground at the east gate where tonight's fight happens. */
  private nightGround(seed: number): NightGround {
    return nightGround(this.townMap(), (seed ^ 0x9e3779b9) >>> 0, this.slimeFromTown(), this.slimeDepthAtTown());
  }

  /** Stand watch tonight instead of sleeping. Returns the fight if something comes. */
  standWatch(): Battle | null {
    if (this.phase !== 'town' || this.climbedToday) throw new Error('Only on a day you skipped the tower.');
    if (this.playerTown()) throw new Error('Your being here keeps this town safe tonight.');
    if (this.time < DINNER) this.spend(DINNER - this.time);
    this.resolveNpcClimbs();
    const threat = this.tonightThreat();
    this.night = { threat, watch: threat ? undefined : 'quiet' };
    if (!threat) return null;
    const me = this.player();
    // The heroes on guard tonight fight beside you.
    const crew = [me, ...this.guards().slice(0, 3)];
    this.night.with = crew.slice(1).map((p) => p.id);
    this.trip = newTrip();
    this.tripHours = 0;
    this.watching = true;
    this.phase = 'tower';
    this.party = crew.map((p) => p.id);
    const seed = (this.seed ^ Math.imul(this.day, 0x27d4eb2d) ^ this.rng.int(0, 0xffff)) >>> 0;
    this.battle = new Battle(crew.map((p) => p.hero!), threat.floor, seed, {
      guard: { enemies: threat.enemies, ground: this.nightGround(seed) }, difficulty: threat.difficulty ?? NIGHT_DIFFICULTY, heroes: crew.map((p) => ({ bonus: this.tripBonus(p) })), trip: this.trip, aura: this.townAura(),
    });
    if (threat.wave) this.battle.log.push({ kind: 'info', text: `It's a wave from ${this.corrupt.name}!${threat.thinned ? ` The palisade guards cut down ${threat.thinned} first.` : ''}` });
    return this.battle;
  }

  /** Ends your night watch fight. The day then ends as usual. */
  private endWatch(b: Battle): void {
    this.night!.watch = b.phase === 'cleared' ? 'repelled' : b.phase === 'lost' ? 'lost' : 'fled';
    this.dropFallenFromParty(b);
    for (const u of b.units) if (u.kind === 'enemy' && u.enemyType && !this.seenEnemies.includes(u.enemyType)) this.seenEnemies.push(u.enemyType);
    this.battle = null;
    this.trip = null;
    this.watching = false;
    this.party = [this.playerId];
    this.phase = 'town';
    if (this.player().gone) this.onPlayerFell();
  }

  /** NPC guards fight off-screen with the same rules as climbs. Returns whether they held. */
  private npcDefend(guards: Person[], threat: Threat, out?: OutTown): { held: boolean; lines: string[] } {
    const seed = (this.seed ^ Math.imul(this.day, 0x165667b1) ^ this.rng.int(0, 0xffff)) >>> 0;
    const outDrain = out ? slimeDrain(Math.max(0, out.slime - out.hours)) : 0;
    const b = new Battle(guards.map((p) => p.hero!), threat.floor, seed, {
      guard: { enemies: threat.enemies, ground: out ? undefined : this.nightGround(seed) }, difficulty: threat.difficulty ?? NIGHT_DIFFICULTY, heroes: guards.map((p) => ({ bonus: trainingBonus(p) })),
      aura: out ? (outDrain > 0 ? { drain: outDrain, slow: 0 } : undefined) : this.townAura(),
    });
    let fled = false;
    for (let t = 0; t < 60 && b.phase === 'player'; t++) {
      smartTurn(b);
      if (b.phase !== 'player') break;
      if (b.livingHeroes().some((u) => u.hp < u.maxHp * 0.3)) { fled = true; break; }
    }
    const names = guards.map((p) => p.name.split(' ')[0]).join(' and ');
    const fallen = guards.filter((p) => b.fallen.includes(p.hero!));
    for (const p of fallen) this.onFall(p);
    const alive = guards.filter((p) => !fallen.includes(p));
    if (b.phase === 'cleared') {
      for (const p of alive) this.cashIn(p, alive.map((x) => x.id));
      return { held: true, lines: [`${names} met ${this.threatName(threat)} ${out ? 'in the lanes' : 'at the palisade'} and drove them off.`] };
    }
    if (b.phase === 'lost') return { held: false, lines: [`${names} fell defending ${out ? out.name : 'the palisade'}.`] };
    void fled;
    return { held: false, lines: [`${names} had to fall back from ${this.threatName(threat)}.`] };
  }

  /** The town pays for a night no one stopped. */
  private nightDamage(threat: Threat, half: boolean): string[] {
    const lines: string[] = [];
    const share = (0.2 + this.rng.next() * 0.2) * (half ? 0.5 : 1);
    const lost = Math.round(this.town.reserve * share);
    this.town.reserve -= lost;
    lines.push(`${threat.beasts ? 'Beasts and tower things' : 'Tower things'} got inside the palisade and tore at the fountain. ${lost} Value is gone.`);
    const folk = this.townsfolk().filter((p) => isAdult(p));
    if (folk.length && this.rng.chance(half ? 0.25 : 0.5)) {
      const v = this.rng.pick(folk);
      if (this.rng.chance(half ? 0.02 : 0.05)) {
        v.gone = 'killed';
        lines.push(`${v.name} was killed in the attack.`);
        this.notices.push(`${v.name} was killed when tower things got into ${this.town.name} in the night.`);
        this.moments.push({ day: this.day, time: this.time, text: `${v.name} was killed in a night attack. The town buries them by the fountain.`, who: [v.id], big: true });
        for (const o of this.living()) if (feeling(o, v.id) > 20) o.mood = Math.max(0, o.mood - 15);
      } else {
        v.injuredDays = 3;
        v.mood = Math.max(0, v.mood - 10);
        lines.push(`${v.name} was hurt and will be off work for 3 days.`);
      }
    }
    return lines;
  }

  /** What happens at the palisade tonight. */
  private resolveNight(): { lines: string[]; through: boolean } {
    const night = this.night ?? { threat: this.tonightThreat() };
    const guards = this.guards().filter((g) => !(night.with ?? []).includes(g.id) && !g.gone);
    const watched = night.watch !== undefined;
    const heroGuarded = guards.length > 0 || watched;
    this.nightsUnguarded = heroGuarded ? 0 : this.nightsUnguarded + 1;
    if (!heroGuarded) for (const p of this.townsfolk()) p.mood = Math.max(0, p.mood - 2);
    const t = night.threat;
    const L = Math.max(1, this.town.level);
    const t0 = night.threat;
    const waveDone = (held: boolean) => {
      if (!t0?.wave) return;
      const c = this.corrupt;
      c.lastWaveDay = this.day;
      c.nextWaveDay = this.day + this.rng.int(8, 12);
      if (held) c.stacked = 0;
      else c.stacked += 1;
    };
    const bounty = (who: Person[]) => {
      waveDone(true);
      const v = (t0?.wave ? 20 : 10) * L;
      this.town.reserve += v;
      this.town.lifetimeDeposits += v;
      for (const f of this.townsfolk()) for (const g of who) adjustFeeling(f, g.id, 2);
      return v;
    };
    const prefix = t?.wave ? [`A wave came from ${this.corrupt.name}.${t.thinned ? ` The palisade guards cut down ${t.thinned} before the fight.` : ''}`] : [];
    if (!t) return { lines: [watched ? 'You stood watch all night. Nothing came.' : guards.length ? `${guards.map((p) => p.name.split(' ')[0]).join(' and ')} stood watch. A quiet night.` : 'A quiet night.'], through: false };
    if (night.watch === 'repelled') return { lines: [...prefix, `You${night.with?.length ? ' and the guards' : ''} drove off ${this.threatName(t)}. The town adds a bounty of ${bounty([this.player(), ...(night.with ?? []).map((id) => this.person(id)).filter((p) => !p.gone)])} Value to the fountain.`], through: false };
    const lines: string[] = [...prefix];
    if (night.watch === 'fled' || night.watch === 'lost') lines.push(night.watch === 'fled' ? 'You fell back behind the palisade.' : 'The watch fell.');
    if (guards.length) {
      const r = this.npcDefend(guards, t);
      lines.push(...r.lines);
      if (r.held) { lines.push(`The town adds a bounty of ${bounty(guards.filter((g) => !g.gone))} Value.`); return { lines, through: false }; }
      waveDone(false);
      lines.push(...(t.wave ? this.waveDamage(t, true) : this.nightDamage(t, true)));
      return { lines, through: true };
    }
    const folkGuards = this.living().filter((p) => p.workplace === 'palisade' && (p.job === 'guard' || p.job === 'captain') && !(p.injuredDays ?? 0));
    if (!t.wave && t.weak && this.townGuardPower() >= 0.5 && folkGuards.length) {
      for (const f of this.townsfolk()) for (const g of folkGuards) if (f !== g) adjustFeeling(f, g.id, 1);
      lines.push(`${folkGuards.map((p) => p.name.split(' ')[0]).join(' and ')} held the palisade against ${this.threatName(t)}.`);
      return { lines, through: false };
    }
    lines.push(`No hero stood watch when ${this.threatName(t)} came.`);
    waveDone(false);
    lines.push(...(t.wave ? this.waveDamage(t, false) : this.nightDamage(t, false)));
    return { lines, through: true };
  }

  /** A wave that gets through: a big bite of the fountain, damaged buildings, people hurt or killed. Two in a row reach the fountain. */
  private waveDamage(t: Threat, half: boolean): string[] {
    const lines: string[] = [];
    const lost = Math.round(this.town.reserve * (0.35 + this.rng.next() * 0.2) * (half ? 0.6 : 1));
    this.town.reserve -= lost;
    lines.push(`The wave broke into ${this.town.name}. ${lost} Value is gone from the fountain.`);
    const sab = t.enemies.filter((e) => e === 'skulker').length > 0 ? 1 : 0;
    const targets = this.town.buildings.filter((b) => b.defId !== 'houses' && !(b.damaged ?? 0));
    for (let i = 0; i < Math.min(targets.length, (half ? 1 : this.rng.int(1, 2)) + sab); i++) {
      const b = this.rng.pick(targets.filter((x) => !(x.damaged ?? 0)));
      if (!b) break;
      b.damaged = 5;
      lines.push(`The ${buildingDef(b.defId).name.toLowerCase()} was ${sab && i === 0 ? 'sabotaged' : 'smashed'}. No work there for 5 days.`);
    }
    const folk = this.townsfolk().filter((p) => isAdult(p) && !p.gone);
    for (let i = 0; i < (half ? 1 : this.rng.int(1, 3)) && folk.length; i++) {
      const v = folk.splice(this.rng.int(0, folk.length - 1), 1)[0];
      if (this.rng.chance(0.12)) {
        v.gone = 'killed';
        lines.push(`${v.name} was killed.`);
        this.notices.push(`${v.name} was killed when a wave from ${this.corrupt.name} broke into ${this.town.name}.`);
        this.moments.push({ day: this.day, time: this.time, text: `${v.name} was killed in a corruption wave.`, who: [v.id], big: true });
        for (const o of this.living()) if (feeling(o, v.id) > 20) o.mood = Math.max(0, o.mood - 15);
      } else {
        v.injuredDays = 4;
        v.mood = Math.max(0, v.mood - 12);
        lines.push(`${v.name} was hurt and will be off work for 4 days.`);
      }
    }
    return lines;
  }

  /** A corruption heart takes root over the town's fountain. Kill it and deposit, or the town falls.
   *  Only the corruption itself can do this, creeping over a level 0 town; its soldiers cannot. */
  growHeart(why: string): void {
    if (this.heart) return;
    this.heart = { due: this.day + HEART_DAYS, down: false, paid: 0, need: 1 };
    this.notices.push(`${why} A corruption heart takes root over the fountain of ${this.town.name}. Kill it, then deposit anything at the fountain to take it back, within ${HEART_DAYS} days, or the town falls.`);
    this.moments.push({ day: this.day, time: this.time, text: 'A corruption heart grows over the fountain.', who: [], big: true });
  }

  // ---------- raids ----------

  canRaid(): { ok: boolean; reason?: string } {
    if (this.corrupt.cleansed) return { ok: false, reason: `${cap(this.corrupt.name)} is cleansed.` };
    return this.canEnterTower();
  }

  /** Walk out to the corrupted tower with your party and fight through its outskirts. */
  startRaid(): Battle {
    const can = this.canRaid();
    if (!can.ok) throw new Error(can.reason);
    const party = this.partyPeople();
    this.trip = newTrip();
    this.tripHours = this.corrupt.hours;
    this.climbedToday = true;
    this.splitToday = false;
    this.climbedWith = party.map((p) => p.id);
    this.phase = 'tower';
    this.raid = 'outskirts';
    const c = this.corrupt;
    const st = towerStage(c.age);
    const enemies: EnemyType[] = [];
    for (let i = 0; i < 4 + st; i++) enemies.push(st >= 2 && i === 0 ? 'behemoth' : st >= 1 && this.rng.chance(0.3) ? 'skulker' : 'husk');
    this.battle = new Battle(party.map((p) => p.hero!), towerFloor(c.age), this.floorSeed(77), {
      guard: { enemies }, aura: auraFor(this.slime(), false), difficulty: 1, heroes: party.map((p) => ({ bonus: this.tripBonus(p) })), trip: this.trip,
    });
    this.spend(Math.max(0, 9 * 60 - this.time));
    return this.battle;
  }

  /** After the outskirts: push on to the heart. */
  raidOn(): Battle {
    const b = this.battle;
    if (!b || this.raid !== 'outskirts' || b.phase !== 'cleared') throw new Error('Clear the outskirts first.');
    this.dropFallenFromParty(b);
    const party = this.partyPeople();
    const c = this.corrupt;
    const st = towerStage(c.age);
    const enemies: EnemyType[] = ['heart'];
    for (let i = 0; i < 1 + st; i++) enemies.push('husk');
    if (st >= 2) enemies.push('behemoth');
    const opts: HeroOptions[] = party.map((p) => {
      const u = b.heroUnits().find((x) => b.heroOf(x) === p.hero);
      return { bonus: this.tripBonus(p), carry: u ? { hp: u.hp, mp: u.mp } : undefined };
    });
    this.raid = 'heart';
    this.battle = new Battle(party.map((p) => p.hero!), towerFloor(c.age), this.floorSeed(78), {
      guard: { enemies }, aura: auraFor(this.slime(), true), difficulty: 1, heroes: opts, trip: this.trip!,
    });
    return this.battle;
  }

  canAttackHeart(): { ok: boolean; reason?: string } {
    const h = this.heartHere();
    if (!h || h.down) return { ok: false, reason: 'There is no heart to fight.' };
    return this.canEnterTower();
  }

  /** Fight the heart grown over the town's own fountain. */
  attackHeart(): Battle {
    const can = this.canAttackHeart();
    if (!can.ok) throw new Error(can.reason);
    const party = this.partyPeople();
    this.trip = newTrip();
    this.tripHours = 2;
    this.climbedToday = true;
    this.climbedWith = party.map((p) => p.id);
    this.phase = 'tower';
    this.raid = 'fountainHeart';
    const out = this.playerTown();
    const depth = out ? Math.max(0, out.slime - out.hours) : this.slimeDepthAtTown();
    this.battle = new Battle(party.map((p) => p.hero!), 2 + (out ? out.level : this.town.level), this.floorSeed(79), {
      guard: { enemies: ['heart', 'husk', 'husk'] }, aura: { drain: Math.max(0.02, slimeDrain(depth + 0.5)), slow: 0 }, difficulty: 1, heroes: party.map((p) => ({ bonus: this.tripBonus(p) })), trip: this.trip,
    });
    return this.battle;
  }

  private endRaid(b: Battle): void {
    const c = this.corrupt;
    if (this.raid === 'heart' && b.phase === 'cleared') {
      c.age = Math.max(0, c.age - 20);
      c.lastRaidDay = this.day;
      c.slime = Math.max(0, this.slime() - 1.5);
      c.reach = Math.max(0, (c.reach ?? c.slime) - 1.5);
      c.exposedUntil = this.day;
      if (c.nextWaveDay !== null) c.nextWaveDay += 7;
      this.notices.push(`The heart of ${c.name} is down, and its fountain lies open in front of you. Deposit anything at all from your bag there before you leave and the tower is cleansed for good: a new town starts with what you put in. Leave it, and the heart grows back.`);
      this.moments.push({ day: this.day, time: this.time, text: `Heroes of ${this.town.name} brought down the heart of ${c.name}.`, who: this.climbedWith, big: true });
    } else if (this.raid === 'outskirts' && b.phase === 'cleared') {
      c.age = Math.max(0, c.age - 3);
      c.lastRaidDay = this.day;
      c.slime = Math.max(0, this.slime() - 0.25);
      c.reach = Math.max(0, (c.reach ?? c.slime) - 0.25);
      this.notices.push(`You cleared the outskirts of ${c.name}. It and its slime shrink back a little.`);
    } else if (this.raid === 'fountainHeart' && b.phase === 'cleared' && this.heartHere()) {
      const h = this.heartHere()!;
      h.down = true;
      this.notices.push(`The heart over the fountain is dead. Deposit anything at the fountain before day ${h.due} to take it back (100 or more keeps the town fed tomorrow).`);
    }
    this.raid = null;
  }

  /** While the corrupted tower's heart is down, carry gear out and deposit it in its fountain. */
  /** With the heart down, anything at all deposited in the corrupted tower's fountain cleanses it. A new town
   *  starts there, its fountain holding exactly what went in. */
  depositCorrupt(itemIds: string[]): number {
    const c = this.corrupt;
    if (!this.canCleanse()) return 0;
    const hero = this.playerHero();
    const items = hero.inventory.filter((i) => itemIds.includes(i.id));
    const total = items.reduce((n, i) => n + i.value, 0);
    if (total <= 0) return 0;
    for (const i of items) discard(hero, i.id);
    c.cleansePaid = total;
    c.cleansed = true;
    c.stacked = 0;
    c.nextWaveDay = null;
    c.cleansedCount = (c.cleansedCount ?? 0) + 1;
    // New corrupted towers will come with the world map; for now the slime simply recedes.
    c.nextSpireDay = null;
    const t = this.foundTown(total);
    this.notices.push(`${cap(c.name)} is cleansed! Its fountain runs clear again with the ${total} Value you put in, and a new town can grow around it: ${t.name}. For now it is empty houses on the hills. Townsfolk may ask to move there.`);
    this.moments.push({ day: this.day, time: this.time, text: `${cap(c.name)} was cleansed, and ${t.name} was founded around its fountain.`, who: [this.playerId], big: true });
    for (const p of this.townsfolk()) adjustFeeling(p, this.playerId, 10);
    return total;
  }

  /** The corrupted tower's fountain is open: its heart is down today. */
  canCleanse(): boolean {
    const c = this.corrupt;
    return this.phase === 'town' && !c.cleansed && c.exposedUntil >= this.day;
  }

  /** A new town around a cleansed fountain. It starts with houses and nobody in them. */
  private foundTown(value: number): OutTown {
    const n = this.outposts.length;
    const L = levelFor(value);
    const t: OutTown = {
      id: `town-${n + 1}`, name: OUTPOST_NAMES[n % OUTPOST_NAMES.length] + (n >= OUTPOST_NAMES.length ? ` ${Math.floor(n / OUTPOST_NAMES.length) + 1}` : ''),
      level: L, reserve: value, lifetimeDeposits: value, buildings: [], peak: Math.max(1, L), founded: this.day,
      hours: 6, slime: 0, heart: null, nightsUnguarded: 0, pos: this.corrupt.pos ? { ...this.corrupt.pos } : undefined,
    };
    this.outpostBuildings(t);
    this.outposts.push(t);
    return t;
  }

  /** An outpost has the buildings of its level, and loses them as it drops. */
  private outpostBuildings(t: OutTown): void {
    const want = new Set<string>();
    for (let k = 1; k <= Math.max(1, t.level); k++) for (const id of OUTPOST_BUILDINGS[k] ?? []) want.add(id);
    t.buildings = t.buildings.filter((b) => want.has(b.defId));
    for (const id of want) if (!t.buildings.some((b) => b.defId === id)) t.buildings.push({ defId: id, level: 1, age: 0, addedAt: this.day });
    for (const b of t.buildings) b.level = Math.max(1, Math.min(5, t.level));
  }

  outpost(id: string): OutTown {
    const t = this.outposts.find((x) => x.id === id);
    if (!t) throw new Error(`No town ${id}`);
    return t;
  }

  canTravel(): { ok: boolean; reason?: string } {
    if (this.phase !== 'town') return { ok: false, reason: 'Not now.' };
    if (this.climbedToday) return { ok: false, reason: 'The road takes a whole day. Set out in the morning, before you climb.' };
    if (this.time >= TOWER_CLOSES) return { ok: false, reason: 'Too late in the day to set out.' };
    return { ok: true };
  }

  /** Travel takes the day: you arrive in time for dinner, and the town you left runs on its own. */
  travelTo(townId: string | null): void {
    const can = this.canTravel();
    if (!can.ok) throw new Error(can.reason);
    const me = this.player();
    if ((me.townId ?? null) === townId) return;
    const dest = townId ? this.outpost(townId) : null;
    if (dest?.fallen) throw new Error('That town is gone.');
    const days = this.legDays(me.townId ?? null, townId);
    const hours = this.legHours(me.townId ?? null, townId);
    this.climbedToday = true;
    this.party = [this.playerId];
    this.spend(Math.max(0, DINNER - this.time));
    if (days > 1) {
      // A night camped by the road: neither town has you.
      me.townId = ROAD;
      this.endDay();
      if ((this.phase as WorldPhase) !== 'town') return;
      this.climbedToday = true;
      this.spend(Math.max(0, DINNER - this.time));
    }
    if (townId) me.townId = townId;
    else delete me.townId;
    this.notices.push(`${days > 1 ? `Two long days on the road (${hours} hours), with a night camped by the way.` : `A long day on the road (${hours} hours).`} You reach ${dest ? dest.name : this.town.name} as the lamps are lit.`);
  }

  /** Name, level and fountain of the town you are in. */
  hereName(): string {
    return this.playerTown()?.name ?? this.town.name;
  }

  /** People of the town you are in, you included. */
  hereFolk(): Person[] {
    const t = this.playerTown();
    return t ? this.people.filter((p) => !p.gone && (p.townId === t.id)) : this.living();
  }

  /** Each day the corrupted tower grows, faster when nobody pushes back; an open fountain closes; a heart's deadline runs. */
  private corruptionTick(): void {
    const c = this.corrupt;
    if (!c.cleansed) {
      c.age += 1 + (this.day - c.lastRaidDay > 20 ? 0.5 : 0);
      if (c.exposedUntil > 0 && c.exposedUntil === this.day - 1) this.notices.push(`The heart of ${c.name} has grown back over its fountain.`);
    } else if (c.nextSpireDay != null && this.day >= c.nextSpireDay) {
      this.newSpire();
    }
    for (const b of this.town.buildings) if ((b.damaged ?? 0) > 0) b.damaged! -= 1;
    this.slimeTick();
    const h = this.heart;
    if (h && this.day > h.due) {
      this.phase = 'fallen';
      this.notices.push(`The corruption heart was not cleared in time. ${this.town.name} has fallen, and its tower now feeds the corruption.`);
    }
  }

  /** Weeks after a cleansing, a new corrupted tower takes root farther off, about six hours from every town. */
  private newSpire(): void {
    const old = this.corrupt;
    const n = old.cleansedCount ?? 1;
    const name = NEXT_SPIRES[(n - 1) % NEXT_SPIRES.length];
    this.corrupt = {
      name, hours: 6, age: 10, lastRaidDay: this.day, stacked: 0, nextWaveDay: null, lastWaveDay: null, exposedUntil: 0, cleansePaid: 0,
      cleansed: false, slime: SLIME_START, slimeBand: 'far', cleansedCount: n, nextSpireDay: null, reach: SLIME_START,
    };
    this.placeSpire(6);
    for (const t of this.outposts) if (!t.fallen) { t.hours = this.slimeHoursTo(t.pos); t.slime = SLIME_START; t.slimeBand = 'far'; }
    this.notices.push(`Travellers bring bad news: a new corrupted tower, ${name}, has taken root in the wilds, about six hours from ${this.outposts.some((t) => !t.fallen) ? 'each of your towns' : this.town.name}. Its slime will start to spread.`);
    this.moments.push({ day: this.day, time: this.time, text: `${cap(name)} took root.`, who: [], big: true });
  }

  /** Places a later corrupted tower away from every town, about this many hours of slime from the first. */
  private placeSpire(hours: number): void {
    const r = this.region();
    const c = this.corrupt;
    c.pos = placeTower(r, hours, this.seed ^ Math.imul(this.day, 0x9e3779b1), [r.home, ...this.outposts.map((t) => t.pos).filter((p): p is Pt => !!p)]);
    c.hours = Math.max(2, this.slimeHoursTo(r.home));
  }

  /** Hours of slime from the corrupted tower to a spot. */
  private slimeHoursTo(p?: Pt): number {
    const r = this.region();
    if (!p || !this.corrupt.pos) return 6;
    return Math.round(slimeField(r, this.corrupt.pos)[p.y * r.w + p.x] * 10) / 10;
  }

  /** A night in a town you are not living in (or are): its heroes climb and guard, its fountain pays upkeep, the
   *  slime presses on it, and people come and go. Same fountain rules as the first town. */
  private outpostNight(t: OutTown): void {
    const news: string[] = [];
    const folk = () => this.residents(t.id);
    const meHere = this.player().townId === t.id;
    const c = this.corrupt;
    const active = !c.cleansed;
    // Heroes: one stays on guard when there are two or more; the rest climb the tower beside the fountain.
    const heroes = folk().filter((p) => p.role === 'hero' && !p.isPlayer && p.hero);
    let guard = heroes.filter((p) => p.assignment === 'guard' && !this.climbedWith.includes(p.id));
    const free = heroes.filter((p) => p.assignment === 'climb' && !this.climbedWith.includes(p.id) && !guard.includes(p));
    if (!guard.length && free.length >= 2 && !meHere) {
      const cands = free.filter((p) => !p.assignmentSet).sort((a, b) => a.personality.courage - b.personality.courage);
      if (cands.length) guard = [cands[0]];
    }
    let climbers = free.filter((p) => !guard.includes(p));
    const hr = this.heartFight(climbers, t);
    if (hr) { news.push(hr.report.text); climbers = climbers.filter((p) => !hr.went.includes(p)); }
    for (const g of this.npcParties(climbers)) news.push(this.npcPartyClimb(g).text);
    // Tonight's threat. You being here keeps it safe, unless you spent the day in the tower.
    const room = Math.max(1, t.level);
    if (t.reserve > 0 || folk().length) {
      const chance = threatChance(room, t.nightsUnguarded, t.reserve, 0) * (active ? 1 : 1 / 3);
      const watched = meHere && !this.climbedToday;
      const guarded = watched || guard.some((g) => !g.gone);
      t.nightsUnguarded = guarded ? 0 : t.nightsUnguarded + 1;
      if (this.rng.chance(chance)) {
        const count = 2 + Math.floor(room / 3) + Math.min(3, Math.floor(t.nightsUnguarded / 2));
        const threat: Threat = { enemies: Array.from({ length: count }, () => 'husk' as EnemyType), floor: room, weak: count <= 2, beasts: false };
        if (watched) news.push(`Tower things came to the edge of town in the night. Seeing you there, they slunk off.`);
        else {
          let held = false;
          const gs = guard.filter((g) => !g.gone);
          if (gs.length) { const r = this.npcDefend(gs, threat, t); news.push(...r.lines); held = r.held; }
          if (!held) {
            const lost = Math.round(t.reserve * (0.2 + this.rng.next() * 0.2) * (gs.length ? 0.5 : 1));
            t.reserve -= lost;
            news.push(`Tower things got in and tore at the fountain. ${lost} Value is gone.`);
            const adults = folk().filter((p) => !p.isPlayer && isAdult(p));
            if (adults.length && this.rng.chance(0.4)) {
              const v = this.rng.pick(adults);
              v.injuredDays = 3;
              v.mood = Math.max(0, v.mood - 10);
              news.push(`${v.name} was hurt.`);
            }
          }
        }
      } else if (guarded) news.push(watched ? 'A quiet night.' : `${guard.map((g) => g.name.split(' ')[0]).join(' and ')} stood watch. A quiet night.`);
    }
    // Upkeep, then the level follows the fountain.
    const cost = upkeep(t.level);
    if (t.reserve < cost && t.level > 0) news.push(`The fountain could not cover the ${cost} Value upkeep.`);
    t.reserve = Math.max(0, t.reserve - cost);
    const before = t.level;
    t.level = levelFor(t.reserve);
    if (t.level !== before) {
      this.outpostBuildings(t);
      const up = t.level > before;
      const msg = up ? `${t.name} grows to level ${t.level}.` : t.level === 0 ? `${t.name}'s fountain is empty. It is level 0, and nothing holds the slime back there.` : `${t.name} drops to level ${t.level}.`;
      news.push(msg);
      this.notices.push(msg);
      t.peak = Math.max(t.peak, t.level);
    }
    // The slime presses on this town too, from the same corrupted tower.
    if (active) {
      const spread = slimeSpread(c.age, this.day - c.lastRaidDay);
      const edge = t.hours - pushRadius(t.level);
      let s = t.slime;
      if (t.level <= 0) s = Math.min(t.hours + 1, s + Math.max(spread, SLIME_UNRESISTED));
      else if (s > edge) s = Math.max(edge, s - 0.25);
      else s = Math.min(edge, s + spread);
      t.slime = Math.round(s * 1000) / 1000;
    } else t.slime = Math.max(0, t.slime - 0.25);
    const band = slimeBandFor(t.hours - t.slime);
    if (active && band !== (t.slimeBand ?? 'far')) {
      const msg: Record<SlimeBand, string> = {
        far: `The slime has drawn back from ${t.name}.`, horizon: `The purple slime is on the hills in sight of ${t.name}.`,
        doorstep: `The purple slime has reached the edge of ${t.name}.`, inTown: `The purple slime is in the lanes of ${t.name}.`,
      };
      this.notices.push(msg[band]);
      news.push(msg[band]);
    }
    t.slimeBand = band;
    // An empty town just sits empty. With people living there, the slime over an empty fountain grows a heart.
    if (active && t.level <= 0 && t.slime >= t.hours && !t.heart && folk().length) {
      t.heart = { due: this.day + HEART_DAYS, down: false, paid: 0, need: 1 };
      this.notices.push(`A corruption heart takes root over the fountain of ${t.name}. Kill it, then deposit anything there within ${HEART_DAYS} days, or the town falls.`);
    }
    if (t.heart && this.day >= t.heart.due) {
      t.fallen = true;
      const fled = folk();
      for (const p of fled) delete p.townId;
      this.notices.push(`The heart over ${t.name}'s fountain was not cleared in time. The town has fallen to the corruption.${fled.length ? ` Its people (${fled.map((p) => p.name.split(' ')[0]).join(', ')}) flee back to ${this.town.name}.` : ''}`);
      this.moments.push({ day: this.day, time: this.time, text: `${t.name} fell to the corruption.`, who: fled.map((p) => p.id), big: true });
      t.news = news;
      return;
    }
    // People: the slime frightens them, moods settle, the hurt mend.
    for (const p of folk()) {
      if (p.isPlayer) continue;
      if ((p.injuredDays ?? 0) > 0) p.injuredDays! -= 1;
      p.mood += (50 - p.mood) * 0.1 + (band === 'inTown' ? -3 : band === 'doorstep' ? -1 : 0);
      p.mood = Math.max(0, Math.min(100, Math.round(p.mood)));
      if (active && !p.gone && this.rng.chance(this.fleeChance(p, band))) {
        p.gone = 'left';
        news.push(`${p.name} couldn't stand the slime and left.`);
      }
    }
    // Strangers sometimes settle in a town with houses standing empty.
    if (t.level >= 1 && folk().length < 8 + 5 * t.level && this.rng.chance(0.05)) {
      const st = this.stranger(t.id);
      news.push(`${st.name}, a stranger off the road, found an empty house in ${t.name} and stayed.`);
    }
    // The tower here sends heroes the same way as at home.
    if (t.level >= 1 && this.rng.chance(arrivalChance(t.level, folk().filter((p) => p.role === 'hero').length))) {
      const cands = folk().filter((p) => p.role === 'townsfolk' && years(p) >= 16 && years(p) <= 45);
      if (cands.length && this.rng.chance(0.4)) {
        const pick = this.rng.pick(cands);
        this.awaken(pick);
        news.push(`${pick.name} woke up a hero.`);
      } else {
        const gender: Gender = this.rng.chance(0.5) ? 'f' : 'm';
        const p = this.spawnHero(`${this.rng.pick(STRANGER_NAMES[gender])} ${this.rng.pick(STRANGER_NAMES.last)}`, gender, false);
        p.townId = t.id;
        this.people.push(p);
        const msg = `The tower at ${t.name} flared, and ${p.name} stumbled out: a new hero, a ${CLASSES[p.hero!.classId].name}.`;
        news.push(msg);
        this.notices.push(msg);
      }
    }
    if (!news.length) news.push('A quiet day.');
    t.news = news;
  }

  /** A newcomer off the road: a plain townsperson. */
  stranger(townId?: string): Person {
    const gender: Gender = this.rng.chance(0.5) ? 'f' : 'm';
    const p: Person = {
      id: `folk-${this.day}-${this.rng.int(0, 99999)}`, name: `${this.rng.pick(STRANGER_NAMES[gender])} ${this.rng.pick(STRANGER_NAMES.last)}`, gender,
      age: this.rng.int(18, 50) * DAYS_PER_YEAR, role: 'townsfolk', job: null, workplace: null, personality: randomPersonality(this.rng),
      proficiency: rollProficiency(this.rng, {}), coins: this.rng.int(5, 25), mood: 55, ageLimit: 80, feelings: {}, bonds: {}, outOfWorkDays: 0,
      assignment: 'rest', isPlayer: false, wish: 'wants somewhere to start over', secret: 'left something behind on the road', lastTalkDay: -1,
    };
    if (townId) p.townId = townId;
    this.people.push(p);
    return p;
  }

  /** Townsfolk of the first town who might ask to move: the restless, the curious and the brave. */
  private offerSettlers(): void {
    this.settlerOffers = this.settlerOffers.filter((o) => o.until >= this.day + 1 && !this.person(o.personId).gone && !this.person(o.personId).townId);
    const open = this.outposts.filter((t) => !t.fallen && t.level >= 1);
    if (!open.length || this.settlerOffers.length >= 3 || !this.rng.chance(0.2)) return;
    const t = this.rng.pick(open);
    const homeHeroes = this.heroes().filter((p) => !p.isPlayer);
    const cands = this.living().filter((p) => !p.isPlayer && isAdult(p) && (p.role === 'townsfolk' || (p.role === 'hero' && homeHeroes.length > 1)) && p.job !== 'mayor'
      && !this.settlerOffers.some((o) => o.personId === p.id));
    if (!cands.length) return;
    const weight = (p: Person) => Math.pow(p.personality.curiosity + p.personality.courage + (p.job ? 0 : 0.6) + (p.mood < 40 ? 0.4 : 0), 3);
    const total = cands.reduce((n, p) => n + weight(p), 0);
    let x = this.rng.next() * total;
    let pick = cands[0];
    for (const p of cands) { x -= weight(p); if (x <= 0) { pick = p; break; } }
    this.settlerOffers.push({ personId: pick.id, townId: t.id, until: this.day + 3 });
    const fam = this.household(pick).length - 1;
    this.notices.push(`${pick.name} asks if they could move to ${t.name}${fam ? `, with their family` : ''}. (See Your towns.)`);
  }

  /** Someone and the spouse and young children who would go with them. */
  household(p: Person): Person[] {
    return [p, ...this.living().filter((o) => o !== p && !o.isPlayer && o.role !== 'hero' && (o.bonds[p.id] === 'spouse' || p.bonds[o.id] === 'spouse' || (o.parents?.includes(p.id) && !isAdult(o))))];
  }

  acceptSettler(personId: string): string {
    const o = this.settlerOffers.find((x) => x.personId === personId);
    if (!o) throw new Error('No such offer.');
    const t = this.outpost(o.townId);
    const p = this.person(personId);
    const moving = this.household(p);
    for (const m of moving) {
      m.townId = t.id;
      if (m.role !== 'hero') { m.job = null; m.workplace = null; }
      this.party = this.party.filter((x) => x !== m.id);
      if (this.guardDuty === m.id) this.guardDuty = null;
    }
    this.settlerOffers = this.settlerOffers.filter((x) => !moving.some((m) => m.id === x.personId));
    this.dropOrphanJobs();
    adjustFeeling(p, this.playerId, 5);
    const names = moving.map((m) => m.name.split(' ')[0]);
    const text = `${names.join(' and ')} pack${moving.length > 1 ? '' : 's'} up and set${moving.length > 1 ? '' : 's'} out for ${t.name}.`;
    this.notices.push(text);
    return text;
  }

  declineSettler(personId: string): void {
    const p = this.person(personId);
    this.settlerOffers = this.settlerOffers.filter((x) => x.personId !== personId);
    adjustFeeling(p, this.playerId, -3);
    p.mood = Math.max(0, p.mood - 3);
  }

  /** Hours of road the slime covers from the corrupted tower. */
  slime(): number {
    return this.corrupt.slime ?? SLIME_START;
  }
  /** Hours of road between the slime's front and the town walls (0 once it is in town). */
  slimeFromTown(): number {
    return Math.max(0, this.corrupt.hours - this.slime());
  }
  /** How far past the walls the slime has spread, in hours: how thick it is in town. */
  slimeDepthAtTown(): number {
    return Math.max(0, this.slime() - this.corrupt.hours);
  }
  /** A fight at the palisade drains HP only once the slime has reached the town. */
  townAura(): { drain: number; slow: number } | undefined {
    const d = slimeDrain(this.slimeDepthAtTown() + (this.slimeBand() === 'inTown' ? 0.01 : 0));
    return d > 0 ? { drain: d, slow: 0 } : undefined;
  }
  slimeBand(): SlimeBand {
    return slimeBandFor(this.corrupt.hours - this.slime());
  }
  /** Nights until the slime reaches the fountain of a level 0 town, at the speed it would move tonight. */
  slimeNightsToFountain(): number {
    const c = this.corrupt;
    const rate = Math.max(SLIME_UNRESISTED, slimeSpread(c.age, this.day - c.lastRaidDay));
    return Math.max(1, Math.ceil((c.hours - this.slime()) / rate - 1e-9));
  }

  /** Tonight's chance that one adult townsperson packs up and flees the slime (heroes never do). */
  fleeChance(p: Person, band: SlimeBand = this.slimeBand()): number {
    if (p.isPlayer || p.gone || p.role !== 'townsfolk' || !isAdult(p)) return 0;
    const base = band === 'inTown' ? SLIME_FLEE.inTown : band === 'doorstep' ? SLIME_FLEE.doorstep : 0;
    return base * (1.6 - p.personality.courage) * (p.mood < 30 ? 1.5 : 1);
  }
  /** Chance that at least one household flees tonight, for the town panel. */
  anyoneFleesTonight(): number {
    return 1 - this.living().reduce((q, p) => q * (1 - this.fleeChance(p)), 1);
  }
  /** With the slime close, some townsfolk lose their nerve and leave, taking their spouse and children with them. */
  private fleeTheSlime(band: SlimeBand): void {
    for (const p of this.living()) {
      if (p.gone || !this.rng.chance(this.fleeChance(p, band))) continue;
      const household = [p, ...this.living().filter((o) => o !== p && !o.isPlayer && o.role !== 'hero' && (o.bonds[p.id] === 'spouse' || p.bonds[o.id] === 'spouse' || (o.parents?.includes(p.id) && !isAdult(o))))];
      for (const o of household) { o.gone = 'left'; if (o.workplace) o.workplace = null; }
      const names = household.map((o) => o.name.split(' ')[0]);
      const who = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : p.name;
      this.notices.push(`${who} couldn't stand the wrongness of the slime any longer and left ${this.town.name} in the night.`);
      this.moments.push({ day: this.day, time: this.time, text: `${who} fled the slime.`, who: household.map((o) => o.id), big: household.length > 1 });
    }
    this.dropOrphanJobs();
  }

  /** The corruption grows over the ground and trees like a purple slime, thicker where it has been longest.
   *  The fountain pushes it back in a circle that widens with the town's level. A level 0 town offers no
   *  resistance, and once the slime reaches its fountain a heart grows there. */
  private slimeTick(): void {
    const c = this.corrupt;
    const t = this.town;
    let s = this.slime();
    if (c.cleansed) {
      s = Math.max(0, s - 0.25);
    } else {
      const spread = slimeSpread(c.age, this.day - c.lastRaidDay);
      const edge = c.hours - pushRadius(t.level);
      if (t.level <= 0) s = Math.min(c.hours + 1, s + Math.max(spread, SLIME_UNRESISTED));
      else if (s > edge) s = Math.max(edge, s - 0.25);
      else s = Math.min(edge, s + spread);
    }
    c.slime = Math.round(s * 1000) / 1000;
    // Away from the towns, the field keeps spreading over the land; a cleansed tower's field recedes.
    const reach = c.reach ?? c.slime;
    c.reach = Math.round((c.cleansed ? Math.max(0, reach - 0.25) : Math.min(60, Math.max(reach, c.slime) + slimeSpread(c.age, this.day - c.lastRaidDay))) * 1000) / 1000;
    if (!c.cleansed && t.level <= 0 && s >= c.hours && !this.heart) {
      this.growHeart('The purple slime has crept over the empty fountain.');
    }
    // Townsfolk feel it before they see it: a queasy wrongness when it is close.
    const band = this.slimeBand();
    const sick = band === 'inTown' ? 3 : band === 'doorstep' ? 1 : 0;
    if (sick) for (const p of this.townsfolk()) if (!p.gone) p.mood = Math.max(25, p.mood - sick);
    if (!c.cleansed) this.fleeTheSlime(band);
    if (band !== c.slimeBand) {
      const closer = ['far', 'horizon', 'doorstep', 'inTown'].indexOf(band) > ['far', 'horizon', 'doorstep', 'inTown'].indexOf(c.slimeBand ?? 'far');
      const msg: Record<SlimeBand, string> = {
        far: `The purple slime has drawn back toward ${c.name}.`,
        horizon: closer ? `From the walls you can see it now: a thin purple sheen on the far fields and trees, spreading from ${c.name}.` : `The slime has pulled back to the far fields.`,
        doorstep: closer ? `The purple slime has reached the fields outside the walls. Folk feel queasy, and something about the air feels wrong.` : `The slime has drawn back from inside the walls to the fields outside.`,
        inTown: `The purple slime is in the streets now, thick and glistening. The fountain is next${this.heart ? '' : ` in ${this.slimeNightsToFountain()} night${this.slimeNightsToFountain() === 1 ? '' : 's'}`}.`,
      };
      this.notices.push(msg[band]);
      c.slimeBand = band;
    }
    if (t.level <= 0 && !this.heart && !c.cleansed && band !== 'inTown') {
      const n = this.slimeNightsToFountain();
      this.notices.push(`With the fountain empty, nothing holds the slime back. It will reach the fountain in about ${n} night${n === 1 ? '' : 's'} unless something is deposited.`);
    }
  }

  /** With a heart over a town's fountain, its free heroes of level 5 or more go after it on their own, by the same
   *  risk rules as climbing: the careful only when well above it, the reckless whenever. Killing it lets the next
   *  deposit (theirs, after a climb, or anyone's) take the fountain back. */
  private heartFight(free: Person[], out: OutTown | null): { report: ClimbReport; went: Person[] } | null {
    const h = out ? out.heart : this.heart;
    if (!h || h.down) return null;
    const floor = 2 + (out ? out.level : this.town.level);
    const margin: Record<RiskStyle, number> = { careful: 4, calculated: 2, reckless: 0 };
    const went = free.filter((p) => p.hero && heroLevel(p.hero) >= 5 && heroLevel(p.hero) >= floor + margin[riskStyle(p)]).slice(0, 4);
    if (!went.length) return null;
    const depth = out ? Math.max(0, out.slime - out.hours) : this.slimeDepthAtTown();
    const seed = (this.seed ^ Math.imul(this.day, 0x2f6b1d35) ^ this.rng.int(0, 0xffff)) >>> 0;
    const b = new Battle(went.map((p) => p.hero!), floor, seed, {
      guard: { enemies: ['heart', 'husk', 'husk'] }, aura: { drain: Math.max(0.02, slimeDrain(depth + 0.5)), slow: 0 }, difficulty: 1,
      heroes: went.map((p) => ({ bonus: trainingBonus(p) })),
    });
    const fleeAt = (p: Person) => 0.4 + (1 - p.personality.courage) * 0.2;
    let fled = false;
    for (let t = 0; t < 60 && b.phase === 'player'; t++) {
      smartTurn(b);
      if (b.phase !== 'player') break;
      if (b.livingHeroes().some((u) => u.hp < u.maxHp * fleeAt(went[u.heroIdx!]))) { fled = true; break; }
    }
    const fallen = went.filter((p) => b.fallen.includes(p.hero!) || b.phase === 'lost');
    for (const p of fallen) this.onFall(p);
    const names = (ps: Person[]) => ps.map((p) => p.name.split(' ')[0]).join(' and ');
    let text: string;
    if (b.phase === 'cleared') {
      h.down = true;
      text = `${names(went)} attacked the heart over the fountain and killed it. Anything deposited now takes the fountain back.`;
      this.notices.push(`${names(went)} killed the heart over the fountain of ${out ? out.name : this.town.name}. Deposit anything there before day ${h.due} to take it back.`);
    } else text = `${names(went)} attacked the heart over the fountain${fled ? ' and fell back hurt' : ''}.`;
    if (fallen.length) text += ` ${names(fallen)} did not come back.`;
    for (const p of went) if (!fallen.includes(p)) p.mood = Math.max(0, p.mood - 2);
    return { report: { who: went[0].id, with: went.slice(1).map((p) => p.id), floors: 0, deposited: 0, fell: fallen.includes(went[0]), text }, went };
  }

  /** Groups free heroes into parties of up to four who like each other enough; the rest climb alone. */
  npcParties(free: Person[]): Person[][] {
    const left = [...free].sort((a, c) => heroLevel(c.hero!) - heroLevel(a.hero!));
    const groups: Person[][] = [];
    while (left.length) {
      const lead = left.shift()!;
      const g = [lead];
      for (const o of [...left]) {
        if (g.length >= 4) break;
        if (g.every((m) => feeling(m, o.id) >= NPC_PARTY_FEELING && feeling(o, m.id) >= NPC_PARTY_FEELING)) {
          g.push(o);
          left.splice(left.indexOf(o), 1);
        }
      }
      groups.push(g);
    }
    return groups;
  }

  npcClimb(p: Person): ClimbReport {
    return this.npcPartyClimb([p]);
  }

  /** How many floors a hero means to climb today, and why it stops there. */
  climbPlan(p: Person, group: Person[]): { floors: number; why: string } {
    const hero = p.hero!;
    const style = riskStyle(p);
    const lvl = heroLevel(hero);
    // A smart hero repeats floor 1 until every slot holds something. Calculated risk-takers skip that some days; the reckless never bother.
    const empty = emptySlots(p);
    const fillFirst = empty > 0 && (style === 'careful' || (style === 'calculated' && this.rng.chance(0.5)));
    if (fillFirst) return { floors: 1, why: `stayed on floor 1 until all their gear slots are filled (${empty} empty)` };
    const worn = SLOTS.map((s) => hero.equipment[s]?.floor ?? 0);
    const gearLevel = Math.floor(worn.reduce((a, b) => a + b, 0) / SLOTS.length);
    // With every slot filled with gear from their own level, they reach for the next floor. With gear one level behind,
    // they work their highest floor to catch it up. Further behind than that, they keep well below it.
    const lastHero = style !== 'reckless' && this.heroes().filter((h) => !h.gone).length <= 1;
    let floors: number;
    let margin = 0;
    if (empty === 0 && gearLevel >= lvl) floors = lvl + 1;
    else if (empty === 0 && gearLevel + 1 >= lvl) floors = lvl;
    else {
      floors = Math.min(lvl, gearLevel);
      margin = style === 'reckless' ? 1 : style === 'calculated' ? 2 : p.personality.courage < 0.3 ? 4 : 3;
    }
    if (lastHero) margin += 1;
    if (style === 'reckless' && this.rng.chance(0.4)) margin -= 1;
    // Together they dare a floor more, but only when everyone in the party is seasoned.
    if (group.length > 1 && group.every((g) => heroLevel(g.hero!) >= 4)) margin -= 1;
    floors = Math.max(1, floors - margin);
    return { floors, why: '' };
  }

  /** One hero or a party climbs off-screen. Each judges by gear, level and temperament; the party goes as far as its most careful member. */
  npcPartyClimb(group: Person[]): ClimbReport {
    const plans = group.map((p) => this.climbPlan(p, group));
    const comfort = Math.min(...plans.map((pl) => pl.floors));
    const planWhy = plans.find((pl) => pl.floors === comfort && pl.why)?.why;
    const styles = group.map(riskStyle);
    const most = styles.includes('careful') ? 'careful' : styles.includes('calculated') ? 'calculated' : 'reckless';
    const lvl = Math.max(...group.map((p) => heroLevel(p.hero!)));
    const trip = newTrip();
    let crew = [...group];
    let carry: Map<Person, { hp: number; mp: number }> = new Map();
    let floors = 0;
    let hours = 0;
    let why = '';
    const fallen: Person[] = [];
    const fade = () => {
      for (const p of crew) {
        const hero = p.hero!;
        for (const it of [...hero.inventory, ...SLOTS.map((s) => hero.equipment[s])]) if (it?.uniqueId && trip.itemIds.has(it.id)) this.uniquesFound = this.uniquesFound.filter((u) => u !== it.uniqueId);
        for (const it of [...hero.inventory]) if (trip.itemIds.has(it.id)) discard(hero, it.id);
        for (const slot of SLOTS) { const it = hero.equipment[slot]; if (it && trip.itemIds.has(it.id)) delete hero.equipment[slot]; }
      }
    };
    for (let f = 1; f <= comfort && crew.length; f++) {
      const b = new Battle(crew.map((p) => p.hero!), f, this.floorSeed(f + 31), {
        heroes: crew.map((p) => ({ carry: carry.get(p), bonus: trainingBonus(p) })), trip, uniquesFound: this.uniquesFound,
      });
      // They feel the floor out as they walk in. A hard one sends the careful straight back out the start orb,
      // even though it costs the day's finds; a calculated risk-taker only turns from the hardest; the reckless charge in.
      // Once carrying finds, they weigh what turning back would cost and only turn from the very hardest.
      const green = crew.some((p) => heroLevel(p.hero!) <= 3);
      const bailAt = most === 'careful' ? (floors > 0 ? 1.18 : green ? 1.02 : 1.1) : most === 'calculated' ? (floors > 0 ? 1.22 : green ? 1.05 : 1.15) : Infinity;
      // A veteran shrugs off a hard floor well below their limit; it's the top floors and the green who turn back.
      const nearTop = green || f >= comfort - (most === 'careful' ? 1 : 0);
      if (nearTop && b.difficulty > bailAt) {
        if (floors > 0) fade();
        why = `turned back on floor ${f}: it felt restless${floors > 0 ? ', and they lost what they had found' : ''}`;
        stat(floors > 0 ? 'bailLostFinds' : 'bailFloor1');
        floors = 0;
        break;
      }
      // Climb turn by turn. Anyone badly hurt calls a retreat to the start orb; it usually works.
      const fleeAt = (p: Person) => 0.4 + (1 - p.personality.courage) * 0.2 + (heroLevel(p.hero!) <= 3 && riskStyle(p) !== 'reckless' ? 0.1 : 0);
      let fled = false;
      let fledAt = 1;
      // A floor that drags on past 60 turns: they give up and walk out the start orb.
      for (let t = 0; t < 60 && b.phase === 'player'; t++) {
        smartTurn(b);
        if (b.phase !== 'player') break;
        if (b.livingHeroes().some((u) => u.hp < u.maxHp * fleeAt(crew[u.heroIdx!]))) { fled = true; fledAt = b.livingHeroes().reduce((m, u) => Math.min(m, u.hp / u.maxHp), 1); break; }
      }
      hours += floorHours(f, lvl);
      for (const h of b.fallen) { const p = crew.find((x) => x.hero === h); if (p) fallen.push(p); }
      if (b.fallen.length) stat(`died on floor ${f}`);
      if (b.phase === 'lost') { fallen.push(...crew.filter((p) => !fallen.includes(p))); crew = []; break; }
      crew = crew.filter((p) => !fallen.includes(p));
      const stalled = !fled && b.phase === 'player';
      if (fled || stalled) {
        // Running hurt usually works; walking out of a quiet floor always does. Either way, today's finds fade.
        if (fled && this.rng.chance(fleeRisk(fledAt))) { const p = this.rng.pick(crew); fallen.push(p); crew = crew.filter((x) => x !== p); stat('fleeDeath'); }
        fade();
        why = fled ? `ran from floor ${f} hurt and lost the day's finds` : `gave up on a dragging floor ${f}`;
        stat(fled ? 'fled' : 'stalled');
        floors = 0;
        break;
      }
      if (b.phase !== 'cleared') break;
      // Now and then they work out an obvious puzzle on the way through.
      if (b.puzzle && !b.puzzle.solved && this.rng.chance(NPC_PUZZLE_CHANCE)) { b.npcSolvePuzzle(); stat('puzzle'); }
      floors = f;
      carry = new Map();
      for (const u of b.livingHeroes()) { const p = crew.find((x) => x.hero === b.heroOf(u)); if (p) carry.set(p, { hp: u.hp, mp: u.mp }); }
      if (fallen.length) { why = 'came home after losing a companion'; break; }
      if (f >= comfort) { why = planWhy ?? `stopped at floor ${f}, as far as they trust their gear`; stat('comfort'); break; }
      // At the stairs: go home with what they have, or risk the next floor? The careful usually take what they have.
      const low = b.livingHeroes().reduce((m, u) => Math.min(m, u.hp / u.maxHp), 1);
      const needHp = most === 'careful' ? 0.65 : most === 'calculated' ? 0.5 : 0.3;
      const homeChance = (most === 'careful' ? 0.35 : most === 'calculated' ? 0.15 : 0) * (f + 1 >= comfort ? 1.5 : 1);
      if (low < needHp) { why = `went home from the stairs after floor ${f}, too hurt to go on`; stat('stairs'); break; }
      if (this.rng.chance(homeChance)) { why = `went home from the stairs after floor ${f} with what they had`; stat('stairs'); break; }
    }
    for (const p of group) if (!fallen.includes(p)) p.age += (hours - OUTSIDE_HOURS) / 24;
    for (const p of fallen) this.onFall(p);
    const names = (ps: Person[]) => ps.map((p) => p.name.split(' ')[0]).join(' and ');
    const lead = group[0];
    const others = group.slice(1).map((p) => p.id);
    if (!crew.length) {
      return { who: lead.id, with: others, floors, deposited: 0, fell: true, text: group.length > 1 ? `${names(group)} went up together and none came back.` : `${names(group)} went up alone and did not come back.` };
    }
    // Bonds from the climb, training from the stronger, then everyone cashes in with shared credit.
    for (const a of crew) for (const c of crew) if (a !== c) adjustFeeling(a, c.id, floors > 0 ? 8 : 4);
    if (floors > 0) this.trainParty(crew);
    const ids = crew.map((p) => p.id);
    let deposited = 0;
    for (const p of crew) {
      deposited += this.cashIn(p, ids).deposited;
      this.checkRetirement(p);
      p.mood = Math.max(0, p.mood - (floors > 0 ? 2 : 0));
    }
    const who = group.length > 1 ? `${names(group)} climbed together` : `${names(group)} climbed`;
    let text = floors ? `${who} to floor ${floors} and deposited ${deposited} Value.` : `${names(group)} came back empty-handed today.`;
    if (why) text += ` (${names(group)} ${why}.)`;
    if (fallen.length) text += ` ${names(fallen)} did not come back.`;
    return { who: lead.id, with: others, floors, deposited, fell: fallen.includes(lead), text };
  }

  // ---------- fountain and gear ----------

  deposit(itemIds: string[]): number {
    if (this.phase !== 'town') return 0;
    const hero = this.playerHero();
    const items = hero.inventory.filter((i) => itemIds.includes(i.id));
    for (const i of items) discard(hero, i.id);
    const total = items.reduce((n, i) => n + i.value, 0);
    const out = this.playerTown();
    if (out) {
      this.fillOutpost(out, total);
      this.payHeart(total, out);
      return total;
    }
    this.fillFountain(total, items.filter(isArtifact).reduce((n, i) => n + i.value, 0));
    this.creditDeposit(total, this.climbedWith.includes(this.playerId) ? this.climbedWith : [this.playerId]);
    this.payHeart(total);
    return total;
  }

  /**
   * Puts Value in the fountain. Gear counts at once; an Artifact's worth seeps in, at most up to the next
   * level's threshold a day, so one find can lift the town only one level at a time.
   */
  private fillFountain(total: number, artifactValue: number): void {
    const art = Math.min(total, artifactValue);
    this.town.reserve += total - art;
    this.town.lifetimeDeposits += total;
    if (art > 0) {
      this.town.seeping = (this.town.seeping ?? 0) + art;
      this.seep();
      if (this.town.seeping) this.notices.push(`An Artifact's worth seeps slowly into the fountain: ${this.town.seeping} more Value over the coming days, no more than a level a day.`);
    }
  }

  /** Lets seeping Artifact Value into the fountain, up to the next level's threshold. */
  private seep(): void {
    const s = this.town.seeping ?? 0;
    if (s <= 0) return;
    const r = Math.min(s, Math.max(0, levelThreshold(this.town.level + 1) - this.town.reserve));
    this.town.reserve += r;
    this.town.seeping = s - r || undefined;
  }

  /** An outpost's fountain takes Value at once (Artifacts too: it has no level a day to hold to yet). */
  private fillOutpost(t: OutTown, total: number): void {
    t.reserve += total;
    t.lifetimeDeposits += total;
  }

  /** Deposits after the heart over the fountain is dead clear the corruption. */
  private payHeart(total: number, out?: OutTown): void {
    const h = out ? out.heart : this.heart;
    if (!h || !h.down || total <= 0) return;
    h.paid += total;
    if (h.paid >= h.need) {
      if (out) out.heart = null;
      else this.heart = null;
      this.notices.push(`The last of the corruption washes out of the fountain. ${out ? out.name : this.town.name} is safe, for now.`);
      this.moments.push({ day: this.day, time: this.time, text: 'The fountain runs clear again.', who: [], big: true });
    }
  }

  /** The town thanks everyone who climbed for a deposit, not only the one who carried it. */
  private creditDeposit(total: number, crew: string[]): void {
    if (total <= 0) return;
    for (const p of this.townsfolk()) for (const id of crew) if (id !== p.id) adjustFeeling(p, id, Math.min(3, total / 100));
  }

  /** Cursed gear tempts only the reckless, and only half the time. Careful and calculated heroes never put it on. */
  private willWear(p: Person, item: Item): boolean {
    if (!item.curse) return true;
    return riskStyle(p) === 'reckless' && this.rng.chance(0.5);
  }

  /** A non-player hero keeps upgrades, sells a greedy share, and deposits the rest. */
  private cashIn(p: Person, crew: string[]): { deposited: number; sold: number } {
    const hero = p.hero!;
    for (const item of [...hero.inventory]) {
      if (canEquip(hero, item) && this.willWear(p, item) && gearScore(item) > gearScore(hero.equipment[item.slot]) * 1.05) equip(hero, item.id);
    }
    const keepShare = p.personality.greed > 0.6 ? 0.4 : p.personality.warmth > 0.7 && p.personality.greed < 0.3 ? 0 : 0.1;
    // Even the greediest hero brings an Artifact home to the fountain.
    const artifacts = hero.inventory.filter(isArtifact);
    const items = hero.inventory.filter((it) => !isArtifact(it)).sort((a, b) => b.value - a.value);
    let deposited = 0;
    let sold = 0;
    items.forEach((it, i) => {
      if (i < Math.floor(items.length * keepShare)) sold += Math.round(it.value * 0.6);
      else deposited += it.value;
    });
    const art = artifacts.reduce((n, it) => n + it.value, 0);
    deposited += art;
    hero.inventory = [];
    p.coins += sold;
    // Each hero deposits in the fountain of the town they live in.
    const out = p.townId ? this.outposts.find((t) => t.id === p.townId) : undefined;
    if (out) {
      this.fillOutpost(out, deposited);
      this.payHeart(deposited, out);
      return { deposited, sold };
    }
    this.fillFountain(deposited, art);
    this.creditDeposit(deposited, crew);
    this.payHeart(deposited);
    return { deposited, sold };
  }

  /** Heroes below the strongest climber learn a little from them on a cleared day. */
  private trainParty(ps: Person[]): void {
    const top = Math.max(0, ...ps.map((p) => (p.hero ? heroLevel(p.hero) : 0)));
    for (const p of ps) if (p.hero && heroLevel(p.hero) < top) p.training = Math.min(1, (p.training ?? 0) + TRAINING_STEP);
  }

  canSell(): boolean {
    if (this.playerTown()) return false;
    return this.hasBuilding('market') || this.hasBuilding('blacksmith');
  }

  sell(itemId: string): number {
    if (!this.canSell() || this.phase !== 'town') return 0;
    const hero = this.playerHero();
    const item = hero.inventory.find((i) => i.id === itemId);
    if (!item) return 0;
    discard(hero, itemId);
    const coins = Math.max(1, Math.round(item.value * 0.6));
    this.player().coins += coins;
    return coins;
  }

  // ---------- jobs ----------

  /** Out-of-work people take open slots that suit them; others switch only for work they'd clearly prefer. */
  private assignJobs(): void {
    const board = this.jobBoard();
    const open = () => board.filter((s) => s.workers.length < s.slots && s.job !== 'mayor');
    const seekers = this.living().filter((p) => p.role === 'townsfolk' && isAdult(p)).sort((a, b) => (a.job ? 1 : 0) - (b.job ? 1 : 0));
    for (const p of seekers) {
      const slots = open();
      if (!slots.length) break;
      const best = slots.sort((a, b) => p.proficiency[b.job] - p.proficiency[a.job])[0];
      const current = p.job ? p.proficiency[p.job] : -1;
      if (p.job && p.proficiency[best.job] < current + 0.25) continue;
      if (p.job) {
        const old = board.find((s) => s.job === p.job && s.building === p.workplace);
        if (old) old.workers = old.workers.filter((w) => w !== p);
      }
      const was = p.job;
      p.job = best.job;
      p.workplace = best.building;
      p.outOfWorkDays = 0;
      best.workers.push(p);
      p.mood = Math.min(100, p.mood + (was ? 5 : 15));
      this.moments.push({ day: this.day, time: this.time, text: was ? `${p.name.split(' ')[0]} leaves ${jobName(was).toLowerCase()} work to become ${aJob(best.job)}.` : `${p.name.split(' ')[0]} finds work as ${aJob(best.job)}.`, who: [p.id] });
    }
  }

  /** People whose building is gone lose their jobs. */
  private dropOrphanJobs(): void {
    const board = this.jobBoard();
    for (const p of this.living()) {
      if (!p.job || p.job === 'hero') continue;
      const slot = board.find((s) => s.job === p.job && s.building === p.workplace);
      if (!slot || slot.workers.indexOf(p) >= slot.slots) {
        this.moments.push({ day: this.day, time: this.time, text: `${p.name.split(' ')[0]} loses their job as ${jobName(p.job).toLowerCase()}.`, who: [p.id] });
        p.job = null;
        p.workplace = null;
        p.mood = Math.max(0, p.mood - 15);
      }
    }
  }

  // ---------- end of day ----------

  endDay(): DayReport {
    if (this.phase === 'tower') throw new Error('Finish your climb first.');
    if (this.phase === 'fallen') throw new Error('The town has fallen.');
    if (this.time < DINNER) this.spend(DINNER - this.time);
    this.resolveNpcClimbs();
    const night = this.resolveNight();
    const ledger = this.runEconomy();
    // Upkeep, then level changes.
    const cost = upkeep(this.town.level);
    let short = false;
    let change: LevelChange | null = null;
    // The fountain is the town's whole worth: upkeep comes out of it, and its level follows it.
    if (this.town.reserve < cost) short = true;
    this.town.reserve = Math.max(0, this.town.reserve - cost);
    this.seep();
    const target = levelFor(this.town.reserve);
    while (this.town.level < target) change = this.levelUp(change);
    while (this.town.level > target) change = this.levelDown(change);
    this.towerSendsHero();
    this.assignJobs();
    const departures = this.dailyPeople();
    this.familyNight();
    for (const t of this.outposts) if (!t.fallen) this.outpostNight(t);
    this.offerSettlers();
    const report: DayReport = { day: this.day, upkeep: cost, short, change, ledger, departures, night };
    this.lastReport = report;
    // A new day.
    for (const p of this.allLiving()) {
      const child = !isAdult(p);
      p.age += ageStep(p);
      if (child && isAdult(p)) {
        const text = comeOfAge(this.rng, p);
        this.notices.push(text);
        this.moments.push({ day: this.day + 1, time: DAY_START, text, who: [p.id], big: true });
      }
    }
    this.day += 1;
    this.time = DAY_START;
    this.climbedToday = false;
    this.climbedWith = [];
    this.usedToday = [];
    this.guardDuty = null;
    this.night = null;
    this.corruptionTick();
    this.restockMarket();
    this.trader = null;
    if (this.workerSkill('ferryLanding', 'ferryman') !== null && this.rng.chance(0.3)) {
      this.trader = generateItem(Math.max(1, this.town.level) + this.rng.int(1, 2), this.rng, { rarity: this.rng.chance(0.1) ? 'epic' : 'rare' });
      this.notices.push(`A travelling trader came over on the ferry with a ${this.trader.name}.`);
    }
    this.ateToday = null;
    this.npcClimbsDone = false;
    this.party = [this.playerId];
    return report;
  }

  /** Wages from each building, dinner at the inn, and the inn buying eels. */
  private runEconomy(): string[] {
    const mayor = this.mayor();
    const efficiency = mayor ? 1 + (mayor.proficiency.mayor - 0.5) * 0.3 : 1;
    let wages = 0;
    for (const p of this.living()) {
      if (!p.job || p.job === 'hero' || !p.workplace || (p.injuredDays ?? 0) > 0) continue;
      const b = this.building(p.workplace);
      if ((b?.damaged ?? 0) > 0) continue;
      const pay = Math.round(JOBS[p.job].wage * (0.6 + p.proficiency[p.job]) * (b ? ageBoost(b) : 1) * efficiency);
      p.coins += pay;
      wages += pay;
    }
    const lines = [`Buildings paid ${wages} coins in wages${mayor ? ` (the mayor's efficiency: x${efficiency.toFixed(2)})` : ''}.`];
    if (this.workerSkill('greatWatermill', 'miller') !== null) {
      const deal = 15 * Math.max(1, this.town.level);
      this.town.reserve += deal;
      this.town.lifetimeDeposits += deal;
      lines.push(`The Great Watermill's grain deal adds ${deal} Value to the fountain.`);
    }
    const keeper = this.living().find((p) => p.job === 'innkeeper');
    const weir = this.living().filter((p) => p.job === 'weirKeeper');
    if (keeper) {
      let served = 0;
      for (const p of this.living()) {
        if (p.isPlayer || !isAdult(p)) continue;
        if (p.coins >= 3) {
          p.coins -= 3;
          keeper.coins += 3;
          served++;
        } else {
          p.mood = Math.max(0, p.mood - 6);
        }
      }
      // The inn buys a fish per meal from the weirs.
      const fish = Math.min(keeper.coins, served);
      keeper.coins -= fish;
      if (weir.length) for (let i = 0; i < fish; i++) weir[i % weir.length].coins += 1;
      lines.push(`The inn served ${served} suppers and paid the weirs ${fish} coins for eels.`);
    } else {
      lines.push(this.hasBuilding('inn') ? 'With no one keeping the inn, everyone eats cold at home.' : 'With no inn, everyone eats cold at home.');
    }
    return lines;
  }

  /** Mood drifts, the jobless grow restless and may leave, and the old fade. */
  private dailyPeople(): string[] {
    const out: string[] = [];
    const well = this.hasBuilding('well') ? 2 : 0;
    for (const p of this.living()) {
      if (p.isPlayer) continue;
      p.mood += (50 - p.mood) * 0.1 + well;
      if ((p.injuredDays ?? 0) > 0) p.injuredDays! -= 1;
      if (Object.values(p.bonds).includes('spouse')) p.mood += 1;
      p.mood += familyMood(this.people, p);
      if (p.role === 'townsfolk' && isAdult(p) && !p.job) {
        p.outOfWorkDays += 1;
        p.mood -= 5;
        if (p.outOfWorkDays >= 7 && p.mood < 25 && this.rng.chance(0.3)) {
          p.gone = 'left';
          out.push(`${p.name} packed a bag and left ${this.town.name} to look for work.`);
          this.notices.push(out[out.length - 1]);
        }
      }
      // Old age: fading grows likely past 75.
      const y = years(p);
      if (!p.gone && y >= 75 && this.rng.chance(Math.min(0.05, (y - 74) * 0.004))) {
        p.gone = 'faded';
        out.push(`${p.name} faded away peacefully in the night.`);
        this.notices.push(`${p.name} faded away peacefully in the night. The town gathers in the morning.`);
      }
      p.mood = Math.max(0, Math.min(100, Math.round(p.mood)));
    }
    return out;
  }

  /** The tower may send children to married couples; children who lose both parents are taken in. */
  private familyNight(): void {
    const towns: Array<{ id?: string; level: number; name: string }> = [{ level: this.town.level, name: this.town.name }, ...this.outposts.filter((t) => !t.fallen)];
    for (const t of towns) {
      // Each town's families grow under their own roof; the dead stay in every pool so names and orphans resolve.
      const pool = this.people.filter((p) => p.gone || p.townId === t.id);
      const before = pool.length;
      const r = familyNight({ day: this.day, time: this.time, rng: this.rng, people: pool, townLevel: t.level, townName: t.name, playerId: this.playerId });
      for (const kid of pool.slice(before)) { if (t.id) kid.townId = t.id; this.people.push(kid); }
      this.notices.push(...r.notices);
      this.moments.push(...r.moments);
    }
  }

  private levelUp(prev: LevelChange | null): LevelChange {
    const from = prev?.from ?? this.town.level;
    const to = this.town.level + 1;
    this.town.level = to;
    for (const b of this.town.buildings) {
      b.age += this.workerSkill('chalkQuarry', 'quarrier') !== null ? 2 : 1;
      b.level = Math.min(5, b.level + 1);
    }
    const added: string[] = [...(prev?.added ?? [])];
    const peak = Math.max(this.town.peak ?? 1, from);
    if (to <= peak) {
      // Climbing back to a level it held: what was lost comes back, nothing new.
      const back = (this.town.lost ?? []).filter((b) => b.addedAt === to);
      this.town.lost = (this.town.lost ?? []).filter((b) => b.addedAt !== to);
      for (const b of back) if (!this.hasBuilding(b.defId)) { this.town.buildings.push(b); added.push(b.defId); }
      this.notices.push(`${this.town.name} climbs back to level ${to}.`);
      return { from, to, added, lost: prev?.lost ?? [], promoted: prev?.promoted ?? [], looks: LARKSPAN.looks[to] };
    }
    this.town.peak = to;
    const add = (id: string) => {
      if (this.hasBuilding(id)) return;
      this.town.buildings.push({ defId: id, level: 1, age: 0, addedAt: to });
      added.push(id);
    };
    for (const id of LARKSPAN.mandatory[to] ?? []) add(id);
    // At least one new building, plus 0 to 2 more.
    let rolls = 1 + rollExtraBuildings(to, this.rng);
    if (to % 5 === 0) {
      rolls -= 1;
      const options = this.choiceOptions(to);
      if (options) {
        const mayor = this.mayor();
        if (mayor?.isPlayer) this.pendingChoice = { level: to, options };
        else add(this.autoChoose(options, mayor));
      }
    }
    for (let i = 0; i < rolls; i++) {
      const owned = new Set(this.town.buildings.map((b) => b.defId));
      const pool = [...LARKSPAN.townPool, ...LARKSPAN.generalPool];
      const id = pickBuilding(pool, owned, this.rng, (d) => RARITY_WEIGHT[d.rarity] * (d.pool === 'town' ? 1.5 : 1) * this.aptitudeWeight(d.id));
      if (id) add(id);
    }
    const promoted = [...(prev?.promoted ?? []), ...this.promote()];
    if (this.hasBuilding('townHall') && !this.mayor() && !this.election) this.startElection();
    this.notices.push(`${this.town.name} reaches level ${to}!`);
    return { from, to, added, lost: prev?.lost ?? [], promoted, looks: LARKSPAN.looks[to] };
  }

  /** Buildings the town has someone good at are likelier to appear. */
  private aptitudeWeight(defId: string): number {
    const jobs = Object.keys(buildingDef(defId).jobs[0] ?? {}) as JobId[];
    if (!jobs.length) return 1;
    const best = Math.max(...this.townsfolk().map((p) => Math.max(...jobs.map((j) => p.proficiency[j] ?? 0))));
    return 0.6 + best * 1.4;
  }

  private choiceOptions(level: number): [string, string] | null {
    if (level === 5) {
      const opts = LARKSPAN.choice5.filter((id) => !this.hasBuilding(id));
      if (opts.length === 2) return [opts[0], opts[1]];
    }
    const rare = [...LARKSPAN.townPool, ...LARKSPAN.generalPool].filter((id) => !this.hasBuilding(id) && ['rare', 'uncommon'].includes(buildingDef(id).rarity));
    if (rare.length < 2) return null;
    const a = this.rng.pick(rare);
    const b = this.rng.pick(rare.filter((x) => x !== a));
    return [a, b];
  }

  /** An NPC mayor picks what suits them; with no mayor, the game picks, weighted by what the townsfolk are good at. */
  private autoChoose(options: [string, string], mayor?: Person): string {
    const score = (id: string) => this.aptitudeWeight(id) * (mayor ? 1 + mayor.personality.diligence * 0.2 : 1);
    const [a, b] = options;
    const sa = score(a);
    const sb = score(b);
    return this.rng.chance(sa / (sa + sb)) ? a : b;
  }

  /** The player, as mayor, picks one of the two buildings. */
  choose(defId: string): void {
    const c = this.pendingChoice;
    if (!c || !c.options.includes(defId)) return;
    this.town.buildings.push({ defId, level: 1, age: 0, addedAt: c.level });
    this.pendingChoice = null;
    this.assignJobs();
  }

  private levelDown(prev: LevelChange | null): LevelChange {
    const from = prev?.from ?? this.town.level;
    const to = this.town.level - 1;
    this.town.level = to;
    const gone = this.town.buildings.filter((b) => b.addedAt > Math.max(1, to));
    const lost = gone.map((b) => b.defId);
    this.town.buildings = this.town.buildings.filter((b) => !lost.includes(b.defId));
    this.town.lost = [...(this.town.lost ?? []), ...gone];
    for (const b of this.town.buildings) b.level = Math.max(1, b.level - 1);
    this.dropOrphanJobs();
    if (to <= 0) this.notices.push(`The fountain is empty. ${this.town.name} falls to level 0 and has nothing left to hold the corruption back. Anything deposited brings it back to level 1.`);
    else this.notices.push(`The fountain fell below ${levelThreshold(to + 1)} Value. ${this.town.name} falls to level ${to}.`);
    return { from, to, added: [], lost: [...(prev?.lost ?? []), ...lost], promoted: [] };
  }

  /** On a level-up, the game may raise 0 to 2 townsfolk to heroes, likelier when the town is short. */
  private promote(): string[] {
    const level = this.town.level;
    const heroes = this.heroes().length;
    if (heroes >= heroRoom(level)) return [];
    const short = heroesNeeded(level) - heroes;
    const r = this.rng.next();
    let n = short > 0 ? (r < 0.15 ? 0 : r < 0.75 ? 1 : 2) : (r < 0.6 ? 0 : r < 0.92 ? 1 : 2);
    n = Math.min(n, heroRoom(level) - heroes);
    const out: string[] = [];
    for (let i = 0; i < n; i++) {
      const cands = this.living().filter((p) => p.role === 'townsfolk' && years(p) >= 16 && years(p) <= 60);
      if (!cands.length) break;
      const total = cands.reduce((s, p) => s + p.proficiency.hero ** 4, 0);
      let x = this.rng.next() * total;
      let pick = cands[0];
      for (const c of cands) { x -= c.proficiency.hero ** 4; if (x <= 0) { pick = c; break; } }
      this.awaken(pick);
      out.push(pick.id);
    }
    return out;
  }

  /** A townsperson wakes up a hero. It isn't a choice: the tower decides. Their old job opens up. */
  private awaken(pick: Person): void {
    const was = pick.job;
    pick.role = 'hero';
    pick.job = 'hero';
    pick.workplace = null;
    pick.assignment = 'climb';
    pick.ageLimit = this.rng.int(Math.max(years(pick) + 15, 45), 75);
    pick.hero = newHero(pick.name, classFor(pick, this.rng));
    pick.mood = Math.min(100, pick.mood + 20);
    this.notices.push(`${pick.name} wakes with a new menu in their mind: they are a hero now, a ${CLASSES[pick.hero.classId].name}.${was && was !== 'hero' ? ` Their work as ${aJob(was)} is open now.` : ''}`);
    this.moments.push({ day: this.day, time: this.time, text: `${pick.name} has become a hero.`, who: [pick.id], big: true });
  }

  /** Each night the tower may send a hero: a stranger in a flare of light, or a townsperson who wakes up changed. */
  private towerSendsHero(): string | null {
    const stirred = this.stirDays > 0;
    if (this.stirDays > 0) this.stirDays -= 1;
    if (!this.rng.chance(arrivalChance(this.town.level, this.heroes().length, stirred))) return null;
    const cands = this.living().filter((p) => p.role === 'townsfolk' && years(p) >= 16 && years(p) <= 45);
    if (cands.length && this.rng.chance(stirred ? 0.7 : 0.4)) {
      const total = cands.reduce((s, p) => s + p.proficiency.hero ** 4, 0);
      let x = this.rng.next() * total;
      let pick = cands[0];
      for (const c of cands) { x -= c.proficiency.hero ** 4; if (x <= 0) { pick = c; break; } }
      this.awaken(pick);
      return pick.id;
    }
    const gender: Gender = this.rng.chance(0.5) ? 'f' : 'm';
    const name = `${this.rng.pick(STRANGER_NAMES[gender])} ${this.rng.pick(STRANGER_NAMES.last)}`;
    const p = this.spawnHero(name, gender, false);
    for (const o of this.living()) o.feelings[p.id] = Math.round(o.personality.warmth * 10);
    this.people.push(p);
    this.notices.push(`Late in the evening the tower flares, and ${name} stumbles out into ${this.town.name}: a new hero, a ${CLASSES[p.hero!.classId].name}, who remembers nothing before the light.`);
    this.moments.push({ day: this.day, time: this.time, text: `The tower sent ${name}.`, who: [p.id], big: true });
    return p.id;
  }

  // ---------- elections ----------

  private startElection(): void {
    const candidates = this.living().filter((p) => years(p) >= 18).map((p) => p.id);
    this.election = { candidates, votes: {}, open: true, winner: null };
  }

  /** How a voter judges a candidate: their feelings, their sense of the candidate's character, and a dose of pride. */
  private voteOf(voter: Person): string {
    const e = this.election!;
    let best = e.candidates[0];
    let bestScore = -Infinity;
    for (const id of e.candidates) {
      const c = this.person(id);
      let s = feeling(voter, id) / 100 + c.personality.diligence * 0.3 + c.personality.warmth * 0.2 + this.rng.next() * 0.25;
      if (id === voter.id) s += voter.personality.pride * 0.6;
      if (s > bestScore) { bestScore = s; best = id; }
    }
    return best;
  }

  /** The player casts their private vote; everyone else votes too, and the winner becomes mayor. */
  castVote(candidateId: string): Election {
    const e = this.election;
    if (!e || !e.open) throw new Error('No election is open.');
    if (!e.candidates.includes(candidateId)) throw new Error('Not a candidate.');
    e.votes = { [candidateId]: 1 };
    for (const p of this.living()) {
      if (p.isPlayer || years(p) < 16) continue;
      const v = this.voteOf(p);
      e.votes[v] = (e.votes[v] ?? 0) + 1;
    }
    const ranked = Object.entries(e.votes).sort((a, b) => b[1] - a[1]);
    e.winner = ranked[0][0];
    e.open = false;
    const w = this.person(e.winner);
    // Becoming mayor replaces their old job (heroes stay heroes and lead from the tower steps).
    if (w.role !== 'hero') {
      w.job = 'mayor';
      w.workplace = 'townHall';
      w.outOfWorkDays = 0;
    } else {
      w.job = 'mayor';
      w.workplace = 'townHall';
    }
    w.mood = Math.min(100, w.mood + 20);
    this.notices.push(`${w.isPlayer ? 'You are' : `${w.name} is`} elected mayor of ${this.town.name}, with ${ranked[0][1]} of ${Object.values(e.votes).reduce((a, b) => a + b, 0)} votes.`);
    this.moments.push({ day: this.day, time: this.time, text: `${w.name} is elected mayor.`, who: [w.id], big: true });
    return e;
  }

  // ---------- saving ----------

  /** The fight in progress, so a reload picks it up exactly where it was (same floor, turn and finds). */
  private climbToSave(): object | null {
    const b = this.battle;
    if (this.phase !== 'tower' || !b || !this.trip) return null;
    const heroIds = b.party.map((h) => this.people.find((p) => p.hero === h)?.id ?? '');
    return { battle: b.toSave(), heroIds, trip: tripToSave(this.trip), party: this.party, tripHours: this.tripHours, watching: this.watching, raid: this.raid, night: this.night };
  }

  private climbFromSave(c: { battle: BattleSave; heroIds: string[]; trip: TripSave; party: string[]; tripHours: number; watching: boolean; raid: World['raid']; night: World['night'] }): boolean {
    const heroes = c.heroIds.map((id) => this.people.find((p) => p.id === id)?.hero);
    if (!heroes.length || heroes.some((h) => !h)) return false;
    this.trip = tripFromSave(c.trip);
    this.battle = Battle.fromSave(c.battle, heroes as Hero[], this.trip, this.uniquesFound);
    this.party = c.party;
    this.tripHours = c.tripHours;
    this.watching = c.watching;
    this.raid = c.raid ?? null;
    this.night = c.night ?? null;
    return true;
  }

  toSave(): object {
    const climb = this.climbToSave();
    return {
      version: SAVE_VERSION,
      seed: this.seed,
      rngState: this.rng.getState(),
      day: this.day,
      time: this.phase === 'tower' && !climb ? DINNER : this.time,
      phase: this.phase === 'tower' && !climb ? 'town' : this.phase,
      climb,
      town: this.town,
      people: this.people,
      playerId: this.playerId,
      journal: this.journal,
      moments: this.moments,
      climbedToday: this.climbedToday,
      climbedWith: this.climbedWith,
      ateToday: this.ateToday,
      npcClimbsDone: this.npcClimbsDone,
      climbReports: this.climbReports,
      lastReport: this.lastReport,
      election: this.election,
      pendingChoice: this.pendingChoice,
      openingSeen: this.openingSeen,
      notices: this.notices,
      marketStock: this.marketStock,
      trader: this.trader,
      chest: this.chest,
      seenEnemies: this.seenEnemies,
      usedToday: this.usedToday,
      uniquesFound: this.uniquesFound,
      stirDays: this.stirDays,
      splitToday: this.splitToday,
      nightsUnguarded: this.nightsUnguarded,
      guardDuty: this.guardDuty,
      corrupt: this.corrupt,
      heart: this.heart,
      outposts: this.outposts,
      settlerOffers: this.settlerOffers,
    };
  }

  static fromSave(raw: unknown): World {
    const d = raw as Record<string, unknown> & { version: number; seed: number; rngState: number };
    if (d.version !== SAVE_VERSION) throw new Error(`Unsupported save version ${d.version}`);
    const w = new World(d.seed);
    w.rng = new Rng(d.rngState);
    Object.assign(w, {
      day: d.day, time: d.time, phase: d.phase, town: d.town, people: d.people, playerId: d.playerId, journal: d.journal,
      moments: d.moments, climbedToday: d.climbedToday, climbedWith: d.climbedWith ?? [], ateToday: d.ateToday, npcClimbsDone: d.npcClimbsDone,
      climbReports: d.climbReports, lastReport: d.lastReport, election: d.election, pendingChoice: d.pendingChoice,
      openingSeen: d.openingSeen, notices: d.notices,
      marketStock: d.marketStock ?? [], trader: d.trader ?? null, chest: d.chest ?? [], seenEnemies: d.seenEnemies ?? [], usedToday: d.usedToday ?? [], uniquesFound: d.uniquesFound ?? [],
      stirDays: d.stirDays ?? 0, splitToday: d.splitToday ?? false, nightsUnguarded: d.nightsUnguarded ?? 0, guardDuty: d.guardDuty ?? null,
      ...(d.corrupt ? { corrupt: d.corrupt } : {}), heart: d.heart ?? null,
      outposts: d.outposts ?? [], settlerOffers: d.settlerOffers ?? [],
    });
    // Older saves could give a new hero the id of a dead one; give the dead their own ids again.
    const seen = new Set<string>();
    for (const p of [...w.people].reverse()) {
      if (seen.has(p.id)) p.id = `${p.id}-old-${w.rng.int(0, 99999)}`;
      seen.add(p.id);
    }
    // Older saves called common gear "normal".
    const fix = (it: Item | null | undefined) => { if (it) it.rarity = rarityOf(it); };
    for (const p of w.people) if (p.hero) { p.hero.inventory.forEach(fix); for (const sl of SLOTS) fix(p.hero.equipment[sl]); }
    w.chest.forEach(fix); w.marketStock.forEach(fix); fix(w.trader);
    // Older saves kept only the surplus in the fountain; now the fountain is the town's whole worth.
    if (w.town.peak === undefined) {
      w.town.peak = Math.max(1, w.town.level);
      if (w.town.reserve < levelThreshold(w.town.level)) w.town.reserve += levelThreshold(w.town.level);
    }
    // Older saves had no world map: draw one around them, keeping the distance the slime already had to come.
    if (!w.corrupt.pos) {
      if (w.corrupt.cleansedCount && !w.corrupt.cleansed) {
        // A later tower: the first one's spot is where the first new town stands.
        const first = placeTower(w.region(), 4, w.seed);
        w.outposts.forEach((t, k) => { t.pos ??= k === 0 ? first : placeTower(w.region(), 6, w.seed + k, [first, w.region().home]); });
        w.corrupt.pos = placeTower(w.region(), w.corrupt.hours, w.seed ^ 0x77, [w.region().home, ...w.outposts.map((t) => t.pos!)]);
      } else w.placeFirstTower(w.corrupt.hours, true);
      w.corrupt.reach ??= w.slime();
    }
    w.outposts.forEach((t, k) => { t.pos ??= k === 0 ? { ...w.corrupt.pos! } : placeTower(w.region(), 6, w.seed + k, [w.region().home]); });
    w.party = [w.playerId];
    // A save made mid-fight goes straight back into it. If it can't be rebuilt, you are home for dinner.
    if (w.phase === 'tower') {
      const c = d.climb as Parameters<World['climbFromSave']>[0] | null | undefined;
      if (!c || !w.climbFromSave(c)) { w.phase = 'town'; w.time = Math.max(w.time, DINNER); }
    }
    return w;
  }
}

/** Capitalizes a sentence that starts with a name like "the Greyfen Spire". */
function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Total stats for a person's hero, if they have one. */
export function heroStats(p: Person): Stats | null {
  return p.hero ? totalStats(p.hero) : null;
}

export { SLOTS };

/** Padded linen armor from the town's flax: solid and cheap, never the best. */
function paddedLinen(level: number, rng: Rng): Item {
  const slot = rng.pick(['chest', 'legs', 'hands', 'feet'] as const);
  const base = generateItem(level, rng, { slot, rarity: 'common' });
  const names: Record<string, string> = { chest: 'Padded Linen Jerkin', legs: 'Padded Linen Leggings', hands: 'Padded Linen Mitts', feet: 'Padded Linen Wraps' };
  const stats: Partial<Stats> = { def: Math.max(1, Math.round((base.stats.def ?? 4) * 0.85)), hp: Math.max(1, Math.round((base.stats.hp ?? 6) * 0.85)) };
  return { ...base, name: names[slot], stats, effects: [], value: Math.max(2, Math.round(base.value * 0.6)) };
}
