import { CLASSES, addToInventory, bagLimit, basicAttackRange, equip, heroLevel, moveTiles, totalStats } from './hero';
import type { AbilityDef, Hero, InvResult } from './hero';
import { generateItem } from './items';
import { Rng } from './rng';
import type { Item, Stats } from './types';
import { SLOTS, ZERO_STATS } from './types';

export type EnemyType = 'gloop' | 'needler' | 'brute' | 'bellWarden' | 'shardling' | 'shard' | 'lanternmoth' | 'burrower' | 'tusker';

export interface Statuses {
  stun: number;
  slow: number;
  brace: boolean;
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
}

export interface Point {
  x: number;
  y: number;
}

export interface Chest {
  x: number;
  y: number;
  opened: boolean;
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
}

export function newTrip(): Trip {
  return { itemIds: new Set() };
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
  /** A night watch in town instead of a tower floor: these foes come at the palisade, no boss. */
  guard?: { enemies: EnemyType[] };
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
  /** Hides underground, then surfaces beside the least armored hero. */
  burrower: { hitShare: 0.11, hitsToKill: 3.5, range: 1, move: 3, defShare: 0.3 },
  tusker: { hitShare: 0.1, hitsToKill: 4, range: 1, move: 4, defShare: 0.2 },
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
  const stats: Stats = { ...ZERO_STATS, hit: 0.85, crit: type === 'bellWarden' ? 0.05 : 0.03, def, dmg, dodge: (type === 'needler' ? 10 : 5) + floor };
  return { stats, hp, range: t.range, move: t.move };
}

export class Battle {
  readonly floor: number;
  /** This visit's difficulty roll: enemy HP and hit strength are multiplied by it. */
  readonly difficulty: number;
  /** A night watch in town: win by beating every foe. */
  readonly guard: boolean;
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

  constructor(party: Hero | Hero[], floor: number, seed: number, opts: BattleOptions = {}) {
    this.party = Array.isArray(party) ? party : [party];
    if (this.party.length < 1 || this.party.length > 4) throw new Error('A party is 1 to 4 heroes.');
    this.floor = floor;
    this.rng = new Rng(seed);
    this.difficulty = opts.difficulty ?? rollDifficulty(seed);
    this.guard = !!opts.guard;
    this.trip = opts.trip ?? newTrip();
    this.heroOpts = this.party.map((_, i) => opts.heroes?.[i] ?? {});
    const layout = opts.guard ? generateGuardLayout(opts.guard.enemies, this.rng) : generateLayout(floor, this.rng);
    this.walls = layout.walls;
    this.startOrb = layout.start;
    this.units = [];
    const spots = this.spawnSpots(layout.start, this.party.length);
    this.party.forEach((hero, i) => {
      const u = this.makeHeroUnit(hero, i, spots[i]);
      const carry = this.heroOpts[i].carry;
      if (carry) {
        u.hp = Math.max(1, Math.min(u.maxHp, Math.round(carry.hp + u.maxHp * LANDING_REST)));
        u.mp = Math.max(0, Math.min(u.maxMp, Math.round(carry.mp + u.maxMp * LANDING_REST)));
      }
      const manaBonus = itemEffects(hero).reduce((n, e) => (e.kind === 'manaOnFloorEntrance' ? n + e.amount : n), 0);
      u.mp = Math.min(u.maxMp, u.mp + manaBonus);
      this.units.push(u);
    });
    for (const e of layout.enemies) this.units.push(this.makeEnemy(e.type, e.x, e.y, e.id));
    if (this.guard) {
      for (const u of this.units) if (u.kind === 'enemy') u.awake = true;
      this.push({ kind: 'info', text: `Night watch: ${layout.enemies.length} shapes come out of the dark toward the palisade.` });
    } else {
      this.push({ kind: 'info', text: `${this.party.length > 1 ? 'Your party enters' : 'You enter'} Floor ${floor}. It feels ${difficultyFeel(this.difficulty)} (x${this.difficulty.toFixed(2)}).` });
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
      id, kind: 'enemy', name: ENEMY_NAMES[type], enemyType: type, isBoss: type === 'bellWarden', x, y,
      hp: e.hp, maxHp: e.hp, mp: 0, maxMp: 0, stats: e.stats, range: e.range, moveTiles: e.move,
      awake: false, statuses: { stun: 0, slow: 0, brace: false }, bossTurns: 0,
      moved: false, acted: false, cooldowns: {}, usedThisFloor: [], burrowed: type === 'burrower',
    };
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
    return x < 0 || y < 0 || x >= WIDTH || y >= HEIGHT || this.walls[y * WIDTH + x];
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

  abilities(): AbilityDef[] {
    return CLASSES[this.hero.classId].abilities;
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
    const maxSteps = Math.max(0, unit.moveTiles - (unit.statuses.slow > 0 ? 2 : 0));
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
    this.updateAwake();
    this.tryPickups(h);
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
    if (a.cooldown > 0) h.cooldowns[a.id] = a.cooldown + 1;
    if (a.oncePerFloor) h.usedThisFloor.push(a.id);
    h.acted = true;

    const wd = h.stats.dmg;
    const mag = h.stats.magic;
    switch (a.id) {
      case 'shieldBash': {
        const hit = this.strike(h, enemy!, wd + Math.round(h.stats.def * 0.5), { label: 'shield-bashes' });
        if (hit && enemy!.hp > 0 && this.rng.chance(0.6)) {
          enemy!.statuses.stun = 1;
          this.push({ kind: 'info', targetId: enemy!.id, text: `${enemy!.name} is stunned!` });
        }
        break;
      }
      case 'brace':
        h.statuses.brace = true;
        this.push({ kind: 'info', unitId: h.id, text: `${h.name} braces for impact.` });
        break;
      case 'cleave': {
        const adj = this.enemies().filter((e) => dist(h, e) === 1 && !e.burrowed);
        if (adj.length === 0) this.push({ kind: 'info', text: 'Cleave hits nothing.' });
        for (const e of adj) this.strike(h, e, wd, { label: 'cleaves' });
        break;
      }
      case 'secondWind':
        this.heal(h, Math.round(h.maxHp * 0.3), 'Second Wind');
        break;
      case 'lightLance':
        this.strike(h, enemy!, Math.round(wd * 0.75) + mag, { label: 'casts Light Lance at' });
        break;
      case 'dazzle':
        enemy!.statuses.slow = 2;
        enemy!.awake = true;
        this.push({ kind: 'info', targetId: enemy!.id, text: `${enemy!.name} is dazzled.` });
        break;
      case 'mend': {
        // Mend heals the most hurt ally within 3 tiles (yourself included).
        const ally = this.livingHeroes().filter((u) => dist(u, h) <= 3).sort((p, q) => p.hp / p.maxHp - q.hp / q.maxHp)[0] ?? h;
        this.heal(ally, wd + mag, 'Mend');
        break;
      }
      case 'flare': {
        const hits = this.enemies().filter((e) => dist(e, target!) <= 1 && !e.burrowed);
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
    let amount = mitigate(raw * (crit ? 2 : 1), target.stats.def);
    if (att.kind === 'hero') {
      for (const e of itemEffects(this.heroOf(att))) if (e.kind === 'elementalDamage') amount += e.amount;
    }
    if (target.statuses.brace) amount = Math.max(1, Math.round(amount * 0.5));
    target.hp = Math.max(0, target.hp - amount);
    this.push({
      kind: 'attack', unitId: att.id, targetId: target.id, amount,
      text: `${att.name} ${opts.label} ${target.name} for ${amount}${crit ? ' (critical!)' : ''}.`,
    });
    if (target.hp === 0) this.onDeath(target, att);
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
      this.chest = { x: dead.x, y: dead.y, opened: false };
      this.bossOrb = this.orbSpotNear(dead);
      this.push({ kind: 'info', text: `The boss falls! A chest appears, and the boss orb glows. Step on the orb to clear Floor ${this.floor}.` });
      for (const e of this.enemies()) e.awake = false;
      return;
    }
    // Things that spill out of the tower into the world drop nothing: no gear, no coins.
    if (this.guard) return;
    const finder = killer.kind === 'hero' ? this.heroOf(killer) : this.hero;
    if (this.rng.chance(0.35)) this.giveLoot(finder, [generateItem(this.floor, this.rng)], 0);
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
        this.push({ kind: 'loot', text: `${this.party.length > 1 ? `${hero.name} finds` : 'Loot:'} ${item.name} (Value ${item.value}).` });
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
      const items = [generateItem(this.floor, this.rng), generateItem(this.floor, this.rng)];
      if (this.rng.chance(0.5)) items.push(generateItem(this.floor, this.rng, { rarity: 'rare' }));
      this.giveLoot(hero, items, this.rng.int(5, 10) + this.floor * 3);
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

  private nearestHero(e: Unit): Unit | undefined {
    return this.livingHeroes().sort((a, b) => dist(e, a) - dist(e, b) || a.hp - b.hp)[0];
  }

  /**
   * Who an enemy goes after. Brutes: whoever is closest. Gloops and needlers: the least armored hero
   * they can reach this turn. The boss: whoever hit it last.
   */
  targetFor(e: Unit): Unit | undefined {
    const heroes = this.livingHeroes();
    if (!heroes.length) return undefined;
    if (e.isBoss && e.lastHitBy) {
      const h = heroes.find((u) => u.id === e.lastHitBy);
      if (h) return h;
    }
    if (e.enemyType === 'needler' || e.enemyType === 'gloop') {
      const reach = e.moveTiles + e.range;
      const inReach = heroes.filter((h) => dist(e, h) <= reach);
      if (inReach.length) return inReach.sort((a, b) => a.stats.def - b.stats.def || dist(e, a) - dist(e, b))[0];
    }
    return this.nearestHero(e);
  }

  private runEnemyPhase(): void {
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
    // start of the party's next turn
    this.turn += 1;
    if (enemyTurn) this.push({ kind: 'phase', side: 'player', text: `Your turn (turn ${this.turn})` });
    let stunnedAll = true;
    for (const h of this.livingHeroes()) {
      h.moved = false;
      h.acted = false;
      h.statuses.brace = false;
      for (const k of Object.keys(h.cooldowns)) h.cooldowns[k] = Math.max(0, h.cooldowns[k] - 1);
      h.mp = Math.min(h.maxMp, h.mp + 1 + Math.floor(h.maxMp * 0.03));
      if (h.statuses.stun > 0) {
        h.statuses.stun -= 1;
        h.moved = true;
        h.acted = true;
        this.push({ kind: 'info', unitId: h.id, text: `${h.name} is stunned.` });
      } else stunnedAll = false;
    }
    const first = this.livingHeroes().find((u) => !(u.moved && u.acted));
    if (first) this.active = first.heroIdx!;
    if (stunnedAll && this.livingHeroes().length) this.runEnemyPhase();
  }

  private enemyTurn(e: Unit, h: Unit): void {
    if (e.enemyType === 'burrower' && e.burrowed) return this.burrowerTurn(e);
    if (e.enemyType === 'lanternmoth' && this.mothHeal(e)) return;
    if (dist(e, h) > e.range) this.stepToward(e, h, e.range);
    if (dist(e, h) <= e.range) this.strike(e, h, e.stats.dmg, { label: 'hits' });
  }

  /** Surfaces next to the least armored hero (it can't attack the turn it comes up). */
  private burrowerTurn(e: Unit): void {
    const target = this.livingHeroes().sort((a, c) => a.stats.def - c.stats.def)[0];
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

  /** The Bell Warden telegraphs a cross-shaped toll every third turn, then strikes it. */
  private bossTurn(e: Unit, h: Unit): void {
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

/** The ground outside the palisade at night: sparse cover, the defenders on the left, foes coming from the right. */
export function generateGuardLayout(types: EnemyType[], rng: Rng): Layout {
  for (let attempt = 0; attempt < 50; attempt++) {
    const walls = new Array<boolean>(WIDTH * HEIGHT).fill(false);
    const start = { x: 0, y: Math.floor(HEIGHT / 2) };
    for (let y = 0; y < HEIGHT; y++) for (let x = 3; x < WIDTH - 2; x++) if (rng.chance(0.07)) walls[y * WIDTH + x] = true;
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
    const enemies: Layout['enemies'] = [{ type: 'bellWarden', ...boss, id: 'boss' }];
    const count = Math.min(5, 4 + Math.floor(floor / 10));
    const pool: EnemyType[] = floor >= 5
      ? ['gloop', 'needler', 'brute', 'shardling', 'lanternmoth', 'burrower']
      : floor >= 3 ? ['gloop', 'needler', 'brute'] : ['gloop', 'needler'];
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
