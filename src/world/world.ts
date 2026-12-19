import { smartTurn } from '../core/autoplay';
import { Battle, newTrip } from '../core/battle';
import type { HeroOptions, Trip } from '../core/battle';
import { CLASSES, canEquip, discard, equip, heroLevel, newHero, totalStats } from '../core/hero';
import type { Hero, HeroClassId } from '../core/hero';
import { Rng } from '../core/rng';
import type { Item, Stats } from '../core/types';
import { SLOTS } from '../core/types';
import { ageBoost, buildingDef, jobSlots, pickBuilding, RARITY_WEIGHT, rollExtraBuildings } from './buildings';
import type { Building } from './buildings';
import { rollMoment } from './events';
import type { Moment } from './events';
import { JOBS, aJob, jobName } from './jobs';
import type { JobId } from './jobs';
import { LARKSPAN, makeLarkspanPeople } from './larkspan';
import { adjustFeeling, DAYS_PER_YEAR, feeling, isAdult, partnerOf, randomPersonality, rollProficiency, years } from './people';
import type { Assignment, Gender, Person } from './people';
import { helpReveal, talk } from './talk';

export const SAVE_VERSION = 2;
export const DAY_START = 6 * 60;
export const TOWER_CLOSES = 15 * 60;
export const DINNER = 18 * 60;
export const BEDTIME = 22 * 60;
const BLOCKS = [9 * 60, 12 * 60, 15 * 60, 18 * 60, 21 * 60];
/** Hours that pass outside while heroes are in the tower (morning to dinner). */
export const OUTSIDE_HOURS = 9;

export type WorldPhase = 'town' | 'tower' | 'chooseHero' | 'noHeroes';

export interface TownState {
  name: string;
  level: number;
  reserve: number;
  lifetimeDeposits: number;
  buildings: Array<Building & { addedAt: number }>;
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
  floors: number;
  deposited: number;
  fell: boolean;
  text: string;
}

export const MEALS = {
  eelSupper: { name: 'Eel supper', price: 3, mult: 1, ingredients: ['smoked eel'] },
  fordPlatter: { name: 'Ford platter (eel, flaxseed bread, watercress)', price: 8, mult: 1.6, ingredients: ['smoked eel', 'flaxseed', 'watercress'] },
} as const;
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

/** Value left over after upkeep needed to reach a level: 300 x level squared. */
export function levelCost(level: number): number {
  // Level 2 comes quickly, in about a week of steady climbing; after that, 300 x level squared.
  if (level === 2) return 500;
  return 300 * level * level;
}

/** A town needs more heroes than its level, and has room for only so many. */
export function heroesNeeded(level: number): number {
  return level + 1;
}
export function heroRoom(level: number): number {
  return level + 2 + Math.floor((level * level) / 10);
}

function gearScore(i: Item | undefined): number {
  if (!i) return 0;
  const s = i.stats;
  return (s.dmg ?? 0) * 2 + (s.def ?? 0) + (s.hp ?? 0) * 0.5 + (s.magic ?? 0) * 1.5 + (s.mp ?? 0) * 0.3 + (s.dodge ?? 0) * 0.5 + (s.hit ?? 0) * 50 + (s.crit ?? 0) * 50;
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

  private constructor(seed: number) {
    this.seed = seed >>> 0;
    this.rng = new Rng(this.seed ^ 0x2c1b3c6d);
    this.town = { name: LARKSPAN.name, level: 1, reserve: 110, lifetimeDeposits: 0, buildings: [] };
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
    return w;
  }

  /** The tower spawns a new hero. */
  private spawnHero(name: string, gender: Gender, isPlayer: boolean): Person {
    const id = isPlayer ? 'player' : `hero-${this.day}-${this.rng.int(0, 99999)}`;
    const p: Person = {
      id, name, gender, age: this.rng.int(19, 30) * DAYS_PER_YEAR, role: 'hero', job: 'hero', workplace: null,
      personality: randomPersonality(this.rng), proficiency: rollProficiency(this.rng, { hero: 0.7 }), coins: 10, mood: 60,
      ageLimit: this.rng.int(45, 72), feelings: {}, bonds: {}, outOfWorkDays: 0, assignment: 'climb', isPlayer,
      wish: 'wants to understand why the tower chose them', secret: 'remembers nothing before the light', lastTalkDay: -1,
    };
    p.hero = newHero(name, classFor(p, this.rng));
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

  living(): Person[] {
    return this.people.filter((p) => !p.gone);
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
      if (p.hero && canEquip(p.hero, item) && gearScore(item) > gearScore(p.hero.equipment[item.slot])) {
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
    if (p.role === 'hero' && !p.isPlayer) p.assignment = a;
  }

  // ---------- party and meals ----------

  invite(id: string): { ok: boolean; reason?: string } {
    const p = this.person(id);
    if (p.role !== 'hero' || p.gone || p.isPlayer) return { ok: false, reason: 'Only heroes can enter the tower.' };
    if (this.climbedToday || this.phase !== 'town' || this.time >= TOWER_CLOSES) return { ok: false, reason: 'It is too late to climb today.' };
    if (this.party.includes(id)) return { ok: true };
    if (this.party.length >= 4) return { ok: false, reason: 'A party is at most four.' };
    if (feeling(p, this.playerId) < -10) return { ok: false, reason: `${p.name.split(' ')[0]} won't climb with you.` };
    this.party.push(id);
    return { ok: true };
  }

  uninvite(id: string): void {
    this.party = this.party.filter((x) => x !== id || x === this.playerId);
  }

  partyPeople(): Person[] {
    if (!this.party.includes(this.playerId)) this.party.unshift(this.playerId);
    return this.party.map((id) => this.person(id)).filter((p) => !p.gone && p.hero);
  }

  mealPrice(m: MealId): number {
    return MEALS[m].price * this.partyPeople().length;
  }

  canEat(): boolean {
    return this.phase === 'town' && !this.ateToday && !this.climbedToday && this.hasBuilding('inn');
  }

  /** Breakfast at the inn for the whole party. Its Rest Bonus lasts until you leave the tower. */
  eat(m: MealId): { ok: boolean; reason?: string } {
    if (!this.canEat()) return { ok: false, reason: 'Not now.' };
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
    const mult = MEALS[this.ateToday].mult * (inn ? ageBoost(inn) : 1);
    const L = Math.max(1, this.town.level);
    return { hp: Math.round(10 * L * mult), mp: Math.round(5 * L * mult), def: Math.round(2 * L * mult) };
  }

  // ---------- tower ----------

  canEnterTower(): { ok: boolean; reason?: string } {
    if (this.phase !== 'town') return { ok: false, reason: 'Not now.' };
    if (this.climbedToday) return { ok: false, reason: 'One trip a day. The tower is sealed to you until tomorrow.' };
    if (this.time >= TOWER_CLOSES) return { ok: false, reason: 'Too late in the day to climb.' };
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
    this.climbedWith = party.map((p) => p.id);
    this.phase = 'tower';
    const bonus = this.restBonus();
    const opts: HeroOptions[] = party.map(() => ({ bonus }));
    this.battle = new Battle(party.map((p) => p.hero!), 1, this.floorSeed(1), { heroes: opts, trip: this.trip });
    // Time passes outside while you climb.
    this.spend(Math.max(0, 9 * 60 - this.time));
    return this.battle;
  }

  private floorSeed(floor: number): number {
    return (this.seed ^ Math.imul(floor, 0x9e3779b1) ^ Math.imul(this.day * 7 + floor, 0x85ebca6b) ^ this.rng.int(0, 0xffff)) >>> 0;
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
    const bonus = this.restBonus();
    const opts: HeroOptions[] = party.map((p) => {
      const u = b.heroUnits().find((x) => b.heroOf(x) === p.hero);
      return { bonus, carry: u ? { hp: u.hp, mp: u.mp } : undefined };
    });
    this.battle = new Battle(party.map((p) => p.hero!), b.floor + 1, this.floorSeed(b.floor + 1), { heroes: opts, trip: this.trip! });
    return this.battle;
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
    if (b.phase === 'cleared' || b.phase === 'player') this.tripHours += floorHours(b.floor, this.partyLevel());
    else this.tripHours += floorHours(b.floor, this.partyLevel()) * 0.6;
    const climbers = this.partyPeople();
    const cleared = b.phase === 'cleared';
    this.dropFallenFromParty(b);
    // Climbing together builds bonds, more so after a good day.
    const alive = climbers.filter((p) => !p.gone);
    for (const a of alive) for (const c of alive) if (a !== c) adjustFeeling(a, c.id, cleared ? 8 : 4);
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
    const others = this.heroes().filter((p) => !p.isPlayer);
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
    for (let i = 0; i < 7; i++) this.endDay();
    const p = this.spawnHero(name, gender, true);
    for (const o of this.living()) o.feelings[p.id] = Math.round(o.personality.warmth * 10);
    this.people.push(p);
    this.party = [p.id];
    this.notices.push(`A week passes. Then, one evening, the tower flares, and ${name} stumbles out into ${this.town.name}.`);
  }

  // ---------- NPC climbs ----------

  /** Heroes outside your party climb off-screen with the same rules, then deposit at the fountain. */
  private resolveNpcClimbs(): void {
    if (this.npcClimbsDone) return;
    this.npcClimbsDone = true;
    this.climbReports = [];
    for (const p of this.heroes()) {
      if (p.isPlayer || this.party.includes(p.id) || this.climbedWith.includes(p.id) || p.assignment !== 'climb' || !p.hero) continue;
      this.climbReports.push(this.npcClimb(p));
    }
  }

  npcClimb(p: Person): ClimbReport {
    const hero = p.hero!;
    const lvl = heroLevel(hero);
    // Alone, heroes judge by their gear, not their level, and the cautious stay further below it.
    const worn = SLOTS.map((s) => hero.equipment[s]?.floor ?? 0);
    const gearLevel = Math.floor(worn.reduce((a, b) => a + b, 0) / SLOTS.length);
    const margin = p.personality.courage >= 0.7 ? 2 : p.personality.courage >= 0.4 ? 3 : 4;
    const comfort = Math.max(1, Math.min(lvl, gearLevel) - margin);
    const trip = newTrip();
    let carry: { hp: number; mp: number } | undefined;
    let floors = 0;
    let hours = 0;
    let fell = false;
    for (let f = 1; f <= comfort; f++) {
      const b = new Battle(hero, f, this.floorSeed(f + 31), { heroes: [{ carry }], trip });
      // Climb turn by turn. A hero alone runs for the start orb when badly hurt; it usually works.
      const fleeAt = 0.3 + (1 - p.personality.courage) * 0.2;
      let fled = false;
      // A floor that drags on past 60 turns: they give up and walk out the start orb.
      for (let t = 0; t < 60 && b.phase === 'player'; t++) {
        smartTurn(b);
        const u = b.heroUnit(0);
        if (b.phase === 'player' && u.hp > 0 && u.hp < u.maxHp * fleeAt) { fled = true; break; }
      }
      hours += floorHours(f, lvl);
      const stalled = !fled && b.phase === 'player';
      if (fled || stalled) {
        // Running hurt usually works; walking out of a quiet floor always does. Either way, today's finds fade.
        if (fled && this.rng.chance(0.05)) { fell = true; break; }
        for (const it of [...hero.inventory]) if (trip.itemIds.has(it.id)) discard(hero, it.id);
        for (const slot of SLOTS) { const it = hero.equipment[slot]; if (it && trip.itemIds.has(it.id)) delete hero.equipment[slot]; }
        floors = 0;
        break;
      }
      if (b.phase === 'lost') { fell = true; break; }
      if (b.phase !== 'cleared') break;
      floors = f;
      const u = b.heroUnit(0);
      carry = { hp: u.hp, mp: u.mp };
      if (u.hp < u.maxHp * (0.4 + (1 - p.personality.courage) * 0.2)) break;
    }
    p.age += (hours - OUTSIDE_HOURS) / 24;
    const first = p.name.split(' ')[0];
    if (fell) {
      this.onFall(p);
      return { who: p.id, floors, deposited: 0, fell: true, text: `${first} went up alone and did not come back.` };
    }
    // Keep upgrades, then deposit (or sell) the rest, shaded by personality.
    for (const item of [...hero.inventory]) {
      if (canEquip(hero, item) && gearScore(item) > gearScore(hero.equipment[item.slot]) * 1.05) equip(hero, item.id);
    }
    const keepShare = p.personality.greed > 0.6 ? 0.4 : p.personality.warmth > 0.7 && p.personality.greed < 0.3 ? 0 : 0.1;
    const items = [...hero.inventory].sort((a, b) => b.value - a.value);
    let deposited = 0;
    let sold = 0;
    items.forEach((it, i) => {
      if (i < Math.floor(items.length * keepShare)) {
        sold += Math.round(it.value * 0.6);
      } else {
        deposited += it.value;
      }
    });
    hero.inventory = [];
    p.coins += sold;
    this.town.reserve += deposited;
    this.town.lifetimeDeposits += deposited;
    this.checkRetirement(p);
    p.mood = Math.max(0, p.mood - (floors > 0 ? 2 : 0));
    return { who: p.id, floors, deposited, fell: false, text: floors ? `${first} climbed to floor ${floors} and deposited ${deposited} Value.` : `${first} turned back early today.` };
  }

  // ---------- fountain and gear ----------

  deposit(itemIds: string[]): number {
    if (this.phase !== 'town') return 0;
    const hero = this.playerHero();
    const items = hero.inventory.filter((i) => itemIds.includes(i.id));
    for (const i of items) discard(hero, i.id);
    const total = items.reduce((n, i) => n + i.value, 0);
    this.town.reserve += total;
    this.town.lifetimeDeposits += total;
    for (const p of this.townsfolk()) adjustFeeling(p, this.playerId, Math.min(3, total / 100));
    return total;
  }

  canSell(): boolean {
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
    if (this.time < DINNER) this.spend(DINNER - this.time);
    this.resolveNpcClimbs();
    const ledger = this.runEconomy();
    // Upkeep, then level changes.
    const cost = upkeep(this.town.level);
    let short = false;
    let change: LevelChange | null = null;
    if (this.town.reserve >= cost) {
      this.town.reserve -= cost;
      while (this.town.reserve >= levelCost(this.town.level + 1)) {
        this.town.reserve -= levelCost(this.town.level + 1);
        change = this.levelUp(change);
      }
    } else {
      short = true;
      this.town.reserve = 0;
      if (this.town.level > 0) change = this.levelDown();
    }
    this.assignJobs();
    const departures = this.dailyPeople();
    const report: DayReport = { day: this.day, upkeep: cost, short, change, ledger, departures };
    this.lastReport = report;
    // A new day.
    for (const p of this.living()) p.age += 1;
    this.day += 1;
    this.time = DAY_START;
    this.climbedToday = false;
    this.climbedWith = [];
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
      if (!p.job || p.job === 'hero' || !p.workplace) continue;
      const b = this.building(p.workplace);
      const pay = Math.round(JOBS[p.job].wage * (0.6 + p.proficiency[p.job]) * (b ? ageBoost(b) : 1) * efficiency);
      p.coins += pay;
      wages += pay;
    }
    const lines = [`Buildings paid ${wages} coins in wages${mayor ? ` (the mayor's efficiency: x${efficiency.toFixed(2)})` : ''}.`];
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
      lines.push('With no inn, everyone eats cold at home.');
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
      if (Object.values(p.bonds).includes('spouse')) p.mood += 1;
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

  private levelUp(prev: LevelChange | null): LevelChange {
    const from = prev?.from ?? this.town.level;
    const to = this.town.level + 1;
    this.town.level = to;
    for (const b of this.town.buildings) {
      b.age += 1;
      b.level = Math.min(5, b.level + 1);
    }
    const added: string[] = [...(prev?.added ?? [])];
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

  private levelDown(): LevelChange {
    const from = this.town.level;
    const to = from - 1;
    this.town.level = to;
    const lost = this.town.buildings.filter((b) => b.addedAt > Math.max(1, to)).map((b) => b.defId);
    this.town.buildings = this.town.buildings.filter((b) => !lost.includes(b.defId));
    for (const b of this.town.buildings) b.level = Math.max(1, b.level - 1);
    this.dropOrphanJobs();
    this.notices.push(`The fountain ran dry. ${this.town.name} falls to level ${to}.`);
    return { from, to, added: [], lost, promoted: [] };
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
      pick.role = 'hero';
      pick.job = 'hero';
      pick.workplace = null;
      pick.assignment = 'rest';
      pick.ageLimit = this.rng.int(Math.max(years(pick) + 15, 45), 75);
      pick.hero = newHero(pick.name, classFor(pick, this.rng));
      pick.mood = Math.min(100, pick.mood + 20);
      out.push(pick.id);
      this.notices.push(`${pick.name} wakes with a new menu in their mind: they are a hero now, a ${CLASSES[pick.hero.classId].name}.`);
      this.moments.push({ day: this.day, time: this.time, text: `${pick.name} has become a hero.`, who: [pick.id], big: true });
    }
    return out;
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

  toSave(): object {
    return {
      version: SAVE_VERSION,
      seed: this.seed,
      rngState: this.rng.getState(),
      day: this.day,
      time: this.phase === 'tower' ? DINNER : this.time,
      phase: this.phase === 'tower' ? 'town' : this.phase,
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
    });
    w.party = [w.playerId];
    return w;
  }
}

/** Total stats for a person's hero, if they have one. */
export function heroStats(p: Person): Stats | null {
  return p.hero ? totalStats(p.hero) : null;
}

export { SLOTS };
