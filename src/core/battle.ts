import { CLASSES, addToInventory, basicAttackRange, equip, heroLevel, moveTiles, totalStats } from './hero';
import type { AbilityDef, Hero, InvResult } from './hero';
import { generateItem } from './items';
import { Rng } from './rng';
import type { Item, Stats } from './types';
import { SLOTS, ZERO_STATS } from './types';

export type EnemyType = 'gloop' | 'needler' | 'brute' | 'bellWarden';

export interface Statuses {
  stun: number;
  slow: number;
  brace: boolean;
}

export interface Unit {
  id: string;
  kind: 'hero' | 'enemy';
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

export type Phase = 'player' | 'lost' | 'left';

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
};

export interface BattleOptions {
  /** HP and MP carried over from the floor below, when climbing without going home. */
  carry?: { hp: number; mp: number };
  bonus?: Partial<Stats>;
}

/** Share of max HP and MP you recover on the stairs between floors when you keep climbing. */
export const LANDING_REST = 0.3;

export const WIDTH = 14;
export const HEIGHT = 9;

/** Damage after Defense: Defense reduces damage by def / (def + 100). */
export function mitigate(raw: number, def: number): number {
  return Math.max(1, Math.round(raw * (100 / (100 + Math.max(0, def)))));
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
  const kit = Math.min(1, 0.5 + 0.17 * (floor - 1));
  return { hp: (72 + 18 * floor) * kit, def: (40 + 7.4 * floor) * kit, dmg: 8 + 3.7 * floor };
}

/** Tuning knobs, per enemy type: share of the reference hero's HP per hit, and hits to kill it. */
export const ENEMY_TUNING: Record<EnemyType, { hitShare: number; hitsToKill: number; range: number; move: number; defShare: number }> = {
  gloop: { hitShare: 0.07, hitsToKill: 3, range: 1, move: 4, defShare: 0.2 },
  needler: { hitShare: 0.04, hitsToKill: 2, range: 4, move: 3, defShare: 0.1 },
  brute: { hitShare: 0.08, hitsToKill: 5, range: 1, move: 3, defShare: 0.5 },
  bellWarden: { hitShare: 0.09, hitsToKill: 10, range: 1, move: 3, defShare: 0.4 },
};

/** How much weaker a floor's enemies are for each level the hero is above it. */
export const BELOW_LEVEL_DAMAGE = 0.45;
export const BELOW_LEVEL_HP = 0.7;

export function enemyStats(type: EnemyType, floor: number, heroLvl = floor): { stats: Stats; hp: number; range: number; move: number } {
  const t = ENEMY_TUNING[type];
  const ref = referenceHero(floor);
  const gap = Math.max(0, heroLvl - floor);
  const def = Math.round(ref.def * t.defShare * 0.5);
  // Raw damage that lands as hitShare of the reference HP after the reference Defense.
  const dmg = Math.max(1, Math.round(t.hitShare * ref.hp * ((100 + ref.def) / 100) * Math.pow(BELOW_LEVEL_DAMAGE, gap)));
  const hp = Math.max(4, Math.round(t.hitsToKill * mitigate(ref.dmg, def) * Math.pow(BELOW_LEVEL_HP, gap)));
  const stats: Stats = { ...ZERO_STATS, hit: 0.85, crit: type === 'bellWarden' ? 0.05 : 0.03, def, dmg, dodge: (type === 'needler' ? 10 : 5) + floor };
  return { stats, hp, range: t.range, move: t.move };
}

export class Battle {
  readonly floor: number;
  readonly hero: Hero;
  readonly rng: Rng;
  walls: boolean[];
  units: Unit[];
  phase: Phase = 'player';
  turn = 1;
  heroMoved = false;
  heroActed = false;
  cooldowns: Record<string, number> = {};
  usedThisFloor: string[] = [];
  /** Tiles the boss will strike on its next turn. */
  telegraph: Point[] = [];
  chest: Chest | null = null;
  log: BattleEvent[] = [];
  bossDefeated = false;

  /** Stat bonus that lasts until you exit the tower (the Rest Bonus meal). */
  readonly bonus: Partial<Stats>;

  constructor(hero: Hero, floor: number, seed: number, opts: BattleOptions = {}) {
    this.hero = hero;
    this.floor = floor;
    this.rng = new Rng(seed);
    this.bonus = opts.bonus ?? {};
    const layout = generateLayout(floor, this.rng);
    this.walls = layout.walls;
    this.units = [this.makeHeroUnit(layout.start)];
    if (opts.carry) {
      const hu = this.units[0];
      hu.hp = Math.max(1, Math.min(hu.maxHp, Math.round(opts.carry.hp + hu.maxHp * LANDING_REST)));
      hu.mp = Math.max(0, Math.min(hu.maxMp, Math.round(opts.carry.mp + hu.maxMp * LANDING_REST)));
    }
    for (const e of layout.enemies) this.units.push(this.makeEnemy(e.type, e.x, e.y, e.id));
    const manaBonus = this.heroItemEffects().reduce((n, e) => (e.kind === 'manaOnFloorEntrance' ? n + e.amount : n), 0);
    const h = this.heroUnit();
    h.mp = Math.min(h.maxMp, h.mp + manaBonus);
    this.push({ kind: 'info', text: `You enter Floor ${floor}.` });
    this.updateAwake();
  }

  // ---------- setup ----------

  private makeHeroUnit(p: Point): Unit {
    const stats = totalStats(this.hero);
    for (const [k, v] of Object.entries(this.bonus)) stats[k as keyof Stats] += v ?? 0;
    return {
      id: 'hero', kind: 'hero', name: this.hero.name, isBoss: false, x: p.x, y: p.y,
      hp: stats.hp, maxHp: stats.hp, mp: stats.mp, maxMp: stats.mp, stats,
      range: basicAttackRange(this.hero), moveTiles: moveTiles(stats), awake: true,
      statuses: { stun: 0, slow: 0, brace: false }, bossTurns: 0,
    };
  }

  private makeEnemy(type: EnemyType, x: number, y: number, id: string): Unit {
    const e = enemyStats(type, this.floor, heroLevel(this.hero));
    return {
      id, kind: 'enemy', name: ENEMY_NAMES[type], enemyType: type, isBoss: type === 'bellWarden', x, y,
      hp: e.hp, maxHp: e.hp, mp: 0, maxMp: 0, stats: e.stats, range: e.range, moveTiles: e.move,
      awake: false, statuses: { stun: 0, slow: 0, brace: false }, bossTurns: 0,
    };
  }

  // ---------- queries ----------

  heroUnit(): Unit {
    const h = this.units.find((u) => u.kind === 'hero');
    if (!h) throw new Error('hero missing');
    return h;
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

  canLeave(): boolean {
    return this.phase === 'player' && !this.inCombat();
  }

  abilities(): AbilityDef[] {
    return CLASSES[this.hero.classId].abilities;
  }

  abilityStatus(a: AbilityDef): { usable: boolean; reason?: string } {
    const h = this.heroUnit();
    if (this.phase !== 'player') return { usable: false, reason: 'Not your turn.' };
    if (this.heroActed) return { usable: false, reason: 'You already acted this turn.' };
    if (a.oncePerFloor && this.usedThisFloor.includes(a.id)) return { usable: false, reason: 'Already used on this floor.' };
    if ((this.cooldowns[a.id] ?? 0) > 0) return { usable: false, reason: `Ready in ${this.cooldowns[a.id]} turn(s).` };
    if (h.mp < a.mana) return { usable: false, reason: 'Not enough mana.' };
    return { usable: true };
  }

  /** Tiles the hero can walk to this turn. */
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

  // ---------- player actions ----------

  heroMove(x: number, y: number): boolean {
    if (this.phase !== 'player' || this.heroMoved) return false;
    const h = this.heroUnit();
    if (h.statuses.stun > 0) return false;
    if (!this.reachable(h).has(`${x},${y}`)) return false;
    const from = { x: h.x, y: h.y };
    h.x = x;
    h.y = y;
    this.heroMoved = true;
    this.push({ kind: 'move', unitId: h.id, from, to: { x, y }, text: '' });
    this.updateAwake();
    this.tryOpenChest();
    this.autoEnd();
    return true;
  }

  heroAttack(targetId: string): boolean {
    if (this.phase !== 'player' || this.heroActed) return false;
    const h = this.heroUnit();
    const t = this.units.find((u) => u.id === targetId && u.hp > 0 && u.kind === 'enemy');
    if (!t || dist(h, t) > h.range) return false;
    this.heroActed = true;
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
      if (!enemy || enemy.kind !== 'enemy' || dist(h, enemy) > a.range) return false;
    }
    if (a.target === 'tile') {
      if (!target || dist(h, target) > a.range || this.isWall(target.x, target.y)) return false;
    }
    h.mp -= a.mana;
    if (a.cooldown > 0) this.cooldowns[a.id] = a.cooldown + 1;
    if (a.oncePerFloor) this.usedThisFloor.push(a.id);
    this.heroActed = true;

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
        this.push({ kind: 'info', unitId: h.id, text: 'You brace for impact.' });
        break;
      case 'cleave': {
        const adj = this.enemies().filter((e) => dist(h, e) === 1);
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
      case 'mend':
        this.heal(h, wd + mag, 'Mend');
        break;
      case 'flare': {
        const hits = this.enemies().filter((e) => dist(e, target!) <= 1);
        if (hits.length === 0) this.push({ kind: 'info', text: 'Flare lights up empty floor.' });
        for (const e of hits) this.strike(h, e, Math.round((wd + mag) * 1.2), { label: 'flares', sureHit: true });
        break;
      }
    }
    this.afterHeroAction();
    return true;
  }

  /** Gear can be swapped mid-climb. While enemies hunt you it takes your action; otherwise it's free. */
  equipStatus(): { usable: boolean; costsAction: boolean; reason?: string } {
    if (this.phase !== 'player') return { usable: false, costsAction: false, reason: 'Not your turn.' };
    const costsAction = this.inCombat();
    if (costsAction && this.heroActed) return { usable: false, costsAction, reason: 'You already acted this turn.' };
    return { usable: true, costsAction };
  }

  heroEquip(itemId: string): InvResult {
    const st = this.equipStatus();
    if (!st.usable) return { ok: false, reason: st.reason ?? 'Not now.' };
    const item = this.hero.inventory.find((i) => i.id === itemId);
    const res = equip(this.hero, itemId);
    if (!res.ok) return res;
    this.refreshHeroStats();
    this.push({ kind: 'info', unitId: 'hero', text: `You equip ${item?.name ?? 'an item'}.` });
    if (st.costsAction) {
      this.heroActed = true;
      this.afterHeroAction();
    }
    return res;
  }

  /** Recomputes the hero's stats after a gear change. Gaining max HP or MP adds it; losing it caps you. */
  private refreshHeroStats(): void {
    const h = this.heroUnit();
    const stats = totalStats(this.hero);
    for (const [k, v] of Object.entries(this.bonus)) stats[k as keyof Stats] += v ?? 0;
    const dHp = stats.hp - h.maxHp;
    const dMp = stats.mp - h.maxMp;
    h.stats = stats;
    h.maxHp = stats.hp;
    h.maxMp = stats.mp;
    h.hp = Math.max(1, Math.min(h.maxHp, h.hp + Math.max(0, dHp)));
    h.mp = Math.max(0, Math.min(h.maxMp, h.mp + Math.max(0, dMp)));
    h.range = basicAttackRange(this.hero);
    h.moveTiles = moveTiles(stats);
  }

  endTurn(): void {
    if (this.phase !== 'player') return;
    this.runEnemyPhase();
  }

  /** Leaving keeps your loot, but the floor isn't cleared. Not allowed mid-fight. */
  leave(): boolean {
    if (!this.canLeave()) return false;
    this.phase = 'left';
    this.push({ kind: 'info', text: this.bossDefeated ? 'You head for the exit.' : 'You leave the floor early. It will reset next time.' });
    return true;
  }

  // ---------- resolution ----------

  private heroItemEffects() {
    return SLOTS.flatMap((s) => this.hero.equipment[s]?.effects ?? []);
  }

  /** Returns true if the attack landed. */
  private strike(att: Unit, target: Unit, raw: number, opts: { label: string; sureHit?: boolean; ignoreDodge?: boolean }): boolean {
    target.awake = true;
    const dodge = opts.ignoreDodge ? 0 : target.stats.dodge;
    const hitP = hitChance(att.stats.hit * (att.statuses.slow > 0 && att.kind === 'enemy' ? 0.5 : 1), dodge);
    if (!opts.sureHit && !this.rng.chance(hitP)) {
      this.push({ kind: 'miss', unitId: att.id, targetId: target.id, text: `${att.name} ${opts.label} ${target.name} and misses.` });
      return false;
    }
    const crit = this.rng.chance(att.stats.crit);
    let amount = mitigate(raw * (crit ? 2 : 1), target.stats.def);
    if (att.kind === 'hero') {
      for (const e of this.heroItemEffects()) if (e.kind === 'elementalDamage') amount += e.amount;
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
    this.push({ kind: 'heal', unitId: u.id, amount: u.hp - before, text: `${source} restores ${u.hp - before} HP.` });
  }

  private onDeath(dead: Unit, killer: Unit): void {
    this.push({ kind: 'death', unitId: dead.id, text: `${dead.name} falls.` });
    if (dead.kind === 'hero') {
      this.phase = 'lost';
      return;
    }
    if (killer.kind === 'hero') {
      for (const e of this.heroItemEffects()) {
        if (e.kind === 'healOnKill' && this.rng.chance(e.chance)) this.heal(killer, e.amount, 'Your gear');
      }
    }
    if (dead.isBoss) {
      this.bossDefeated = true;
      this.telegraph = [];
      this.chest = { x: dead.x, y: dead.y, opened: false };
      this.push({ kind: 'info', text: `Floor ${this.floor} cleared! A Boss Chest appears.` });
      if (this.floor > this.hero.highestCleared) {
        this.hero.highestCleared = this.floor;
        this.push({ kind: 'info', text: `You reached level ${heroLevel(this.hero)}!` });
      }
      for (const e of this.enemies()) e.awake = false;
      return;
    }
    if (this.rng.chance(0.35)) this.giveLoot([generateItem(this.floor, this.rng)], 0);
    const coins = this.rng.int(0, 2 + this.floor);
    if (coins > 0) this.hero.coins += coins;
  }

  private giveLoot(items: Item[], coins: number): void {
    this.hero.coins += coins;
    for (const item of items) {
      if (addToInventory(this.hero, item)) {
        this.push({ kind: 'loot', text: `Loot: ${item.name} (Value ${item.value}).` });
      } else {
        this.push({ kind: 'loot', text: `Your bag is full. ${item.name} is left behind.` });
      }
    }
    if (coins > 0) this.push({ kind: 'loot', text: `Coins: ${coins}.` });
  }

  private tryOpenChest(): void {
    const h = this.heroUnit();
    if (!this.chest || this.chest.opened) return;
    if (dist(h, this.chest) > 1) return;
    this.chest.opened = true;
    this.push({ kind: 'info', text: `Floor ${this.floor} Rewards - Boss Chest` });
    const items = [generateItem(this.floor, this.rng), generateItem(this.floor, this.rng)];
    if (this.rng.chance(0.5)) items.push(generateItem(this.floor, this.rng, { rarity: 'rare' }));
    this.giveLoot(items, this.rng.int(5, 10) + this.floor * 3);
  }

  private afterHeroAction(): void {
    this.updateAwake();
    this.tryOpenChest();
    this.autoEnd();
  }

  private autoEnd(): void {
    if (this.phase !== 'player') return;
    if (this.heroMoved && this.heroActed) this.runEnemyPhase();
  }

  /** Enemies notice you within 4 tiles (the boss within 3), and a noticed enemy alerts others within 2 of it. */
  private updateAwake(): void {
    if (this.bossDefeated) return;
    const h = this.heroUnit();
    for (const e of this.enemies()) {
      if (!e.awake && dist(h, e) <= (e.isBoss ? 3 : 4)) {
        e.awake = true;
        this.push({ kind: 'info', unitId: e.id, text: `${e.name} notices you.` });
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

  private runEnemyPhase(): void {
    const h = this.heroUnit();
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
      if (e.isBoss) this.bossTurn(e, h);
      else this.enemyTurn(e, h);
      if (e.statuses.slow > 0) e.statuses.slow -= 1;
    }
    if (this.phase !== 'player') return;
    // start of the hero's next turn
    this.turn += 1;
    if (enemyTurn) this.push({ kind: 'phase', side: 'player', text: `Your turn (turn ${this.turn})` });
    this.heroMoved = false;
    this.heroActed = false;
    h.statuses.brace = false;
    for (const k of Object.keys(this.cooldowns)) this.cooldowns[k] = Math.max(0, this.cooldowns[k] - 1);
    h.mp = Math.min(h.maxMp, h.mp + 1 + Math.floor(h.maxMp * 0.03));
    if (h.statuses.stun > 0) {
      h.statuses.stun -= 1;
      this.heroMoved = true;
      this.heroActed = true;
      this.push({ kind: 'info', text: 'You are stunned.' });
      this.runEnemyPhase();
    }
  }

  private enemyTurn(e: Unit, h: Unit): void {
    if (dist(e, h) > e.range) this.stepToward(e, h, e.range);
    if (dist(e, h) <= e.range) this.strike(e, h, e.stats.dmg, { label: 'hits' });
  }

  /** The Bell Warden telegraphs a cross-shaped toll every third turn, then strikes it. */
  private bossTurn(e: Unit, h: Unit): void {
    e.bossTurns += 1;
    if (this.telegraph.length > 0) {
      const struck = this.telegraph.some((p) => p.x === h.x && p.y === h.y);
      this.push({ kind: 'info', unitId: e.id, text: 'The bell tolls!' });
      if (struck) this.strike(e, h, e.stats.dmg * 2, { label: 'tolls the bell on', sureHit: true });
      else this.push({ kind: 'info', text: 'You are clear of the toll.' });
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

const DIRS: Array<[number, number]> = [[1, 0], [-1, 0], [0, 1], [0, -1]];

export function dist(a: Point, b: Point): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

interface Layout {
  walls: boolean[];
  start: Point;
  enemies: Array<{ type: EnemyType; x: number; y: number; id: string }>;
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
    const pool: EnemyType[] = floor >= 3 ? ['gloop', 'needler', 'brute'] : ['gloop', 'needler'];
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
