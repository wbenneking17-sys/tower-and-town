import { CLASSES, addToInventory, advanceCurses, bagLimit, basicAttackRange, equip, hasCurse, heroLevel, heroTweaks, moveTiles, totalStats } from './hero';
import type { AbilityDef, Hero, InvResult } from './hero';
import { ARTIFACT_FLOOR, CURSE_CHANCE, CURSE_FLOOR, SET_CHANCE, SET_FLOOR, SET_SLOTS, artifactChance, generateArtifact, generateCursed, generateItem, generateSetPiece } from './items';
import { makeUnique, uniquesLeft } from './uniques';
import { Rng } from './rng';
import type { Item, Stats } from './types';
import { SLOTS, ZERO_STATS } from './types';

export type EnemyType =
  | 'gloop' | 'needler' | 'brute' | 'bellWarden' | 'shardling' | 'shard' | 'lanternmoth' | 'burrower' | 'tusker'
  | 'broodmother' | 'grub' | 'ramhorn' | 'mason'
  | 'thornback' | 'sporecap' | 'glasswing' | 'prismeye' | 'cinderhound' | 'ashwraith'
  | 'husk' | 'skulker' | 'behemoth' | 'heart';

export const BOSSES: readonly EnemyType[] = ['bellWarden', 'broodmother', 'ramhorn', 'mason'];

export type EliteTrait = 'armored' | 'swift' | 'vampiric' | 'volatile';
export type TrapKind = 'spike' | 'snare' | 'glyph';
export interface Trap { x: number; y: number; kind: TrapKind; revealed: boolean }
export type FloorEvent = 'shrine' | 'swarm' | 'dark' | 'vault';
export interface Blessing { label: string; bonus: Partial<Stats> }
export interface Shrine { x: number; y: number; options: Blessing[]; used: boolean }
export interface Vault { x: number; y: number; opened: boolean; guardId: string }

/**
 * Puzzles ride on half of the special floors, one kind for each: shrine floors light braziers in the order carved
 * on the shrine, vault floors hold pressure plates down together, dark floors gather lost mask pieces back to their
 * case, and swarm floors strike gongs from the deepest to the highest. Solving one opens a case holding a Unique.
 * Puzzles are optional: they add no foes and never block the stairs.
 */
export type PuzzleKind = 'braziers' | 'plates' | 'masks' | 'gongs';
export interface PuzzlePiece {
  x: number;
  y: number;
  /** Brazier sign, gong size or mask piece, for the label. */
  label: string;
  /** Braziers and gongs: lit or struck in this attempt. Masks: picked up. */
  done?: boolean;
  /** Plates: turns it stays down. */
  pressed?: number;
}
export interface Puzzle {
  kind: PuzzleKind;
  pieces: PuzzlePiece[];
  /** Braziers and gongs: the right order, as indexes into pieces. */
  order: number[];
  /** Braziers and gongs: how many are right so far. Masks: how many are back in the case. */
  progress: number;
  /** Masks picked up and not yet set in the case. */
  carried: number;
  /** Where the reward case stands. */
  case: Point;
  /** Braziers: someone has read the shrine's carving. */
  known: boolean;
  solved: boolean;
  /** What the case holds: a Unique, or a fine Epic once every Unique has been found. */
  reward: Item;
}

/** Share of special floors that carry a puzzle. */
export const PUZZLE_CHANCE = 0.5;
/** Pressure plates stay down for this many of your turns after someone steps off. */
export const PLATE_TURNS = 3;
/** A wrong brazier or gong jolts the hero for this share of max HP (never below 1 HP). */
export const PUZZLE_JOLT = 0.08;
export const PUZZLE_FOR: Record<FloorEvent, PuzzleKind> = { shrine: 'braziers', vault: 'plates', dark: 'masks', swarm: 'gongs' };
const BRAZIER_SIGNS = ['sun', 'moon', 'star', 'flame'];
const GONG_SIZES = ['great', 'middle', 'small', 'tiny'];
const MASK_PIECES = ['brow', 'cheek', 'chin'];

/** The tower changes every five floors: its look, its regulars and its boss. Past floor 20 the bands come back stronger. */
export interface Band { id: number; name: string; tile: [number, number]; wall: [number, number]; boss: EnemyType; adds: EnemyType[] }
export const BANDS: Band[] = [
  { id: 0, name: 'the Bell Halls', tile: [0x1f232b, 0x22262f], wall: [0x2c2f38, 0x3a3e4a], boss: 'bellWarden', adds: [] },
  { id: 1, name: 'the Root Warrens', tile: [0x1e251d, 0x222920], wall: [0x2f3626, 0x434d31], boss: 'broodmother', adds: ['thornback', 'sporecap'] },
  { id: 2, name: 'the Glass Galleries', tile: [0x1c2330, 0x1f2735], wall: [0x2a3446, 0x3d4d68], boss: 'ramhorn', adds: ['glasswing', 'prismeye'] },
  { id: 3, name: 'the Ember Vaults', tile: [0x281e1c, 0x2c211f], wall: [0x3e2a24, 0x573a2f], boss: 'mason', adds: ['cinderhound', 'ashwraith'] },
];
export function bandOf(floor: number): Band {
  if (floor < 5) return BANDS[0];
  return BANDS[1 + (Math.floor((floor - 5) / 5) % 3)];
}
/** Bosses past floor 20 are elder versions: a bigger version of their signature move. */
export function isElder(floor: number): boolean {
  return floor >= 20;
}
export function poolFor(floor: number): EnemyType[] {
  const b = bandOf(floor);
  if (b.id === 1) return ['gloop', 'needler', 'brute', 'shardling', 'lanternmoth', 'burrower', 'thornback', 'thornback', 'sporecap', 'sporecap'];
  if (b.id === 2) return ['needler', 'brute', 'shardling', 'lanternmoth', 'burrower', 'thornback', 'glasswing', 'glasswing', 'prismeye', 'prismeye'];
  if (b.id === 3) return ['brute', 'shardling', 'lanternmoth', 'burrower', 'glasswing', 'sporecap', 'cinderhound', 'cinderhound', 'ashwraith', 'ashwraith'];
  return floor >= 3 ? ['gloop', 'needler', 'brute'] : ['gloop', 'needler'];
}

/** Chance a regular enemy from floor 5 up is an elite. */
export const ELITE_CHANCE = 1 / 8;
/** Chance a floor from 5 up is a special floor. */
export const EVENT_CHANCE = 1 / 6;
export const ELITE_TRAITS: readonly EliteTrait[] = ['armored', 'swift', 'vampiric', 'volatile'];
export const ELITE_NAMES: Record<EliteTrait, string> = { armored: 'Armored', swift: 'Swift', vampiric: 'Vampiric', volatile: 'Volatile' };

export interface Statuses {
  stun: number;
  slow: number;
  brace: boolean;
  /** Caught in a snare: loses its next Move. */
  snare?: number;
}

export interface Unit {
  id: string;
  kind: 'hero' | 'enemy';
  /** For heroes: their index in the party. */
  heroIdx?: number;
  moved: boolean;
  acted: boolean;
  cooldowns: Record<string, number>;
  usedThisFloor: string[];
  name: string;
  enemyType?: EnemyType;
  isBoss: boolean;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
  stats: Stats;
  range: number;
  moveTiles: number;
  awake: boolean;
  statuses: Statuses;
  /** Boss turn counter, for its telegraphed attack. */
  bossTurns: number;
  /** The last hero to hit this enemy (the boss goes after them). */
  lastHitBy?: string;
  /** A burrower underground: can't be hit until it surfaces. */
  burrowed?: boolean;
  /** An elite enemy's trait. */
  elite?: EliteTrait;
  /** Called up by a boss: drops nothing. */
  summoned?: boolean;
}

export interface Point {
  x: number;
  y: number;
}

export interface Chest {
  x: number;
  y: number;
  opened: boolean;
  /** The boss that left it, for naming an Artifact after it. */
  boss?: string;
}

/**
 * player: your party's turn. cleared: someone reached the boss orb (leave or take the door up).
 * left: the party walked out through the start orb. lost: every hero fell.
 */
export type Phase = 'player' | 'cleared' | 'left' | 'lost';

/** Items a fallen hero dropped, waiting on the floor. */
export interface Pile {
  x: number;
  y: number;
  items: Item[];
  coins: number;
}

/** State shared by every floor of one day's climb. */
export interface Trip {
  /** Ids of every item picked up in the tower today. All are lost if the party leaves early. */
  itemIds: Set<string>;
  /** Shrine blessings for the rest of today's climb, for the whole party. */
  blessing?: Partial<Stats>;
}

export function newTrip(): Trip {
  return { itemIds: new Set(), blessing: {} };
}

/** A trip as plain JSON, for the save file. */
export interface TripSave { itemIds: string[]; blessing?: Partial<Stats> }

export function tripToSave(t: Trip): TripSave {
  return { itemIds: [...t.itemIds], blessing: t.blessing };
}

export function tripFromSave(s: TripSave): Trip {
  return { itemIds: new Set(s.itemIds), blessing: s.blessing ?? {} };
}

/** A floor in progress as plain JSON. The party's heroes and the trip are saved by the world. */
export interface BattleSave {
  floor: number;
  difficulty: number;
  guard: boolean;
  aura: { drain: number; slow: number } | null;
  /** The town-map ground under a night fight at the gate, if any. */
  ground?: GuardGround | null;
  rngState: number;
  heroOpts: HeroOptions[];
  walls: boolean[];
  units: Unit[];
  phase: Phase;
  turn: number;
  active: number;
  telegraph: Point[];
  chest: Chest | null;
  startOrb: Point;
  bossOrb: Point | null;
  piles: Pile[];
  log: BattleEvent[];
  bossDefeated: boolean;
  /** Party indexes of the heroes who fell on this floor. */
  fallen: number[];
  event: FloorEvent | null;
  traps: Trap[];
  shrine: Shrine | null;
  vault: Vault | null;
  puzzle?: Puzzle | null;
  tempWalls: Array<[string, number]>;
}

export interface BattleEvent {
  kind: 'attack' | 'miss' | 'heal' | 'move' | 'death' | 'info' | 'loot' | 'telegraph' | 'phase';
  /** For moves: where the unit came from and went to. */
  from?: Point;
  to?: Point;
  /** For phase events: whose turn starts. */
  side?: 'enemy' | 'player';
  unitId?: string;
  targetId?: string;
  amount?: number;
  text: string;
}

const ENEMY_NAMES: Record<EnemyType, string> = {
  gloop: 'Gloop',
  needler: 'Needler',
  brute: 'Lump Brute',
  bellWarden: 'Bell Warden',
  shardling: 'Shardling',
  shard: 'Shard',
  lanternmoth: 'Lanternmoth',
  burrower: 'Burrower',
  tusker: 'River tusker',
  broodmother: 'Broodmother',
  grub: 'Grub',
  ramhorn: 'Ramhorn',
  mason: 'Mason',
  thornback: 'Thornback',
  sporecap: 'Sporecap',
  glasswing: 'Glasswing',
  prismeye: 'Prism Eye',
  cinderhound: 'Cinderhound',
  ashwraith: 'Ash Wraith',
  husk: 'Corrupted husk',
  skulker: 'Skulker',
  behemoth: 'Behemoth',
  heart: 'Corruption heart',
};

export interface HeroOptions {
  /** HP and MP carried over from the floor below, when climbing on. */
  carry?: { hp: number; mp: number };
  /** Stat bonus that lasts until you exit the tower (the Rest Bonus meal, shrine blessings). */
  bonus?: Partial<Stats>;
}

export interface BattleOptions {
  /** Per party member, in party order. */
  heroes?: HeroOptions[];
  trip?: Trip;
  /** Fixes the floor's difficulty roll instead of rolling it (sims and tests). */
  difficulty?: number;
  /** A fight outside the tower (the palisade, the corrupted tower): these foes, no boss, beat them all. */
  guard?: { enemies: EnemyType[]; ground?: GuardGround };
  /** Standing in the corruption's slime: each of your turns drains this share of max HP (never below 1). Slow is unused. */
  aura?: { drain: number; slow: number };
  /** Ids of the Uniques found so far this game. A solved puzzle adds to it; a Unique that fades on the way out is taken off. */
  uniquesFound?: string[];
}

/** A fight on real ground (the town map at the east gate): what stands on each tile, and which tiles block. */
export interface GuardGround {
  /** WIDTH x HEIGHT, row by row: only for drawing. */
  kinds: string[];
  walls: boolean[];
  /** How thick the slime lies on each tile, 0 to 1: only for drawing. */
  slime?: number[];
}

/** Each floor rolls how hard it is this time: enemy HP and hit strength times 0.5 to 1.25. */
export const FLOOR_DIFFICULTY_MIN = 0.5;
export const FLOOR_DIFFICULTY_MAX = 1.25;

/** The floor's difficulty roll for a seed. Uses its own stream so layouts don't change. */
export function rollDifficulty(seed: number): number {
  const r = new Rng((seed ^ 0x5bd1e995) >>> 0).next();
  return Math.round((FLOOR_DIFFICULTY_MIN + r * (FLOOR_DIFFICULTY_MAX - FLOOR_DIFFICULTY_MIN)) * 100) / 100;
}

/** How a floor's difficulty roll feels to the climber who walks in. */
export function difficultyFeel(d: number): string {
  if (d < 0.7) return 'quiet, much easier than usual';
  if (d < 0.9) return 'calmer than usual';
  if (d <= 1.1) return 'about as usual';
  return 'restless, harder than usual';
}

/** Share of max HP and MP you recover on the stairs between floors when you keep climbing. */
export const LANDING_REST = 0.3;

/** Mana each hero gets back at the start of every turn: a little flat, plus a share of max mana. */
export const MP_REGEN_FLAT = 2;
export const MP_REGEN_SHARE = 0.06;
export const WIDTH = 14;
export const HEIGHT = 9;

/**
 * Damage after Defense: big hits punch through armor, small hits bounce off.
 * damage = hit x hit / (hit + Defense), at least 1.
 */
export function mitigate(raw: number, def: number): number {
  if (raw <= 0) return 1;
  return Math.max(1, Math.round((raw * raw) / (raw + Math.max(0, def))));
}

/** The raw hit that lands for `landed` damage against `def` Defense (the inverse of mitigate). */
export function rawFor(landed: number, def: number): number {
  return (landed + Math.sqrt(landed * landed + 4 * landed * Math.max(0, def))) / 2;
}

/** Chance to land a hit: Hit Chance reduced by the target's Dodge. */
export function hitChance(hit: number, dodge: number): number {
  const p = hit * (1 - dodge / (dodge + 600));
  return Math.min(0.99, Math.max(0.05, p));
}

/**
 * The hero we tune each floor against. Early floors assume a half-filled kit of armor (starter gear on floor 1),
 * rising to a full set of that floor's gear by floor 4. Everyone has a weapon from the start.
 */
export function referenceHero(floor: number): { hp: number; def: number; dmg: number } {
  // Floor 1 assumes starter gear; floors 2 and 3 ease up to a full kit of the floor's gear.
  const kit = floor === 1 ? 0.5 : floor === 2 ? 0.7 : floor === 3 ? 0.85 : 1;
  return { hp: (72 + 18 * floor) * kit, def: (40 + 7.4 * floor) * kit, dmg: 8 + 3.7 * floor };
}

/** Tuning knobs, per enemy type: share of the reference hero's HP per hit, and hits to kill it. */
export const ENEMY_TUNING: Record<EnemyType, { hitShare: number; hitsToKill: number; range: number; move: number; defShare: number }> = {
  gloop: { hitShare: 0.085, hitsToKill: 3, range: 1, move: 4, defShare: 0.2 },
  needler: { hitShare: 0.055, hitsToKill: 2, range: 4, move: 3, defShare: 0.1 },
  brute: { hitShare: 0.095, hitsToKill: 5, range: 1, move: 3, defShare: 0.5 },
  bellWarden: { hitShare: 0.1, hitsToKill: 10, range: 1, move: 3, defShare: 0.4 },
  /** Splits into two shards when it dies. */
  shardling: { hitShare: 0.085, hitsToKill: 3.5, range: 1, move: 3, defShare: 0.3 },
  shard: { hitShare: 0.05, hitsToKill: 1.2, range: 1, move: 4, defShare: 0.1 },
  /** Heals other enemies instead of attacking when any are hurt. */
  lanternmoth: { hitShare: 0.05, hitsToKill: 2.5, range: 3, move: 3, defShare: 0.1 },
  /** Hides underground, then surfaces beside whoever hit it last, or a random hero. */
  burrower: { hitShare: 0.11, hitsToKill: 3.5, range: 1, move: 3, defShare: 0.3 },
  tusker: { hitShare: 0.1, hitsToKill: 4, range: 1, move: 4, defShare: 0.2 },
  /** Bosses of the higher bands. */
  broodmother: { hitShare: 0.09, hitsToKill: 9, range: 1, move: 2, defShare: 0.4 },
  grub: { hitShare: 0.04, hitsToKill: 1, range: 1, move: 3, defShare: 0.1 },
  ramhorn: { hitShare: 0.1, hitsToKill: 10, range: 1, move: 3, defShare: 0.45 },
  mason: { hitShare: 0.1, hitsToKill: 10, range: 1, move: 3, defShare: 0.5 },
  /** Hurts whoever hits it in melee. */
  thornback: { hitShare: 0.08, hitsToKill: 4, range: 1, move: 3, defShare: 0.5 },
  /** Its spores slow you. */
  sporecap: { hitShare: 0.05, hitsToKill: 2.5, range: 3, move: 2, defShare: 0.15 },
  /** Fast and hard to hit. */
  glasswing: { hitShare: 0.07, hitsToKill: 2, range: 1, move: 5, defShare: 0.1 },
  /** Aims one turn, fires hard the next. */
  prismeye: { hitShare: 0.06, hitsToKill: 2, range: 5, move: 2, defShare: 0.1 },
  /** Hits harder when another hound is beside its prey. */
  cinderhound: { hitShare: 0.075, hitsToKill: 2.5, range: 1, move: 5, defShare: 0.2 },
  /** Its touch drains mana. */
  ashwraith: { hitShare: 0.06, hitsToKill: 2.5, range: 3, move: 3, defShare: 0.15 },
  /** Corruption's foot soldiers. */
  husk: { hitShare: 0.085, hitsToKill: 3, range: 1, move: 3, defShare: 0.25 },
  /** Quick, slippery saboteurs. */
  skulker: { hitShare: 0.07, hitsToKill: 2.2, range: 1, move: 5, defShare: 0.1 },
  /** What old corrupted towers send. */
  behemoth: { hitShare: 0.16, hitsToKill: 9, range: 1, move: 2, defShare: 0.5 },
  /** Rooted in place; lashes out from 3 tiles and grows husks. */
  heart: { hitShare: 0.08, hitsToKill: 14, range: 3, move: 0, defShare: 0.4 },
};

/** How much weaker a floor's enemies are for each level the hero is above it. */

/** Floors 2 to 9 hit a little harder: a lone hero in gear for the floor should win about half the time. */
export const EARLY_BITE = 0.3;
export function earlyBite(floor: number): number {
  return floor <= 1 ? 1 : 1 + EARLY_BITE * Math.max(0, (10 - floor) / 8);
}

/** A floor's enemies are the same whoever walks in. Gear decides how much they hurt. */
export function enemyStats(type: EnemyType, floor: number, difficulty = 1): { stats: Stats; hp: number; range: number; move: number } {
  const t = ENEMY_TUNING[type];
  const ref = referenceHero(floor);
  const def = Math.round(ref.def * t.defShare * 0.5);
  // Raw damage that lands as hitShare of the reference HP after the reference Defense.
  const dmg = Math.max(1, Math.round(rawFor(t.hitShare * ref.hp * earlyBite(floor) * difficulty, ref.def)));
  const hp = Math.max(4, Math.round(t.hitsToKill * mitigate(ref.dmg, def) * difficulty));
  const dodgeBase = type === 'needler' ? 10 : type === 'glasswing' || type === 'skulker' ? 20 : type === 'heart' ? 0 : 5;
  const stats: Stats = { ...ZERO_STATS, hit: 0.85, crit: BOSSES.includes(type) ? 0.05 : 0.03, def, dmg, dodge: dodgeBase + floor };
  return { stats, hp, range: t.range, move: t.move };
}

export class Battle {
  readonly floor: number;
  /** This visit's difficulty roll: enemy HP and hit strength are multiplied by it. */
  readonly difficulty: number;
  /** A fight outside the tower: win by beating every foe. */
  readonly guard: boolean;
  readonly aura: { drain: number; slow: number } | null;
  /** The real ground this fight is on, if it is on the town map. */
  readonly ground: GuardGround | null;
  readonly party: Hero[];
  readonly rng: Rng;
  readonly trip: Trip;
  readonly heroOpts: HeroOptions[];
  walls: boolean[];
  units: Unit[];
  phase: Phase = 'player';
  turn = 1;
  /** Index (in the party) of the hero you are giving orders to. */
  active = 0;
  /** Tiles the boss will strike on its next turn. */
  telegraph: Point[] = [];
  chest: Chest | null = null;
  startOrb: Point;
  /** Appears where the boss fell. Stepping on it clears the floor. */
  bossOrb: Point | null = null;
  piles: Pile[] = [];
  log: BattleEvent[] = [];
  bossDefeated = false;
  /** Heroes who fell on this floor, in order. */
  fallen: Hero[] = [];
  /** This floor's special event, if any. */
  event: FloorEvent | null = null;
  traps: Trap[] = [];
  shrine: Shrine | null = null;
  vault: Vault | null = null;
  puzzle: Puzzle | null = null;
  /** The game's list of Uniques found (shared with the world). */
  uniquesFound: string[] = [];
  /** Walls the Mason raised, by tile, with turns left. */
  tempWalls = new Map<string, number>();

  constructor(party: Hero | Hero[], floor: number, seed: number, opts: BattleOptions = {}) {
    this.party = Array.isArray(party) ? party : [party];
    if (this.party.length < 1 || this.party.length > 4) throw new Error('A party is 1 to 4 heroes.');
    this.floor = floor;
    this.rng = new Rng(seed);
    this.difficulty = opts.difficulty ?? rollDifficulty(seed);
    this.guard = !!opts.guard;
    this.aura = opts.aura ?? null;
    this.ground = opts.guard?.ground ?? null;
    this.trip = opts.trip ?? newTrip();
    this.heroOpts = this.party.map((_, i) => opts.heroes?.[i] ?? {});
    this.uniquesFound = opts.uniquesFound ?? [];
    const layout = opts.guard ? generateGuardLayout(opts.guard.enemies, this.rng, opts.guard.ground) : generateLayout(floor, this.rng);
    this.walls = layout.walls;
    this.startOrb = layout.start;
    this.units = [];
    const spots = this.spawnSpots(layout.start, this.party.length);
    this.party.forEach((hero, i) => {
      const u = this.makeHeroUnit(hero, i, spots[i]);
      const carry = this.heroOpts[i].carry;
      if (carry) {
        const rest = LANDING_REST + itemEffects(hero).reduce((n, e) => (e.kind === 'landingRest' ? n + e.pct : n), 0);
        u.hp = Math.max(1, Math.min(u.maxHp, Math.round(carry.hp + u.maxHp * rest)));
        u.mp = Math.max(0, Math.min(u.maxMp, Math.round(carry.mp + u.maxMp * rest)));
      }
      const manaBonus = itemEffects(hero).reduce((n, e) => (e.kind === 'manaOnFloorEntrance' ? n + e.amount : n), 0);
      u.mp = Math.min(u.maxMp, u.mp + manaBonus);
      this.units.push(u);
    });
    for (const e of layout.enemies) this.units.push(this.makeEnemy(e.type, e.x, e.y, e.id));
    if (!this.guard && floor >= 5) this.addVariety(seed);
    if (this.guard) {
      for (const u of this.units) if (u.kind === 'enemy') u.awake = true;
      this.push({ kind: 'info', text: this.aura ? (this.aura.drain > 0 ? `${layout.enemies.length} foes come at you. The purple slime underfoot drains ${(this.aura.drain * 100).toFixed(1)}% HP from each hero every turn${this.aura.slow ? `, and takes ${this.aura.slow} Move` : ''}.` : `${layout.enemies.length} foes come at you. The ground here is still clear of slime.`) : `Night watch: ${layout.enemies.length} shapes come out of the dark toward the palisade.` });
    } else {
      this.push({ kind: 'info', text: `${this.party.length > 1 ? 'Your party enters' : 'You enter'} Floor ${floor}${floor >= 5 ? `, in ${bandOf(floor).name}` : ''}. It feels ${difficultyFeel(this.difficulty)} (x${this.difficulty.toFixed(2)}).` });
      if (this.event) this.push({ kind: 'info', text: EVENT_TEXT[this.event] });
      if (this.puzzle) this.push({ kind: 'info', text: PUZZLE_TEXT[this.puzzle.kind] });
      const elites = this.enemies().filter((e) => e.elite);
      if (elites.length) this.push({ kind: 'info', text: `Something here is stronger than the rest: ${elites.map((e) => e.name).join(', ')}.` });
    }
    this.updateAwake();
  }

  /** Back-compat for single-hero code: the hero you are commanding. */
  get hero(): Hero {
    return this.party[this.active];
  }

  get heroMoved(): boolean {
    return this.heroUnit().moved;
  }

  get heroActed(): boolean {
    return this.heroUnit().acted;
  }

  // ---------- saving ----------

  toSave(): BattleSave {
    return structuredClone({
      floor: this.floor,
      difficulty: this.difficulty,
      guard: this.guard,
      aura: this.aura,
      ground: this.ground,
      rngState: this.rng.getState(),
      heroOpts: this.heroOpts,
      walls: this.walls,
      units: this.units,
      phase: this.phase,
      turn: this.turn,
      active: this.active,
      telegraph: this.telegraph,
      chest: this.chest,
      startOrb: this.startOrb,
      bossOrb: this.bossOrb,
      piles: this.piles,
      log: this.log,
      bossDefeated: this.bossDefeated,
      fallen: this.fallen.map((h) => this.party.indexOf(h)).filter((i) => i >= 0),
      event: this.event,
      traps: this.traps,
      shrine: this.shrine,
      vault: this.vault,
      puzzle: this.puzzle,
      tempWalls: [...this.tempWalls],
    });
  }

  /** Picks a saved floor back up exactly where it was, with the same party (in order) and trip. */
  static fromSave(s: BattleSave, party: Hero[], trip: Trip, uniquesFound: string[] = []): Battle {
    const d = structuredClone(s);
    const b = Object.create(Battle.prototype) as Battle;
    Object.assign(b, {
      floor: d.floor,
      difficulty: d.difficulty,
      guard: d.guard,
      aura: d.aura,
      ground: d.ground ?? null,
      party,
      rng: new Rng(d.rngState),
      trip,
      heroOpts: d.heroOpts,
      walls: d.walls,
      units: d.units,
      phase: d.phase,
      turn: d.turn,
      active: d.active,
      telegraph: d.telegraph,
      chest: d.chest,
      startOrb: d.startOrb,
      bossOrb: d.bossOrb,
      piles: d.piles,
      log: d.log,
      bossDefeated: d.bossDefeated,
      fallen: d.fallen.map((i) => party[i]).filter((h): h is Hero => !!h),
      event: d.event,
      traps: d.traps,
      shrine: d.shrine,
      vault: d.vault,
      puzzle: d.puzzle ?? null,
      uniquesFound,
      tempWalls: new Map(d.tempWalls),
    });
    return b;
  }

  // ---------- setup ----------

  private spawnSpots(start: Point, n: number): Point[] {
    const out: Point[] = [start];
    const cands: Point[] = [];
    for (let r = 1; r <= 3 && cands.length < 8; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = 0; dx <= r; dx++) {
          if (Math.abs(dx) + Math.abs(dy) !== r) continue;
          const p = { x: start.x + dx, y: start.y + dy };
          if (!this.isWall(p.x, p.y)) cands.push(p);
        }
      }
    }
    for (const c of cands) if (out.length < n && !out.some((o) => o.x === c.x && o.y === c.y)) out.push(c);
    return out;
  }

  private heroStats(hero: Hero, idx: number): Stats {
    const stats = totalStats(hero);
    for (const [k, v] of Object.entries(this.heroOpts[idx]?.bonus ?? {})) stats[k as keyof Stats] += v ?? 0;
    for (const [k, v] of Object.entries(this.trip?.blessing ?? {})) stats[k as keyof Stats] += v ?? 0;
    return stats;
  }

  private makeHeroUnit(hero: Hero, idx: number, p: Point): Unit {
    const stats = this.heroStats(hero, idx);
    return {
      id: `hero${idx}`, kind: 'hero', heroIdx: idx, name: hero.name, isBoss: false, x: p.x, y: p.y,
      hp: stats.hp, maxHp: stats.hp, mp: stats.mp, maxMp: stats.mp, stats,
      range: basicAttackRange(hero), moveTiles: moveTiles(stats, hero.classId), awake: true,
      statuses: { stun: 0, slow: 0, brace: false }, bossTurns: 0,
      moved: false, acted: false, cooldowns: {}, usedThisFloor: [],
    };
  }

  private makeEnemy(type: EnemyType, x: number, y: number, id: string): Unit {
    const e = enemyStats(type, this.floor, this.difficulty);
    return {
      id, kind: 'enemy', name: isElder(this.floor) && BOSSES.includes(type) ? `Elder ${ENEMY_NAMES[type]}` : ENEMY_NAMES[type], enemyType: type, isBoss: BOSSES.includes(type), x, y,
      hp: e.hp, maxHp: e.hp, mp: 0, maxMp: 0, stats: e.stats, range: e.range, moveTiles: e.move,
      awake: false, statuses: { stun: 0, slow: 0, brace: false }, bossTurns: 0,
      moved: false, acted: false, cooldowns: {}, usedThisFloor: [], burrowed: type === 'burrower',
    };
  }

  /** Floors from 5 up: elites, traps (from 6), and now and then a special floor. */
  private addVariety(seed: number): void {
    const regular = () => this.enemies().filter((e) => !e.isBoss);
    if (this.rng.chance(EVENT_CHANCE)) this.event = this.rng.pick(['shrine', 'swarm', 'dark', 'vault'] as const);
    if (this.event === 'swarm') {
      // Twice as many, each much weaker.
      const pool = poolFor(this.floor);
      const n = regular().length;
      for (let i = 0; i < n; i++) {
        const p = this.freeTile(3, WIDTH - 3);
        if (p) this.units.push(this.makeEnemy(this.rng.pick(pool), p.x, p.y, `w${i}`));
      }
      for (const e of regular()) {
        e.maxHp = Math.max(3, Math.round(e.maxHp * 0.55));
        e.hp = e.maxHp;
        e.stats = { ...e.stats, dmg: Math.max(1, Math.round(e.stats.dmg * 0.8)) };
      }
    } else {
      for (const e of regular()) if (this.rng.chance(ELITE_CHANCE)) this.makeElite(e, this.rng.pick(ELITE_TRAITS));
    }
    if (this.event === 'vault') {
      const p = this.freeTile(WIDTH - 7, WIDTH - 4);
      const g = p && this.freeTile(Math.max(1, p.x - 1), p.x + 1, (q) => dist(q, p) === 1);
      if (p && g) {
        const guard = this.makeEnemy(this.rng.pick(poolFor(this.floor)), g.x, g.y, 'vaultGuard');
        this.makeElite(guard, this.rng.pick(ELITE_TRAITS));
        this.units.push(guard);
        this.vault = { x: p.x, y: p.y, opened: false, guardId: guard.id };
      } else this.event = null;
    }
    if (this.event === 'shrine') {
      const p = this.freeTile(4, WIDTH - 5);
      if (p) {
        const ref = referenceHero(this.floor);
        const all: Blessing[] = [
          { label: 'Vigor: more max HP', bonus: { hp: Math.round(ref.hp * 0.12) } },
          { label: 'Edge: more Damage', bonus: { dmg: Math.round(ref.dmg * 0.15) } },
          { label: 'Ward: more Defense', bonus: { def: Math.round(ref.def * 0.15) } },
          { label: 'Focus: more Magic', bonus: { magic: Math.round(ref.dmg * 0.25) } },
          { label: 'Keen eye: better aim and crits', bonus: { hit: 0.05, crit: 0.03 } },
        ];
        const a = this.rng.pick(all);
        const b = this.rng.pick(all.filter((x) => x !== a));
        this.shrine = { x: p.x, y: p.y, options: [a, b], used: false };
      } else this.event = null;
    }
    if (this.floor >= 6) {
      const n = Math.min(5, 2 + Math.floor((this.floor - 6) / 5));
      for (let i = 0; i < n; i++) {
        const p = this.freeTile(2, WIDTH - 3);
        if (p) this.traps.push({ ...p, kind: this.rng.pick(['spike', 'snare', 'glyph'] as const), revealed: false });
      }
      this.revealTraps();
    }
    // Puzzles use their own dice, so a floor without one plays out exactly as it did before puzzles existed.
    if (this.event) this.addPuzzle(new Rng((seed ^ 0x2c1b3c6d) >>> 0));
  }

  private addPuzzle(rng: Rng): void {
    if (!this.event || !rng.chance(PUZZLE_CHANCE)) return;
    const kind = PUZZLE_FOR[this.event];
    const pieces: PuzzlePiece[] = [];
    const avoid = (p: Point) => pieces.every((q) => dist(p, q) >= 2) && dist(p, this.startOrb) >= 2;
    const caseAt = this.freeTile(3, WIDTH - 4, avoid, rng);
    if (!caseAt) return;
    const big = this.floor >= 15 ? 4 : 3;
    if (kind === 'braziers' || kind === 'gongs') {
      const labels = kind === 'braziers' ? BRAZIER_SIGNS : GONG_SIZES;
      for (let i = 0; i < big; i++) {
        const p = this.freeTile(2, WIDTH - 2, (q) => avoid(q) && dist(q, caseAt) >= 2, rng);
        if (!p) return;
        pieces.push({ ...p, label: labels[i] });
      }
    } else if (kind === 'masks') {
      for (const label of MASK_PIECES) {
        const p = this.freeTile(2, WIDTH - 1, (q) => avoid(q) && dist(q, caseAt) >= 3, rng);
        if (!p) return;
        pieces.push({ ...p, label });
      }
    } else {
      // Plates far enough apart that one hero has to run between them before the first one rises.
      const n = this.party.length >= 3 ? 3 : 2;
      for (let i = 0; i < n; i++) {
        const p = this.freeTile(2, WIDTH - 2, (q) => avoid(q) && dist(q, caseAt) >= 2 && pieces.every((o) => dist(o, q) >= 5 && dist(o, q) <= 8), rng);
        if (!p) return;
        pieces.push({ ...p, label: 'plate', pressed: 0 });
      }
    }
    // Braziers follow a random order, carved on the shrine. Gongs go from the deepest (great) to the highest.
    const order = pieces.map((_, i) => i);
    if (kind === 'braziers') for (let i = order.length - 1; i > 0; i--) { const j = rng.int(0, i); [order[i], order[j]] = [order[j], order[i]]; }
    const left = uniquesLeft(this.uniquesFound);
    const reward = left.length ? makeUnique(rng.pick(left), this.floor, rng) : generateItem(this.floor, rng, { rarity: 'epic' });
    this.puzzle = { kind, pieces, order, progress: 0, carried: 0, case: caseAt, known: false, solved: false, reward };
  }

  /** Text for the right order, once known: "sun, then star, then moon". */
  puzzleOrderText(): string {
    const p = this.puzzle;
    return p ? p.order.map((i) => p.pieces[i].label).join(', then ') : '';
  }

  /** A hero has just stepped onto a tile: light, strike, press or pick up whatever puzzle piece is there. */
  private puzzleStep(h: Unit): void {
    const pz = this.puzzle;
    if (!pz || pz.solved || h.hp <= 0) return;
    // Standing beside the shrine, the carving shows the braziers' order.
    if (pz.kind === 'braziers' && !pz.known && this.shrine && dist(h, this.shrine) <= 1) {
      pz.known = true;
      this.push({ kind: 'info', text: `${h.name} reads the carving on the shrine: light the braziers ${this.puzzleOrderText()}.` });
    }
    const i = pz.pieces.findIndex((q) => q.x === h.x && q.y === h.y);
    if (pz.kind === 'masks') {
      if (i >= 0 && !pz.pieces[i].done) {
        pz.pieces[i].done = true;
        pz.carried += 1;
        this.push({ kind: 'info', unitId: h.id, text: `${h.name} picks up the ${pz.pieces[i].label} of a broken mask.` });
      }
      if (pz.carried > 0 && dist(h, pz.case) <= 1) {
        pz.progress += pz.carried;
        this.push({ kind: 'info', unitId: h.id, text: `${h.name} sets ${pz.carried === 1 ? 'a piece' : `${pz.carried} pieces`} back in the case (${pz.progress} of ${pz.pieces.length}).` });
        pz.carried = 0;
        if (pz.progress >= pz.pieces.length) this.solvePuzzle(h, 'The mask is whole again. The case swings open.');
      }
      return;
    }
    if (i < 0) return;
    const piece = pz.pieces[i];
    if (pz.kind === 'plates') {
      const was = (piece.pressed ?? 0) > 0;
      piece.pressed = PLATE_TURNS;
      if (!was) this.push({ kind: 'info', unitId: h.id, text: `A plate sinks under ${h.name}'s feet with a grinding sound.` });
      this.checkPlates(h);
      return;
    }
    if (piece.done) return;
    const what = pz.kind === 'braziers' ? `the ${piece.label} brazier` : `the ${piece.label} gong`;
    if (pz.order[pz.progress] === i) {
      piece.done = true;
      pz.progress += 1;
      this.push({ kind: 'info', unitId: h.id, text: pz.kind === 'braziers' ? `${h.name} lights ${what}. It burns steady.` : `${h.name} strikes ${what}. The note hangs in the air.` });
      if (pz.progress >= pz.order.length) this.solvePuzzle(h, pz.kind === 'braziers' ? 'Every brazier burns. A case slides out of the floor.' : 'The last note rings true. A case rises out of the floor.');
      return;
    }
    // Wrong one: everything goes dark (or silent) again, with a jolt.
    for (const q of pz.pieces) q.done = false;
    pz.progress = 0;
    const amount = Math.min(h.hp - 1, Math.max(1, Math.round(h.maxHp * PUZZLE_JOLT)));
    if (amount > 0) h.hp -= amount;
    this.push({ kind: 'attack', targetId: h.id, amount: Math.max(0, amount), text: pz.kind === 'braziers' ? `${what[0].toUpperCase()}${what.slice(1)} flares wrong and burns ${h.name} for ${amount}. Every brazier goes out.` : `${what[0].toUpperCase()}${what.slice(1)} clangs sour and jolts ${h.name} for ${amount}. The other gongs fall silent.` });
  }

  /** Plates: solved when every plate is down at once. A unit standing on a plate (foes too) holds it down. */
  private checkPlates(by?: Unit): void {
    const pz = this.puzzle;
    if (!pz || pz.kind !== 'plates' || pz.solved) return;
    for (const q of pz.pieces) if (this.units.some((u) => u.hp > 0 && u.x === q.x && u.y === q.y)) q.pressed = Math.max(q.pressed ?? 0, PLATE_TURNS);
    if (pz.pieces.every((q) => (q.pressed ?? 0) > 0)) this.solvePuzzle(by ?? this.heroUnit(), 'Every plate is down at once. With a heavy click, a case opens.');
  }

  /** At the start of your turn, plates nobody stands on rise a little. */
  private tickPlates(): void {
    const pz = this.puzzle;
    if (!pz || pz.kind !== 'plates' || pz.solved) return;
    for (const q of pz.pieces) {
      if (this.units.some((u) => u.hp > 0 && u.x === q.x && u.y === q.y)) q.pressed = PLATE_TURNS;
      else if ((q.pressed ?? 0) > 0) {
        q.pressed = (q.pressed ?? 0) - 1;
        if (q.pressed === 0) this.push({ kind: 'info', text: 'A pressure plate grinds back up.' });
      }
    }
    this.checkPlates();
  }

  /** The case opens and the hero who solved it takes what's inside (or it waits on the case if their bag is full). */
  private solvePuzzle(h: Unit, text: string): void {
    const pz = this.puzzle!;
    pz.solved = true;
    this.push({ kind: 'info', text });
    const hero = this.heroOf(h);
    const item = pz.reward;
    if (item.uniqueId && !this.uniquesFound.includes(item.uniqueId)) this.uniquesFound.push(item.uniqueId);
    this.trip.itemIds.add(item.id);
    const label = item.uniqueId ? `a Unique: ${item.name}` : `${item.name} (Epic)`;
    if (addToInventory(hero, item)) this.push({ kind: 'loot', text: `${hero.name} takes ${label} (Value ${item.value}).` });
    else {
      this.piles.push({ x: pz.case.x, y: pz.case.y, items: [item], coins: 0 });
      this.push({ kind: 'loot', text: `${hero.name}'s bag is full. ${item.name} waits in the open case.` });
    }
  }

  /** An NPC party sometimes works out the floor's puzzle (they can solve an obvious problem now and then). */
  npcSolvePuzzle(): boolean {
    const pz = this.puzzle;
    const h = this.livingHeroes()[0];
    if (!pz || pz.solved || !h) return false;
    this.solvePuzzle(h, 'They work out the puzzle, and a case opens.');
    return true;
  }

  /** A random open tile with no unit, orb, trap, shrine or vault on it. */
  private freeTile(minX: number, maxX: number, ok: (p: Point) => boolean = () => true, rng: Rng = this.rng): Point | null {
    for (let tries = 0; tries < 200; tries++) {
      const p = { x: rng.int(minX, maxX), y: rng.int(0, HEIGHT - 1) };
      if (this.isWall(p.x, p.y) || this.unitAt(p.x, p.y)) continue;
      if (p.x === this.startOrb.x && p.y === this.startOrb.y) continue;
      if (this.traps.some((t) => t.x === p.x && t.y === p.y)) continue;
      if (this.shrine && this.shrine.x === p.x && this.shrine.y === p.y) continue;
      if (this.vault && this.vault.x === p.x && this.vault.y === p.y) continue;
      if (this.puzzle && (this.puzzle.pieces.some((q) => q.x === p.x && q.y === p.y) || (this.puzzle.case.x === p.x && this.puzzle.case.y === p.y))) continue;
      if (!ok(p)) continue;
      return p;
    }
    return null;
  }

  private makeElite(e: Unit, trait: EliteTrait): void {
    e.elite = trait;
    e.name = `${ELITE_NAMES[trait]} ${e.name}`;
    e.maxHp = Math.round(e.maxHp * 1.5);
    e.hp = e.maxHp;
    if (trait === 'armored') e.stats = { ...e.stats, def: Math.round(e.stats.def * 1.8) + 2 };
    if (trait === 'swift') { e.moveTiles += 2; e.stats = { ...e.stats, dodge: e.stats.dodge + 10 }; }
  }

  /** A lumen standing within 2 tiles sees traps clearly. */
  private revealTraps(): void {
    for (const t of this.traps) {
      if (t.revealed) continue;
      if (this.livingHeroes().some((u) => (this.heroOf(u).classId === 'lumen' || itemEffects(this.heroOf(u)).some((e) => e.kind === 'trapSense')) && dist(u, t) <= 2)) t.revealed = true;
    }
  }

  private springTrap(h: Unit): void {
    const i = this.traps.findIndex((t) => t.x === h.x && t.y === h.y);
    if (i < 0) return;
    const t = this.traps[i];
    this.traps.splice(i, 1);
    if (t.kind === 'spike') {
      const amount = Math.max(1, Math.round(h.maxHp * 0.12));
      h.hp = Math.max(0, h.hp - amount);
      this.push({ kind: 'attack', targetId: h.id, amount, text: `Spikes jab up under ${h.name} for ${amount}!` });
      if (h.hp === 0) this.onDeath(h, h);
    } else if (t.kind === 'snare' && itemEffects(this.heroOf(h)).some((e) => e.kind === 'snareProof')) {
      this.push({ kind: 'info', unitId: h.id, text: `A snare snaps shut beside ${h.name}'s foot and misses.` });
    } else if (t.kind === 'snare') {
      h.statuses.snare = 1;
      this.push({ kind: 'info', unitId: h.id, text: `A snare catches ${h.name}'s foot. They lose their next Move.` });
    } else {
      const amount = Math.round(h.maxMp * 0.3);
      h.mp = Math.max(0, h.mp - amount);
      this.push({ kind: 'info', unitId: h.id, text: `A glyph flares under ${h.name} and drains ${amount} MP.` });
    }
  }

  /** Whether a tile can be seen (a dark floor shows only what is near your heroes). */
  canSee(p: Point): boolean {
    return this.event !== 'dark' || this.livingHeroes().some((u) => dist(u, p) <= 3 + itemEffects(this.heroOf(u)).reduce((n, e) => (e.kind === 'darkSight' ? n + e.amount : n), 0));
  }

  /** At the shrine: take one blessing for the whole party, for the rest of today's climb. */
  takeBlessing(i: number): boolean {
    const s = this.shrine;
    if (!s || s.used || this.phase !== 'player') return false;
    if (!this.livingHeroes().some((u) => dist(u, s) <= 1)) return false;
    const b = s.options[i];
    if (!b) return false;
    s.used = true;
    const bl = (this.trip.blessing ??= {});
    // A Shrinekeeper's Wand in the party makes the blessing stronger.
    const boost = 1 + Math.max(0, ...this.livingHeroes().map((u) => itemEffects(this.heroOf(u)).reduce((n, e) => (e.kind === 'blessingBoost' ? n + e.pct : n), 0)));
    for (const [k, v] of Object.entries(b.bonus)) {
      const add = (v ?? 0) * boost;
      bl[k as keyof Stats] = (bl[k as keyof Stats] ?? 0) + (k === 'hit' || k === 'crit' ? Math.round(add * 1000) / 1000 : Math.round(add));
    }
    for (const u of this.livingHeroes()) this.refreshHeroStats(u.heroIdx!);
    this.push({ kind: 'info', text: `The shrine glows. ${b.label} for the rest of today's climb.` });
    return true;
  }

  /** The shrine is within reach of a hero and unused. */
  shrineReady(): boolean {
    const s = this.shrine;
    return !!s && !s.used && this.phase === 'player' && this.livingHeroes().some((u) => dist(u, s) <= 1);
  }

  // ---------- queries ----------

  heroUnits(): Unit[] {
    return this.units.filter((u) => u.kind === 'hero');
  }

  livingHeroes(): Unit[] {
    return this.heroUnits().filter((u) => u.hp > 0);
  }

  /** The hero you are commanding (or the given party member). */
  heroUnit(idx = this.active): Unit {
    const h = this.units.find((u) => u.kind === 'hero' && u.heroIdx === idx);
    if (!h) throw new Error('hero missing');
    return h;
  }

  heroOf(u: Unit): Hero {
    return this.party[u.heroIdx ?? 0];
  }

  enemies(): Unit[] {
    return this.units.filter((u) => u.kind === 'enemy' && u.hp > 0);
  }

  unitAt(x: number, y: number): Unit | undefined {
    return this.units.find((u) => u.hp > 0 && u.x === x && u.y === y);
  }

  isWall(x: number, y: number): boolean {
    return x < 0 || y < 0 || x >= WIDTH || y >= HEIGHT || this.walls[y * WIDTH + x] || this.tempWalls.has(`${x},${y}`);
  }

  inCombat(): boolean {
    return this.enemies().some((e) => e.awake);
  }

  /** The commanded hero stands on the start orb: the party may walk out, losing today's finds. */
  onStartOrb(): boolean {
    const h = this.heroUnit();
    return this.phase === 'player' && h.hp > 0 && h.x === this.startOrb.x && h.y === this.startOrb.y;
  }

  /** Kept for older callers: leaving early is only possible from the start orb. */
  canLeave(): boolean {
    return this.onStartOrb();
  }

  /** The active hero's abilities, with ranges stretched by set pieces. */
  abilities(): AbilityDef[] {
    const tw = heroTweaks(this.hero);
    return CLASSES[this.hero.classId].abilities.map((a) => (a.id === 'lightLance' && tw.has('lanceReach') ? { ...a, range: 6 } : a));
  }

  abilityStatus(a: AbilityDef): { usable: boolean; reason?: string } {
    const h = this.heroUnit();
    if (this.phase !== 'player') return { usable: false, reason: 'Not your turn.' };
    if (h.hp <= 0) return { usable: false, reason: 'Fallen.' };
    if (h.acted) return { usable: false, reason: 'Already acted this turn.' };
    if (a.oncePerFloor && h.usedThisFloor.includes(a.id)) return { usable: false, reason: 'Already used on this floor.' };
    if ((h.cooldowns[a.id] ?? 0) > 0) return { usable: false, reason: `Ready in ${h.cooldowns[a.id]} turn(s).` };
    if (h.mp < a.mana) return { usable: false, reason: 'Not enough mana.' };
    return { usable: true };
  }

  /** Tiles a unit can walk to this turn. */
  reachable(unit: Unit = this.heroUnit()): Map<string, number> {
    const maxSteps = Math.max(0, unit.moveTiles - (unit.statuses.slow > 0 ? 2 : 0) - (unit.kind === 'hero' && this.aura ? this.aura.slow : 0));
    const out = new Map<string, number>();
    const queue: Array<[number, number, number]> = [[unit.x, unit.y, 0]];
    const seen = new Set([`${unit.x},${unit.y}`]);
    while (queue.length) {
      const [x, y, d] = queue.shift()!;
      if (d > 0) out.set(`${x},${y}`, d);
      if (d === maxSteps) continue;
      for (const [dx, dy] of DIRS) {
        const nx = x + dx;
        const ny = y + dy;
        const key = `${nx},${ny}`;
        if (seen.has(key) || this.isWall(nx, ny)) continue;
        const occ = this.unitAt(nx, ny);
        if (occ && occ.id !== unit.id) continue;
        seen.add(key);
        queue.push([nx, ny, d + 1]);
      }
    }
    return out;
  }

  // ---------- party control ----------

  /** Give orders to another living party member. */
  selectHero(idx: number): boolean {
    if (this.phase !== 'player') return false;
    const u = this.heroUnits().find((h) => h.heroIdx === idx);
    if (!u || u.hp <= 0) return false;
    this.active = idx;
    return true;
  }

  /** Moves command to the next living hero who still has something to do this turn. */
  private advanceActive(): void {
    const order = this.livingHeroes().map((u) => u.heroIdx!);
    if (!order.length) return;
    const start = order.indexOf(this.active);
    for (let k = 1; k <= order.length; k++) {
      const idx = order[(start + k + order.length) % order.length];
      const u = this.heroUnit(idx);
      if (!(u.moved && u.acted)) {
        this.active = idx;
        return;
      }
    }
  }

  // ---------- player actions ----------

  heroMove(x: number, y: number): boolean {
    const h = this.heroUnit();
    if (this.phase !== 'player' || h.moved || h.hp <= 0) return false;
    if (h.statuses.stun > 0) return false;
    if (!this.reachable(h).has(`${x},${y}`)) return false;
    const from = { x: h.x, y: h.y };
    h.x = x;
    h.y = y;
    h.moved = true;
    this.push({ kind: 'move', unitId: h.id, from, to: { x, y }, text: '' });
    this.springTrap(h);
    if (this.phase !== 'player') return true;
    this.puzzleStep(h);
    this.revealTraps();
    this.updateAwake();
    if (h.hp > 0) this.tryPickups(h);
    this.afterStep();
    return true;
  }

  heroAttack(targetId: string): boolean {
    const h = this.heroUnit();
    if (this.phase !== 'player' || h.acted || h.hp <= 0) return false;
    const t = this.units.find((u) => u.id === targetId && u.hp > 0 && u.kind === 'enemy' && !u.burrowed);
    if (!t || dist(h, t) > h.range) return false;
    h.acted = true;
    this.strike(h, t, h.stats.dmg, { label: 'attacks' });
    this.afterHeroAction();
    return true;
  }

  useAbility(abilityId: string, target?: Point): boolean {
    const a = this.abilities().find((x) => x.id === abilityId);
    if (!a || !this.abilityStatus(a).usable) return false;
    const h = this.heroUnit();
    let enemy: Unit | undefined;
    if (a.target === 'enemy') {
      if (!target) return false;
      enemy = this.unitAt(target.x, target.y);
      if (!enemy || enemy.kind !== 'enemy' || enemy.burrowed || dist(h, enemy) > a.range) return false;
    }
    if (a.target === 'tile') {
      if (!target || dist(h, target) > a.range || this.isWall(target.x, target.y)) return false;
    }
    h.mp -= a.mana;
    if (a.cooldown > 0) {
      const cut = itemEffects(this.hero).reduce((n, e) => (e.kind === 'cooldownCut' ? n + e.amount : n), 0);
      h.cooldowns[a.id] = Math.max(1, a.cooldown + 1 - cut);
    }
    if (a.oncePerFloor) h.usedThisFloor.push(a.id);
    h.acted = true;

    const wd = h.stats.dmg;
    const mag = h.stats.magic;
    const tw = heroTweaks(this.hero);
    switch (a.id) {
      case 'shieldBash': {
        const hit = this.strike(h, enemy!, wd + Math.round(h.stats.def * (tw.has('bashFullDefense') ? 1 : 0.5)), { label: 'shield-bashes' });
        if (hit && enemy!.hp > 0 && (tw.has('bashAlwaysStuns') || this.rng.chance(0.6))) {
          enemy!.statuses.stun = 1;
          this.push({ kind: 'info', targetId: enemy!.id, text: `${enemy!.name} is stunned!` });
        }
        break;
      }
      case 'brace':
        h.statuses.brace = true;
        this.push({ kind: 'info', unitId: h.id, text: `${h.name} braces for impact.` });
        if (tw.has('braceCoversAllies')) {
          const near = this.livingHeroes().filter((u) => u !== h && dist(u, h) === 1);
          for (const u of near) u.statuses.brace = true;
          if (near.length) this.push({ kind: 'info', unitId: h.id, text: `The Unbroken Gate shelters ${near.map((u) => u.name).join(' and ')}.` });
        }
        break;
      case 'cleave': {
        const adj = this.enemies().filter((e) => dist(h, e) === 1 && !e.burrowed);
        if (adj.length === 0) this.push({ kind: 'info', text: 'Cleave hits nothing.' });
        for (const e of adj) this.strike(h, e, tw.has('cleaveHarder') ? Math.round(wd * 1.3) : wd, { label: 'cleaves' });
        break;
      }
      case 'secondWind':
        this.heal(h, Math.round(h.maxHp * (tw.has('secondWindStronger') ? 0.45 : 0.3)), 'Second Wind');
        break;
      case 'lightLance':
        this.strike(h, enemy!, Math.round(wd * 0.75) + mag, { label: 'casts Light Lance at' });
        break;
      case 'dazzle':
        enemy!.statuses.slow = tw.has('dazzleLonger') ? 3 : 2;
        enemy!.awake = true;
        this.push({ kind: 'info', targetId: enemy!.id, text: `${enemy!.name} is dazzled.` });
        break;
      case 'mend': {
        // Mend heals the most hurt ally within 3 tiles (yourself included). Set pieces reach further, heal more, or heal everyone.
        const reach = tw.has('mendReach') ? 5 : 3;
        const amount = Math.round((wd + mag) * (tw.has('mendStronger') ? 1.3 : 1));
        const inReach = this.livingHeroes().filter((u) => dist(u, h) <= reach).sort((p, q) => p.hp / p.maxHp - q.hp / q.maxHp);
        if (tw.has('mendEveryone')) for (const u of inReach) this.heal(u, amount, 'Mend');
        else this.heal(inReach[0] ?? h, amount, 'Mend');
        break;
      }
      case 'flare': {
        const hits = this.enemies().filter((e) => dist(e, target!) <= (tw.has('flareWide') ? 2 : 1) && !e.burrowed);
        if (hits.length === 0) this.push({ kind: 'info', text: 'Flare lights up empty floor.' });
        for (const e of hits) this.strike(h, e, Math.round((wd + mag) * 1.2), { label: 'flares', sureHit: true });
        break;
      }
    }
    this.afterHeroAction();
    return true;
  }

  /** Gear can be swapped mid-climb. While enemies hunt you it takes the hero's action; otherwise it's free. */
  equipStatus(): { usable: boolean; costsAction: boolean; reason?: string } {
    const h = this.heroUnit();
    if (this.phase !== 'player' && this.phase !== 'cleared') return { usable: false, costsAction: false, reason: 'Not now.' };
    if (h.hp <= 0) return { usable: false, costsAction: false, reason: 'Fallen.' };
    const costsAction = this.phase === 'player' && this.inCombat();
    if (costsAction && h.acted) return { usable: false, costsAction, reason: 'Already acted this turn.' };
    return { usable: true, costsAction };
  }

  heroEquip(itemId: string): InvResult {
    const st = this.equipStatus();
    if (!st.usable) return { ok: false, reason: st.reason ?? 'Not now.' };
    const item = this.hero.inventory.find((i) => i.id === itemId);
    const res = equip(this.hero, itemId);
    if (!res.ok) return res;
    this.refreshHeroStats(this.active);
    this.push({ kind: 'info', unitId: this.heroUnit().id, text: `${this.hero.name} equips ${item?.name ?? 'an item'}.` });
    if (st.costsAction) {
      this.heroUnit().acted = true;
      this.afterHeroAction();
    }
    return res;
  }

  /** Recomputes a hero's stats after a gear change. Gaining max HP or MP adds it; losing it caps you. */
  private refreshHeroStats(idx: number): void {
    const h = this.heroUnit(idx);
    const hero = this.party[idx];
    const stats = this.heroStats(hero, idx);
    const dHp = stats.hp - h.maxHp;
    const dMp = stats.mp - h.maxMp;
    h.stats = stats;
    h.maxHp = stats.hp;
    h.maxMp = stats.mp;
    h.hp = Math.max(1, Math.min(h.maxHp, h.hp + Math.max(0, dHp)));
    h.mp = Math.max(0, Math.min(h.maxMp, h.mp + Math.max(0, dMp)));
    h.range = basicAttackRange(hero);
    h.moveTiles = moveTiles(stats, hero.classId);
  }

  /** Drinks a potion (healing or mana): restores 40% and uses the hero's action. */
  drinkPotion(kind: 'heal' | 'mana'): boolean {
    const h = this.heroUnit();
    const hero = this.hero;
    if (this.phase !== 'player' || h.hp <= 0 || h.acted) return false;
    if (!hero.potions || hero.potions[kind] <= 0) return false;
    if (hasCurse(hero, 'noPotions')) return false;
    hero.potions[kind] -= 1;
    h.acted = true;
    if (kind === 'heal') this.heal(h, Math.round(h.maxHp * 0.4), 'A healing potion');
    else {
      const amount = Math.round(h.maxMp * 0.4);
      h.mp = Math.min(h.maxMp, h.mp + amount);
      this.push({ kind: 'heal', unitId: h.id, amount, text: `${h.name} drinks a mana potion (+${amount} MP).` });
    }
    this.afterHeroAction();
    return true;
  }

  /** Ends the whole party's turn. */
  endTurn(): void {
    if (this.phase !== 'player') return;
    this.runEnemyPhase();
  }

  /**
   * Walk out through the start orb. The whole party leaves, and every item picked up in the
   * tower today is lost, even gear someone put on.
   */
  leave(): boolean {
    if (!this.onStartOrb()) return false;
    let lost = 0;
    for (const hero of this.party) {
      const before = hero.inventory.length;
      // A Unique that fades goes back to the tower, to be found another day.
      for (const it of [...hero.inventory, ...SLOTS.map((sl) => hero.equipment[sl])]) {
        if (it?.uniqueId && this.trip.itemIds.has(it.id)) this.uniquesFound.splice(0, this.uniquesFound.length, ...this.uniquesFound.filter((u) => u !== it.uniqueId));
      }
      hero.inventory = hero.inventory.filter((i) => !this.trip.itemIds.has(i.id));
      lost += before - hero.inventory.length;
      for (const slot of SLOTS) {
        const it = hero.equipment[slot];
        if (it && this.trip.itemIds.has(it.id)) {
          delete hero.equipment[slot];
          lost++;
        }
      }
    }
    this.phase = 'left';
    this.push({ kind: 'info', text: lost ? `You leave through the start orb. ${lost} item${lost === 1 ? '' : 's'} found today fade away.` : 'You leave through the start orb.' });
    return true;
  }

  // ---------- resolution ----------

  /** Returns true if the attack landed. */
  private strike(att: Unit, target: Unit, raw: number, opts: { label: string; sureHit?: boolean; ignoreDodge?: boolean }): boolean {
    target.awake = true;
    if (att.kind === 'hero' && target.kind === 'enemy') target.lastHitBy = att.id;
    const dodge = opts.ignoreDodge ? 0 : target.stats.dodge;
    const hitP = hitChance(att.stats.hit * (att.statuses.slow > 0 && att.kind === 'enemy' ? 0.5 : 1), dodge);
    if (!opts.sureHit && !this.rng.chance(hitP)) {
      this.push({ kind: 'miss', unitId: att.id, targetId: target.id, text: `${att.name} ${opts.label} ${target.name} and misses.` });
      return false;
    }
    const crit = this.rng.chance(att.stats.crit);
    const attFx = att.kind === 'hero' ? itemEffects(this.heroOf(att)) : [];
    const critMult = 2 + attFx.reduce((n, e) => (e.kind === 'critDamage' ? n + e.pct : n), 0);
    let amount = mitigate(raw * (crit ? critMult : 1), target.stats.def);
    if (att.kind === 'hero') {
      for (const e of itemEffects(this.heroOf(att))) if (e.kind === 'elementalDamage') amount += e.amount;
      // Unique signature effects: more damage against certain foes.
      let more = 0;
      for (const e of attFx) {
        if (e.kind === 'stunnedBonus' && target.statuses.stun > 0) more += e.pct;
        if (e.kind === 'eliteBonus' && target.elite) more += e.pct;
        if (e.kind === 'bossBonus' && target.isBoss) more += e.pct;
        if (e.kind === 'crowdBonus' && this.enemies().filter((o) => dist(o, att) === 1).length >= 2) more += e.pct;
      }
      if (more > 0) amount = Math.round(amount * (1 + more));
    }
    // Stillwater Mail: the first hit that lands each floor does nothing.
    if (target.kind === 'hero' && !target.usedThisFloor.includes('firstHitWard') && itemEffects(this.heroOf(target)).some((e) => e.kind === 'firstHitWard')) {
      target.usedThisFloor.push('firstHitWard');
      this.push({ kind: 'info', unitId: target.id, text: `${att.name}'s blow slides off ${target.name}'s mail.` });
      return true;
    }
    if (target.statuses.brace) amount = Math.max(1, Math.round(amount * (target.kind === 'hero' && heroTweaks(this.heroOf(target)).has('braceStronger') ? 0.35 : 0.5)));
    target.hp = Math.max(0, target.hp - amount);
    // Legendary: once per floor, a killing blow leaves the hero standing at 1 HP.
    if (target.kind === 'hero' && target.hp === 0 && !target.usedThisFloor.includes('lastStand') && itemEffects(this.heroOf(target)).some((e) => e.kind === 'lastStand')) {
      target.hp = 1;
      target.usedThisFloor.push('lastStand');
      this.push({ kind: 'info', unitId: target.id, text: `${target.name} refuses to fall! (Legendary: last stand)` });
    }
    this.push({
      kind: 'attack', unitId: att.id, targetId: target.id, amount,
      text: `${att.name} ${opts.label} ${target.name} for ${amount}${crit ? ' (critical!)' : ''}.`,
    });
    if (att.kind === 'hero' && att.hp > 0) {
      const ls = attFx.reduce((n, e) => (e.kind === 'lifesteal' ? n + e.pct : n), 0);
      const heal = Math.min(att.maxHp - att.hp, Math.round(amount * ls));
      if (heal > 0) { att.hp += heal; this.push({ kind: 'heal', unitId: att.id, amount: heal, text: `${att.name}'s gear drinks ${heal} HP.` }); }
      if (target.hp > 0 && !att.usedThisFloor.includes('firstHitStun') && attFx.some((e) => e.kind === 'firstHitStun')) {
        att.usedThisFloor.push('firstHitStun');
        target.statuses.stun = Math.max(target.statuses.stun, 1);
        this.push({ kind: 'info', targetId: target.id, text: `${target.name} is stunned! (Legendary: first hit)` });
      }
    }
    if (att.elite === 'vampiric' && att.hp > 0) {
      const heal = Math.min(att.maxHp - att.hp, Math.round(amount * 0.5));
      if (heal > 0) { att.hp += heal; this.push({ kind: 'heal', unitId: att.id, amount: heal, text: `${att.name} drinks ${heal} HP from the wound.` }); }
    }
    if (target.kind === 'hero' && target.hp > 0) {
      if (att.enemyType === 'sporecap') { target.statuses.slow = Math.max(target.statuses.slow, 1); this.push({ kind: 'info', unitId: target.id, text: `Spores cling to ${target.name}: slowed next turn.` }); }
      if (att.enemyType === 'ashwraith') { const d = Math.max(2, Math.round(target.maxMp * 0.15)); target.mp = Math.max(0, target.mp - d); this.push({ kind: 'info', unitId: target.id, text: `The Ash Wraith's touch drains ${d} MP from ${target.name}.` }); }
    }
    if (target.hp === 0) this.onDeath(target, att);
    // Thorns gear: melee attackers take some of their hit back.
    if (target.kind === 'hero' && att.kind === 'enemy' && att.hp > 0 && dist(att, target) <= 1) {
      const th = itemEffects(this.heroOf(target)).reduce((n, e) => (e.kind === 'thorns' ? n + e.pct : n), 0);
      if (th > 0) {
        const back = Math.max(1, Math.round(amount * th));
        att.hp = Math.max(0, att.hp - back);
        this.push({ kind: 'attack', unitId: target.id, targetId: att.id, amount: back, text: `${att.name} is cut by ${target.name}'s thorns for ${back}.` });
        if (att.hp === 0) this.onDeath(att, target);
      }
    }
    // Mirror Buckler: ranged attackers take some of their hit back.
    if (target.kind === 'hero' && att.kind === 'enemy' && att.hp > 0 && dist(att, target) > 1) {
      const rf = itemEffects(this.heroOf(target)).reduce((n, e) => (e.kind === 'rangedReflect' ? n + e.pct : n), 0);
      if (rf > 0) {
        const back = Math.max(1, Math.round(amount * rf));
        att.hp = Math.max(0, att.hp - back);
        this.push({ kind: 'attack', unitId: target.id, targetId: att.id, amount: back, text: `${target.name}'s buckler throws ${back} back at ${att.name}.` });
        if (att.hp === 0) this.onDeath(att, target);
      }
    }
    // Thorns: hitting a thornback up close hurts.
    if (target.enemyType === 'thornback' && att.kind === 'hero' && dist(att, target) <= 1 && att.hp > 0) {
      const back = Math.max(1, Math.round(amount * 0.25));
      att.hp = Math.max(0, att.hp - back);
      this.push({ kind: 'attack', unitId: target.id, targetId: att.id, amount: back, text: `Thorns prick ${att.name} for ${back}.` });
      if (att.hp === 0) this.onDeath(att, target);
    }
    return true;
  }

  private heal(u: Unit, amount: number, source: string): void {
    const before = u.hp;
    u.hp = Math.min(u.maxHp, u.hp + amount);
    this.push({ kind: 'heal', unitId: u.id, amount: u.hp - before, text: `${source} restores ${u.hp - before} HP to ${u.name}.` });
  }

  private onDeath(dead: Unit, killer: Unit): void {
    if (dead.kind === 'hero') {
      const hero = this.heroOf(dead);
      this.fallen.push(hero);
      // Everything they carried drops where they fell. The party can pick it up.
      const items = [...hero.inventory, ...SLOTS.map((s) => hero.equipment[s]).filter((i): i is Item => !!i)];
      hero.inventory = [];
      hero.equipment = {};
      if (items.length || hero.coins) this.piles.push({ x: dead.x, y: dead.y, items, coins: 0 });
      this.push({ kind: 'death', unitId: dead.id, text: `${dead.name} falls and fades away.${items.length ? ' Their gear lies where they stood.' : ''}` });
      if (this.livingHeroes().length === 0) {
        this.phase = 'lost';
        return;
      }
      if (this.active === dead.heroIdx) this.advanceActive();
      return;
    }
    this.push({ kind: 'death', unitId: dead.id, text: `${dead.name} falls.` });
    if (dead.enemyType === 'shardling') this.splitShards(dead);
    if (dead.elite === 'volatile') {
      this.push({ kind: 'info', unitId: dead.id, text: `${dead.name} bursts!` });
      for (const u of this.livingHeroes()) if (dist(u, dead) <= 1 && this.phase === 'player') this.strike(dead, u, dead.stats.dmg, { label: 'bursts over', sureHit: true });
      if (this.phase !== 'player') return;
    }
    if (this.guard && this.enemies().length === 0) {
      this.phase = 'cleared';
      this.push({ kind: 'info', text: 'The last of them falls. The night goes quiet again.' });
    }
    if (killer.kind === 'hero') {
      for (const e of itemEffects(this.heroOf(killer))) {
        if (e.kind === 'healOnKill' && this.rng.chance(e.chance)) this.heal(killer, e.amount, 'Your gear');
      }
    }
    if (dead.isBoss) {
      this.bossDefeated = true;
      this.telegraph = [];
      this.tempWalls.clear();
      this.chest = { x: dead.x, y: dead.y, opened: false, boss: dead.name };
      this.bossOrb = this.orbSpotNear(dead);
      this.push({ kind: 'info', text: `The boss falls! A chest appears, and the boss orb glows. Step on the orb to clear Floor ${this.floor}.` });
      for (const u of this.livingHeroes()) for (const text of advanceCurses(this.heroOf(u), 'bosses')) this.push({ kind: 'info', unitId: u.id, text });
      for (const e of this.enemies()) e.awake = false;
      return;
    }
    // Things that spill out of the tower into the world drop nothing: no gear, no coins.
    if (this.guard) return;
    if (dead.summoned) return;
    const finder = killer.kind === 'hero' ? this.heroOf(killer) : this.hero;
    if (dead.elite) this.giveLoot(finder, [generateItem(this.floor, this.rng, { better: 0.4 })], 0);
    else if (this.rng.chance(0.35)) this.giveLoot(finder, [generateItem(this.floor, this.rng)], 0);
    const coins = this.rng.int(0, 2 + this.floor);
    if (coins > 0) finder.coins += coins;
  }

  /** A dead shardling breaks into two shards on free tiles next to it. */
  private splitShards(dead: Unit): void {
    let n = 0;
    for (const [dx, dy] of [[0, 0], ...DIRS]) {
      if (n >= 2) break;
      const p = { x: dead.x + dx, y: dead.y + dy };
      if (p.x < 0 || p.y < 0 || p.x >= WIDTH || p.y >= HEIGHT || this.isWall(p.x, p.y)) continue;
      if (this.units.some((u) => u.hp > 0 && u.x === p.x && u.y === p.y)) continue;
      const shard = this.makeEnemy('shard', p.x, p.y, `${dead.id}-s${n}`);
      shard.awake = true;
      this.units.push(shard);
      n++;
    }
    if (n) this.push({ kind: 'info', unitId: dead.id, text: `The Shardling cracks into ${n} shards!` });
  }

  private orbSpotNear(p: Point): Point {
    let best: Point | null = null;
    for (let y = 0; y < HEIGHT; y++) {
      for (let x = 0; x < WIDTH; x++) {
        if (this.isWall(x, y) || (x === p.x && y === p.y)) continue;
        if (this.units.some((u) => u.hp > 0 && u.x === x && u.y === y)) continue;
        const d = dist(p, { x, y });
        if (!best || d < dist(p, best) || (d === dist(p, best) && x > best.x)) best = { x, y };
      }
    }
    return best ?? { x: p.x, y: p.y };
  }

  private giveLoot(hero: Hero, items: Item[], coins: number): void {
    hero.coins += coins;
    for (const item of items) {
      if (addToInventory(hero, item)) {
        this.trip.itemIds.add(item.id);
        const tier = item.rarity && item.rarity !== 'common' ? `${item.rarity[0].toUpperCase()}${item.rarity.slice(1)}, ` : '';
        this.push({ kind: 'loot', text: `${this.party.length > 1 ? `${hero.name} finds` : 'Loot:'} ${item.name} (${tier}Value ${item.value}).` });
      } else {
        this.push({ kind: 'loot', text: `${hero.name}'s bag is full. ${item.name} is left behind.` });
      }
    }
    if (coins > 0) this.push({ kind: 'loot', text: `Coins: ${coins}.` });
  }

  private tryPickups(h: Unit): void {
    const hero = this.heroOf(h);
    // Chest: opens for whoever reaches it.
    if (this.chest && !this.chest.opened && dist(h, this.chest) <= 1) {
      this.chest.opened = true;
      this.push({ kind: 'info', text: `${h.name} opens the Floor ${this.floor} Boss Chest.` });
      const items = [generateItem(this.floor, this.rng, { better: 0.4 }), generateItem(this.floor, this.rng, { better: 0.4 })];
      if (this.rng.chance(0.5)) items.push(generateItem(this.floor, this.rng, { min: 'rare', better: 0.2 }));
      // From floor 40, now and then the chest holds an Artifact in the boss's likeness.
      if (this.floor >= ARTIFACT_FLOOR && this.rng.chance(artifactChance(this.floor))) items.push(generateArtifact(this.floor, this.rng, this.chest.boss));
      // From floor 20, once in a while something cursed lies among the rest.
      if (this.floor >= CURSE_FLOOR && this.rng.chance(CURSE_CHANCE)) items.push(generateCursed(this.floor, this.rng));
      this.giveLoot(hero, items, this.rng.int(5, 10) + this.floor * 3);
      // From floor 50, sometimes the chest holds a set piece for every hero in the party, each for their own class.
      if (this.floor >= SET_FLOOR && this.rng.chance(SET_CHANCE)) {
        for (const ph of this.party) {
          if (this.fallen.includes(ph)) continue;
          const have = SET_SLOTS.filter((sl) => [ph.equipment[sl], ...ph.inventory].some((i) => i?.set && i.slot === sl));
          const piece = generateSetPiece(this.floor, this.rng, ph.classId, have);
          if (piece) this.giveLoot(ph, [piece], 0);
        }
      }
    }
    // The vault opens once its guardian is down.
    const v = this.vault;
    if (v && !v.opened && dist(h, v) <= 1) {
      const guard = this.units.find((u) => u.id === v.guardId);
      if (guard && guard.hp > 0) this.push({ kind: 'info', text: `The vault is sealed while ${guard.name} stands.` });
      else {
        v.opened = true;
        this.push({ kind: 'info', text: `${h.name} opens the vault.` });
        const items = [generateItem(this.floor, this.rng, { better: 0.4 }), generateItem(this.floor, this.rng, { better: 0.4 })];
        if (this.rng.chance(0.75)) items.push(generateItem(this.floor, this.rng, { min: 'rare', better: 0.3 }));
        if (this.floor >= CURSE_FLOOR && this.rng.chance(CURSE_CHANCE)) items.push(generateCursed(this.floor, this.rng));
        this.giveLoot(hero, items, this.rng.int(5, 10) + this.floor * 2);
      }
    }
    // A fallen friend's gear.
    for (const pile of this.piles) {
      if (dist(h, pile) > 1 || pile.items.length === 0) continue;
      const taken: Item[] = [];
      while (pile.items.length && hero.inventory.length < bagLimit(hero)) {
        const it = pile.items.shift()!;
        hero.inventory.push(it);
        taken.push(it);
      }
      if (taken.length) this.push({ kind: 'loot', text: `${h.name} gathers ${taken.length} item${taken.length === 1 ? '' : 's'} left by the fallen.` });
      if (pile.items.length) this.push({ kind: 'loot', text: `${h.name}'s bag is full; ${pile.items.length} item(s) remain.` });
    }
    this.piles = this.piles.filter((p) => p.items.length);
    // The boss orb clears the floor.
    if (this.bossOrb && h.x === this.bossOrb.x && h.y === this.bossOrb.y) {
      this.phase = 'cleared';
      for (const u of this.livingHeroes()) {
        const hh = this.heroOf(u);
        for (const text of advanceCurses(hh, 'floors')) this.push({ kind: 'info', unitId: u.id, text });
        if (this.floor > hh.highestCleared) {
          hh.highestCleared = this.floor;
          this.push({ kind: 'info', text: `${hh.name} reaches level ${heroLevel(hh)}!` });
        }
      }
      this.push({ kind: 'info', text: `Floor ${this.floor} cleared. Leave the tower with everything, or take the door to Floor ${this.floor + 1}.` });
    }
  }

  private afterHeroAction(): void {
    this.updateAwake();
    this.tryPickups(this.heroUnit());
    this.afterStep();
  }

  /** After a hero acts: if everyone has moved and acted, the enemies go; otherwise pass command on. */
  private afterStep(): void {
    if (this.phase !== 'player') return;
    const h = this.heroUnit();
    if (!(h.moved && h.acted)) return;
    if (this.livingHeroes().every((u) => u.moved && u.acted)) this.runEnemyPhase();
    else this.advanceActive();
  }

  /** Enemies notice you within 4 tiles (the boss within 3), and a noticed enemy alerts others within 2 of it. */
  private updateAwake(): void {
    if (this.bossDefeated) return;
    for (const h of this.livingHeroes()) {
      for (const e of this.enemies()) {
        if (!e.awake && dist(h, e) <= (e.isBoss ? 3 : 4)) {
          e.awake = true;
          this.push({ kind: 'info', unitId: e.id, text: `${e.name} notices you.` });
        }
      }
    }
    // Enemies standing right next to a noticed one are alerted too (no chain reactions).
    const awake = this.enemies().filter((e) => e.awake);
    for (const e of this.enemies()) {
      if (e.awake || e.isBoss) continue;
      if (awake.some((a) => dist(a, e) <= 2)) {
        e.awake = true;
        this.push({ kind: 'info', unitId: e.id, text: `${e.name} is alerted.` });
      }
    }
  }

  /** The closest hero; on a tie, whoever hit this enemy last. Never the weakest on purpose. */
  private nearestHero(e: Unit): Unit | undefined {
    const last = (u: Unit) => (u.id === e.lastHitBy ? 0 : 1);
    return this.livingHeroes().sort((a, b) => dist(e, a) - dist(e, b) || last(a) - last(b))[0];
  }

  /**
   * Who an enemy goes after: the nearest hero, ties going to whoever hit it last. The boss: whoever hit it last.
   */
  targetFor(e: Unit): Unit | undefined {
    const heroes = this.livingHeroes();
    if (!heroes.length) return undefined;
    if (e.isBoss && e.lastHitBy) {
      const h = heroes.find((u) => u.id === e.lastHitBy);
      if (h) return h;
    }
    return this.nearestHero(e);
  }

  private runEnemyPhase(): void {
    for (const h of this.livingHeroes()) if (h.statuses.slow > 0) h.statuses.slow -= 1;
    const enemyTurn = this.enemies().some((e) => e.awake);
    if (enemyTurn) this.push({ kind: 'phase', side: 'enemy', text: 'Enemy turn' });
    for (const e of this.enemies()) {
      if (this.phase !== 'player') break;
      if (!e.awake) continue;
      if (e.statuses.stun > 0) {
        e.statuses.stun -= 1;
        this.push({ kind: 'info', unitId: e.id, text: `${e.name} is stunned and loses its turn.` });
        continue;
      }
      const target = this.targetFor(e);
      if (!target) break;
      if (e.isBoss) this.bossTurn(e, target);
      else this.enemyTurn(e, target);
      if (e.statuses.slow > 0) e.statuses.slow -= 1;
    }
    if (this.phase !== 'player') return;
    for (const [k, n] of [...this.tempWalls]) {
      if (n <= 1) this.tempWalls.delete(k);
      else this.tempWalls.set(k, n - 1);
    }
    // start of the party's next turn
    this.turn += 1;
    if (this.aura && this.aura.drain > 0) {
      for (const h of this.livingHeroes()) {
        const drain = this.aura.drain * (hasCurse(this.heroOf(h), 'slimeDrain') ? 2 : 1);
        const d = Math.min(h.hp - 1, Math.max(1, Math.round(h.maxHp * drain)));
        if (d > 0) { h.hp -= d; this.push({ kind: 'attack', targetId: h.id, amount: d, text: `The slime drains ${d} HP from ${h.name}.` }); }
      }
    }
    if (enemyTurn) this.push({ kind: 'phase', side: 'player', text: `Your turn (turn ${this.turn})` });
    for (const h of this.livingHeroes()) {
      const pct = itemEffects(this.heroOf(h)).reduce((n, e) => (e.kind === 'regen' ? n + e.pct : n), 0);
      const amt = Math.min(h.maxHp - h.hp, Math.round(h.maxHp * pct));
      if (amt > 0) { h.hp += amt; this.push({ kind: 'heal', unitId: h.id, amount: amt, text: `${h.name}'s gear mends ${amt} HP.` }); }
    }
    this.tickPlates();
    let stunnedAll = true;
    for (const h of this.livingHeroes()) {
      h.moved = false;
      h.acted = false;
      h.statuses.brace = false;
      for (const k of Object.keys(h.cooldowns)) h.cooldowns[k] = Math.max(0, h.cooldowns[k] - 1);
      h.mp = Math.min(h.maxMp, h.mp + MP_REGEN_FLAT + Math.floor(h.maxMp * MP_REGEN_SHARE));
      if (h.statuses.stun > 0) {
        h.statuses.stun -= 1;
        h.moved = true;
        h.acted = true;
        this.push({ kind: 'info', unitId: h.id, text: `${h.name} is stunned.` });
      } else stunnedAll = false;
      if ((h.statuses.snare ?? 0) > 0) {
        h.statuses.snare = 0;
        h.moved = true;
        this.push({ kind: 'info', unitId: h.id, text: `${h.name} works free of the snare (no Move this turn).` });
      }
    }
    const first = this.livingHeroes().find((u) => !(u.moved && u.acted));
    if (first) this.active = first.heroIdx!;
    if (stunnedAll && this.livingHeroes().length) this.runEnemyPhase();
  }

  private enemyTurn(e: Unit, h: Unit): void {
    if (e.enemyType === 'heart') return this.heartTurn(e, h);
    if (e.enemyType === 'burrower' && e.burrowed) return this.burrowerTurn(e);
    if (e.enemyType === 'lanternmoth' && this.mothHeal(e)) return;
    if (dist(e, h) > e.range) this.stepToward(e, h, e.range);
    if (dist(e, h) > e.range) return;
    if (e.enemyType === 'prismeye') {
      // Aims one turn, fires hard the next.
      e.bossTurns += 1;
      if (e.bossTurns % 2 === 1) { this.push({ kind: 'info', unitId: e.id, text: `The Prism Eye focuses on ${h.name}...` }); return; }
      this.strike(e, h, Math.round(e.stats.dmg * 1.8), { label: 'fires a beam at' });
      return;
    }
    let raw = e.stats.dmg;
    if (e.enemyType === 'cinderhound' && this.enemies().some((o) => o !== e && o.enemyType === 'cinderhound' && dist(o, h) <= 1)) raw = Math.round(raw * 1.3);
    this.strike(e, h, raw, { label: 'hits' });
  }

  /** A corruption heart never moves: every third turn it grows a husk, otherwise it lashes out from 3 tiles. */
  private heartTurn(e: Unit, h: Unit): void {
    e.bossTurns += 1;
    if (e.bossTurns % 3 === 0 && this.enemies().filter((u) => u.summoned).length < 3) {
      for (const [dx, dy] of DIRS) {
        const p = { x: e.x + dx, y: e.y + dy };
        if (this.isWall(p.x, p.y) || this.unitAt(p.x, p.y)) continue;
        const g = this.makeEnemy('husk', p.x, p.y, `${e.id}-h${e.bossTurns}`);
        g.awake = true;
        g.summoned = true;
        this.units.push(g);
        this.push({ kind: 'info', unitId: e.id, text: 'The heart pulses, and a husk tears itself free.' });
        return;
      }
    }
    const target = this.livingHeroes().filter((u) => dist(u, e) <= e.range).sort((a, c) => dist(e, a) - dist(e, c) || (a.id === e.lastHitBy ? -1 : c.id === e.lastHitBy ? 1 : 0))[0];
    if (target) this.strike(e, target, e.stats.dmg, { label: 'lashes' });
    void h;
  }

  /** Surfaces next to whoever hit it last, or a random hero (it can't attack the turn it comes up). */
  private burrowerTurn(e: Unit): void {
    const heroes = this.livingHeroes();
    const target = heroes.find((u) => u.id === e.lastHitBy) ?? (heroes.length ? this.rng.pick(heroes) : undefined);
    if (!target) return;
    let spot: Point | null = null;
    for (const [dx, dy] of DIRS) {
      const p = { x: target.x + dx, y: target.y + dy };
      if (p.x < 0 || p.y < 0 || p.x >= WIDTH || p.y >= HEIGHT || this.isWall(p.x, p.y)) continue;
      const occ = this.unitAt(p.x, p.y);
      if (occ && occ.id !== e.id) continue;
      spot = p;
      break;
    }
    if (!spot) return;
    const from = { x: e.x, y: e.y };
    e.x = spot.x;
    e.y = spot.y;
    e.burrowed = false;
    this.push({ kind: 'move', unitId: e.id, from, to: spot, text: `A Burrower bursts out of the floor beside ${target.name}!` });
  }

  /** Mends the most hurt other enemy in range. Returns true if it healed instead of attacking. */
  private mothHeal(e: Unit): boolean {
    const hurt = this.enemies().filter((o) => o !== e && o.hp < o.maxHp && dist(o, e) <= 3).sort((a, c) => a.hp / a.maxHp - c.hp / c.maxHp)[0];
    if (!hurt) return false;
    const amount = Math.max(1, Math.round(hurt.maxHp * 0.2));
    hurt.hp = Math.min(hurt.maxHp, hurt.hp + amount);
    this.push({ kind: 'heal', unitId: hurt.id, amount, text: `The Lanternmoth's glow mends ${hurt.name} for ${amount}.` });
    return true;
  }

  private bossTurn(e: Unit, h: Unit): void {
    if (e.enemyType === 'broodmother') return this.broodTurn(e, h);
    if (e.enemyType === 'ramhorn') return this.ramTurn(e, h);
    if (e.enemyType === 'mason') return this.masonTurn(e, h);
    return this.bellTurn(e, h);
  }

  /** The Broodmother swells one turn and births grubs the next, every fourth turn. */
  private broodTurn(e: Unit, h: Unit): void {
    e.bossTurns += 1;
    const phase = e.bossTurns % 4;
    if (phase === 3) this.push({ kind: 'telegraph', unitId: e.id, text: 'The Broodmother\'s sac swells. Something is about to hatch.' });
    if (phase === 0) {
      const alive = this.enemies().filter((u) => u.summoned).length;
      const want = Math.min((isElder(this.floor) ? 2 : 1), 3 - alive);
      let n = 0;
      for (const [dx, dy] of DIRS) {
        if (n >= want) break;
        const p = { x: e.x + dx, y: e.y + dy };
        if (this.isWall(p.x, p.y) || this.unitAt(p.x, p.y)) continue;
        const g = this.makeEnemy('grub', p.x, p.y, `${e.id}-g${e.bossTurns}-${n}`);
        g.awake = true;
        g.summoned = true;
        this.units.push(g);
        n++;
      }
      this.push({ kind: 'info', unitId: e.id, text: n ? `The Broodmother births ${n} grub${n === 1 ? '' : 's'}!` : 'The Broodmother strains, but there is no room.' });
      return;
    }
    this.enemyTurn(e, h);
  }

  /** The Ramhorn lowers its head along a line every third turn, then charges down it. */
  private ramTurn(e: Unit, h: Unit): void {
    e.bossTurns += 1;
    if (this.telegraph.length) {
      this.push({ kind: 'info', unitId: e.id, text: 'The Ramhorn charges!' });
      const from = { x: e.x, y: e.y };
      let hitSomeone = false;
      for (const p of this.telegraph) {
        const occ = this.unitAt(p.x, p.y);
        if (occ && occ.kind === 'hero') { this.strike(e, occ, e.stats.dmg * 2, { label: 'rams', sureHit: true }); hitSomeone = true; break; }
        if (occ || this.isWall(p.x, p.y)) break;
        e.x = p.x;
        e.y = p.y;
      }
      if (e.x !== from.x || e.y !== from.y) this.push({ kind: 'move', unitId: e.id, from, to: { x: e.x, y: e.y }, text: '' });
      if (!hitSomeone) this.push({ kind: 'info', text: 'The charge hits nothing but floor.' });
      this.telegraph = [];
      return;
    }
    if (e.bossTurns % 3 === 0) {
      const dx = h.x - e.x;
      const dy = h.y - e.y;
      const step = Math.abs(dx) >= Math.abs(dy) ? { x: Math.sign(dx), y: 0 } : { x: 0, y: Math.sign(dy) };
      const tiles: Point[] = [];
      for (let i = 1; i <= (isElder(this.floor) ? 8 : 6); i++) {
        const p = { x: e.x + step.x * i, y: e.y + step.y * i };
        if (this.isWall(p.x, p.y)) break;
        tiles.push(p);
      }
      if (tiles.length) {
        this.telegraph = tiles;
        this.push({ kind: 'telegraph', unitId: e.id, text: 'The Ramhorn paws the ground and lowers its horns. Get out of its line!' });
        return;
      }
    }
    this.enemyTurn(e, h);
  }

  /** The Mason marks a line of tiles every fourth turn, then raises stone walls there for 4 turns. */
  private masonTurn(e: Unit, h: Unit): void {
    e.bossTurns += 1;
    if (this.telegraph.length) {
      this.push({ kind: 'info', unitId: e.id, text: 'The Mason slams the floor. Stone walls rise!' });
      for (const p of this.telegraph) {
        const occ = this.unitAt(p.x, p.y);
        if (occ && occ.kind === 'hero') { if (this.phase === 'player') this.strike(e, occ, Math.round(e.stats.dmg * 1.5), { label: 'crushes', sureHit: true }); continue; }
        if (occ) continue;
        this.tempWalls.set(`${p.x},${p.y}`, 4);
      }
      this.telegraph = [];
      return;
    }
    if (e.bossTurns % 4 === 0) {
      // A wall through the hero's tile, across the way to the Mason.
      const across = Math.abs(h.x - e.x) >= Math.abs(h.y - e.y) ? { x: 0, y: 1 } : { x: 1, y: 0 };
      const half = isElder(this.floor) ? 3 : 2;
      const tiles: Point[] = [];
      for (let i = -half; i <= half; i++) {
        const p = { x: h.x + across.x * i, y: h.y + across.y * i };
        if (!this.isWall(p.x, p.y) && !(p.x === this.startOrb.x && p.y === this.startOrb.y)) tiles.push(p);
      }
      this.telegraph = tiles;
      this.push({ kind: 'telegraph', unitId: e.id, text: 'The Mason raises its maul. Walls will rise on the marked tiles!' });
      return;
    }
    this.enemyTurn(e, h);
  }

  /** The Bell Warden telegraphs a cross-shaped toll every third turn, then strikes it. */
  private bellTurn(e: Unit, h: Unit): void {
    e.bossTurns += 1;
    if (this.telegraph.length > 0) {
      const struck = this.livingHeroes().filter((u) => this.telegraph.some((p) => p.x === u.x && p.y === u.y));
      this.push({ kind: 'info', unitId: e.id, text: 'The bell tolls!' });
      if (struck.length) for (const u of struck) { if (this.phase === 'player') this.strike(e, u, e.stats.dmg * 2, { label: 'tolls the bell on', sureHit: true }); }
      else this.push({ kind: 'info', text: 'Everyone is clear of the toll.' });
      this.telegraph = [];
      return;
    }
    if (e.bossTurns % 3 === 0) {
      const tiles: Point[] = [];
      for (let d = -4; d <= 4; d++) {
        if (!this.isWall(e.x + d, e.y)) tiles.push({ x: e.x + d, y: e.y });
        if (d !== 0 && !this.isWall(e.x, e.y + d)) tiles.push({ x: e.x, y: e.y + d });
      }
      this.telegraph = tiles;
      this.push({ kind: 'telegraph', unitId: e.id, text: 'The Bell Warden raises its bell. Get out of the marked tiles!' });
      return;
    }
    this.enemyTurn(e, h);
  }

  /** Moves a unit along the shortest path toward a target until it is within range. */
  private stepToward(u: Unit, target: Unit, range: number): void {
    const maxSteps = Math.max(0, u.moveTiles - (u.statuses.slow > 0 ? 2 : 0));
    if (maxSteps === 0) return;
    const path = this.findPath(u, target, range);
    if (!path) return;
    const steps = Math.min(maxSteps, path.length);
    const dest = path[steps - 1];
    if (dest) {
      const from = { x: u.x, y: u.y };
      u.x = dest.x;
      u.y = dest.y;
      this.push({ kind: 'move', unitId: u.id, from, to: { x: dest.x, y: dest.y }, text: '' });
    }
  }

  private findPath(u: Unit, target: Unit, range: number): Point[] | null {
    const start = `${u.x},${u.y}`;
    const prev = new Map<string, string | null>([[start, null]]);
    const queue: Point[] = [{ x: u.x, y: u.y }];
    while (queue.length) {
      const p = queue.shift()!;
      if (dist(p, target) <= range && !(p.x === u.x && p.y === u.y)) {
        const path: Point[] = [];
        let key: string | null = `${p.x},${p.y}`;
        while (key && key !== start) {
          const [x, y] = key.split(',').map(Number);
          path.unshift({ x, y });
          key = prev.get(key) ?? null;
        }
        return path;
      }
      for (const [dx, dy] of DIRS) {
        const nx = p.x + dx;
        const ny = p.y + dy;
        const key = `${nx},${ny}`;
        if (prev.has(key) || this.isWall(nx, ny)) continue;
        const occ = this.unitAt(nx, ny);
        if (occ) continue;
        prev.set(key, `${p.x},${p.y}`);
        queue.push({ x: nx, y: ny });
      }
    }
    return null;
  }

  private push(e: BattleEvent): void {
    this.log.push(e);
  }
}

function itemEffects(hero: Hero) {
  return SLOTS.flatMap((s) => hero.equipment[s]?.effects ?? []);
}

const DIRS: Array<[number, number]> = [[1, 0], [-1, 0], [0, 1], [0, -1]];

export function dist(a: Point, b: Point): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

interface Layout {
  walls: boolean[];
  start: Point;
  enemies: Array<{ type: EnemyType; x: number; y: number; id: string }>;
}

const EVENT_TEXT: Record<FloorEvent, string> = {
  shrine: 'A quiet shrine glows somewhere on this floor. Stand beside it to take a blessing.',
  swarm: 'The floor crawls with things: many of them, each weaker than usual.',
  dark: 'This floor is dark. You can only see a few tiles around your heroes.',
  vault: 'A sealed vault stands on this floor, watched by a strong guardian.',
};

/** What the party notices about a puzzle as they walk in. */
export const PUZZLE_TEXT: Record<PuzzleKind, string> = {
  braziers: 'Cold braziers stand around the floor, and a sealed case waits among them. The shrine bears a carving.',
  plates: 'Stone pressure plates are set in the floor, far apart, around a sealed case.',
  masks: 'An empty mask case stands here. Pieces of the mask lie scattered somewhere in the dark.',
  gongs: 'Gongs of different sizes hang about the floor around a sealed case. A plaque reads: "From the deepest voice to the highest."',
};

/** The ground outside the palisade at night: sparse cover, the defenders on the left, foes coming from the right. */
export function generateGuardLayout(types: EnemyType[], rng: Rng, ground?: GuardGround): Layout {
  for (let attempt = 0; attempt < 50; attempt++) {
    const walls = ground ? [...ground.walls] : new Array<boolean>(WIDTH * HEIGHT).fill(false);
    const start = { x: 0, y: Math.floor(HEIGHT / 2) };
    if (!ground) for (let y = 0; y < HEIGHT; y++) for (let x = 3; x < WIDTH - 2; x++) if (rng.chance(0.07)) walls[y * WIDTH + x] = true;
    walls[start.y * WIDTH + start.x] = false;
    const open = (x: number, y: number) => x >= 0 && y >= 0 && x < WIDTH && y < HEIGHT && !walls[y * WIDTH + x];
    const seen = new Set<string>([`${start.x},${start.y}`]);
    const queue: Point[] = [start];
    while (queue.length) {
      const p = queue.shift()!;
      for (const [dx, dy] of DIRS) {
        const nx = p.x + dx, ny = p.y + dy;
        if (open(nx, ny) && !seen.has(`${nx},${ny}`)) { seen.add(`${nx},${ny}`); queue.push({ x: nx, y: ny }); }
      }
    }
    // Real ground is what it is: nooks the fight can't reach just stay empty.
    if (ground) for (let i = 0; i < walls.length; i++) if (!walls[i] && !seen.has(`${i % WIDTH},${Math.floor(i / WIDTH)}`)) walls[i] = true;
    let openCount = 0;
    for (let i = 0; i < walls.length; i++) if (!walls[i]) openCount++;
    if (seen.size !== openCount) continue;
    const used = new Set<string>([`${start.x},${start.y}`]);
    const enemies: Layout['enemies'] = [];
    let ok = true;
    types.forEach((type, i) => {
      for (let tries = 0; tries < 200; tries++) {
        const x = rng.int(WIDTH - 5, WIDTH - 1), y = rng.int(0, HEIGHT - 1);
        if (open(x, y) && !used.has(`${x},${y}`)) { used.add(`${x},${y}`); enemies.push({ type, x, y, id: `n${i}` }); return; }
      }
      ok = false;
    });
    if (ok) return { walls, start, enemies };
  }
  throw new Error('could not build a night layout');
}

/** Builds a floor: random pillars, every open tile reachable, regular foes mid-map and the boss on the right. */
export function generateLayout(floor: number, rng: Rng): Layout {
  for (let attempt = 0; attempt < 50; attempt++) {
    const walls = new Array<boolean>(WIDTH * HEIGHT).fill(false);
    const start = { x: 0, y: Math.floor(HEIGHT / 2) };
    for (let y = 0; y < HEIGHT; y++) {
      for (let x = 2; x < WIDTH - 1; x++) {
        if (rng.chance(0.13)) walls[y * WIDTH + x] = true;
      }
    }
    const open = (x: number, y: number) => x >= 0 && y >= 0 && x < WIDTH && y < HEIGHT && !walls[y * WIDTH + x];
    // flood fill from the start
    const seen = new Set<string>([`${start.x},${start.y}`]);
    const queue: Point[] = [start];
    while (queue.length) {
      const p = queue.shift()!;
      for (const [dx, dy] of DIRS) {
        const nx = p.x + dx;
        const ny = p.y + dy;
        if (open(nx, ny) && !seen.has(`${nx},${ny}`)) {
          seen.add(`${nx},${ny}`);
          queue.push({ x: nx, y: ny });
        }
      }
    }
    let openCount = 0;
    for (let i = 0; i < walls.length; i++) if (!walls[i]) openCount++;
    if (seen.size !== openCount) continue;

    const used = new Set<string>([`${start.x},${start.y}`]);
    const place = (minX: number, maxX: number): Point | null => {
      for (let tries = 0; tries < 200; tries++) {
        const x = rng.int(minX, maxX);
        const y = rng.int(0, HEIGHT - 1);
        if (open(x, y) && !used.has(`${x},${y}`)) {
          used.add(`${x},${y}`);
          return { x, y };
        }
      }
      return null;
    };
    const boss = place(WIDTH - 3, WIDTH - 1);
    if (!boss) continue;
    const enemies: Layout['enemies'] = [{ type: bandOf(floor).boss, ...boss, id: 'boss' }];
    const count = Math.min(5, 4 + Math.floor(floor / 10));
    const pool = poolFor(floor);
    let ok = true;
    for (let i = 0; i < count; i++) {
      const p = place(4, WIDTH - 4);
      if (!p) { ok = false; break; }
      enemies.push({ type: rng.pick(pool), ...p, id: `e${i}` });
    }
    if (!ok) continue;
    return { walls, start, enemies };
  }
  throw new Error('could not build a floor layout');
}
