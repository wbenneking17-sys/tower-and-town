import Phaser from 'phaser';
import type { Battle, BattleEvent } from '../core/battle';
import { HEIGHT, WIDTH, bandOf, dist } from '../core/battle';
import { fightSound } from '../audio';

export const TILE = 56;
export const VIEW_W = WIDTH * TILE;
export const VIEW_H = HEIGHT * TILE;

export interface UnitSnap {
  x: number;
  y: number;
  hp: number;
}

export type Snapshot = Map<string, UnitSnap>;

export function snapshot(b: Battle): Snapshot {
  return new Map(b.units.map((u) => [u.id, { x: u.x, y: u.y, hp: u.hp }]));
}

export interface SceneHooks {
  getBattle(): Battle | null;
  getSelectedAbility(): { range: number; target: 'self' | 'enemy' | 'tile' } | null;
  onTile(x: number, y: number): void;
}

const ENEMY_STYLE: Record<string, { color: number; letter: string }> = {
  gloop: { color: 0x6fbf73, letter: 'G' },
  needler: { color: 0xd8c35a, letter: 'N' },
  brute: { color: 0xb07a52, letter: 'B' },
  bellWarden: { color: 0xc35a5a, letter: 'W' },
  shardling: { color: 0x9fd3e8, letter: 'S' },
  shard: { color: 0xc8ecf8, letter: 's' },
  lanternmoth: { color: 0xf0d878, letter: 'L' },
  burrower: { color: 0x8a6a48, letter: 'U' },
  tusker: { color: 0x7a5a3a, letter: 'T' },
  broodmother: { color: 0x8fae5a, letter: 'M' },
  grub: { color: 0xc8d890, letter: 'g' },
  ramhorn: { color: 0x7aa0d8, letter: 'R' },
  mason: { color: 0xc8784a, letter: 'K' },
  thornback: { color: 0x5a8a4a, letter: 'H' },
  sporecap: { color: 0xc89ad8, letter: 'P' },
  glasswing: { color: 0xa8e0f0, letter: 'V' },
  prismeye: { color: 0xe8f0ff, letter: 'E' },
  cinderhound: { color: 0xe0703a, letter: 'C' },
  ashwraith: { color: 0x8a8a96, letter: 'A' },
  husk: { color: 0x7a4a8a, letter: 'h' },
  skulker: { color: 0x5a3a6a, letter: 'k' },
  behemoth: { color: 0x9a3a6a, letter: 'B' },
  heart: { color: 0xb02a6a, letter: '♥' },
};

/** Draws the current floor from game state. All rules live in core; this only renders and forwards clicks. */
export class BattleScene extends Phaser.Scene {
  private hooks!: SceneHooks;
  private gfx!: Phaser.GameObjects.Graphics;
  private labels: Phaser.GameObjects.Text[] = [];
  private hover: { x: number; y: number } | null = null;
  private seenLog = 0;
  private lastBattle: Battle | null = null;
  /** While replaying a turn: where each unit is drawn, and the current step's highlights. */
  private display: Snapshot | null = null;
  private actorId: string | null = null;
  private strikeLine: { from: string; to: string; color: number } | null = null;
  private moveTrail: { from: { x: number; y: number }; to: { x: number; y: number } } | null = null;
  private banner: { text: string; color: string } | null = null;
  private queue: BattleEvent[] = [];
  private onPlayed: (() => void) | null = null;

  isPlaying(): boolean {
    return this.display !== null;
  }

  /** Replays new log events one at a time, starting from a snapshot taken before the action. */
  play(events: BattleEvent[], before: Snapshot, done: () => void): void {
    const b = this.hooks.getBattle();
    if (!b || !events.some((e) => e.kind !== 'info' && e.kind !== 'loot')) {
      // Nothing to animate, but picking things up and stepping on traps still make a sound.
      for (const e of events) if (fightSound(e)) break;
      this.seenLog = b?.log.length ?? 0;
      done();
      return;
    }
    this.display = before;
    this.queue = [...events];
    this.onPlayed = done;
    this.seenLog = b.log.length; // numbers are shown step by step instead
    this.step();
  }

  private step(): void {
    const b = this.hooks.getBattle();
    const e = this.queue.shift();
    this.actorId = null;
    this.strikeLine = null;
    this.moveTrail = null;
    if (!e || !b || !this.display) {
      this.display = null;
      this.banner = null;
      this.refresh();
      const cb = this.onPlayed;
      this.onPlayed = null;
      cb?.();
      return;
    }
    const isHero = !!e.unitId?.startsWith('hero');
    const where = this.display.get(e.targetId ?? e.unitId ?? '');
    fightSound(e, where ? (where.x / Math.max(1, WIDTH - 1)) * 2 - 1 : 0);
    let wait = 0;
    switch (e.kind) {
      case 'phase':
        this.banner = e.side === 'enemy' ? { text: 'Enemy turn', color: '#ff8a80' } : { text: 'Your turn', color: '#e2b45a' };
        wait = 650;
        break;
      case 'move': {
        const snap = e.unitId ? this.display.get(e.unitId) : undefined;
        if (snap && e.to) {
          this.moveTrail = { from: { x: snap.x, y: snap.y }, to: e.to };
          snap.x = e.to.x;
          snap.y = e.to.y;
        }
        this.actorId = e.unitId ?? null;
        wait = isHero ? 120 : 380;
        break;
      }
      case 'attack':
      case 'miss': {
        this.actorId = e.unitId ?? null;
        if (e.unitId && e.targetId) {
          this.strikeLine = { from: e.unitId, to: e.targetId, color: e.kind === 'miss' ? 0x9a9da8 : isHero ? 0xffffff : 0xff5a3c };
        }
        const t = e.targetId ? this.display.get(e.targetId) : undefined;
        if (t && e.kind === 'attack') t.hp = Math.max(0, t.hp - (e.amount ?? 0));
        if (t) this.floatAt(t.x, t.y, e.kind === 'miss' ? 'miss' : `-${e.amount}`, e.kind === 'miss' ? '#9a9da8' : e.targetId?.startsWith('hero') ? '#ff8a80' : '#ffffff');
        wait = isHero ? 320 : 520;
        break;
      }
      case 'heal': {
        const u = e.unitId ? this.display.get(e.unitId) : undefined;
        if (u) {
          const unit = b.units.find((x) => x.id === e.unitId);
          u.hp = Math.min(unit?.maxHp ?? u.hp + (e.amount ?? 0), u.hp + (e.amount ?? 0));
          this.floatAt(u.x, u.y, `+${e.amount}`, '#8be28f');
        }
        wait = 300;
        break;
      }
      case 'death': {
        const u = e.unitId ? this.display.get(e.unitId) : undefined;
        if (u) u.hp = 0;
        wait = 300;
        break;
      }
      case 'telegraph':
        this.actorId = e.unitId ?? null;
        this.banner = { text: 'The bell is raised!', color: '#ff7b5c' };
        wait = 700;
        break;
      default:
        wait = 0;
    }
    this.refresh();
    this.time.delayedCall(wait, () => this.step());
  }

  private floatAt(x: number, y: number, text: string, color: string): void {
    const t = this.add.text(x * TILE + TILE / 2, y * TILE + 10, text, {
      fontFamily: 'system-ui, sans-serif', fontSize: '17px', color, fontStyle: 'bold', stroke: '#000', strokeThickness: 3,
    }).setOrigin(0.5, 1).setDepth(10);
    this.tweens.add({ targets: t, y: t.y - 28, alpha: 0, duration: 900, delay: 250, onComplete: () => t.destroy() });
  }

  constructor() {
    super('battle');
  }

  init(data: { hooks: SceneHooks }): void {
    this.hooks = data.hooks;
  }

  create(): void {
    this.gfx = this.add.graphics();
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      const t = this.toTile(p);
      if (t?.x !== this.hover?.x || t?.y !== this.hover?.y) {
        this.hover = t;
        this.refresh();
      }
    });
    this.input.on('pointerout', () => {
      this.hover = null;
      this.refresh();
    });
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      const t = this.toTile(p);
      if (t) this.hooks.onTile(t.x, t.y);
    });
    this.refresh();
  }

  private toTile(p: Phaser.Input.Pointer): { x: number; y: number } | null {
    const x = Math.floor(p.x / TILE);
    const y = Math.floor(p.y / TILE);
    if (x < 0 || y < 0 || x >= WIDTH || y >= HEIGHT) return null;
    return { x, y };
  }

  refresh(): void {
    if (!this.gfx) return;
    const b = this.hooks.getBattle();
    const g = this.gfx;
    g.clear();
    for (const l of this.labels) l.destroy();
    this.labels = [];
    if (!b) return;
    if (b !== this.lastBattle) {
      this.lastBattle = b;
      // A new floor's log holds only info lines; a fight picked up from a save has already been shown.
      this.seenLog = b.log.length;
    }

    const hero = b.heroUnit();
    const sel = this.hooks.getSelectedAbility();
    const reach = b.phase === 'player' && !b.heroMoved && !sel && !this.display ? b.reachable() : new Map<string, number>();
    const telegraph = new Set((this.display && !this.banner?.text.startsWith('The bell') ? [] : b.telegraph).map((p) => `${p.x},${p.y}`));

    // tiles, in the colors of the tower's band
    const band = bandOf(b.guard ? 1 : b.floor);
    for (let y = 0; y < HEIGHT; y++) {
      for (let x = 0; x < WIDTH; x++) {
        const px = x * TILE;
        const py = y * TILE;
        if (b.ground) {
          drawGround(g, b.ground.kinds[y * WIDTH + x], px, py, x, y, b.ground.slime?.[y * WIDTH + x] ?? 0, !b.isWall(x, y));
          if (b.isWall(x, y)) continue;
        } else if (b.isWall(x, y)) {
          const raised = b.tempWalls.has(`${x},${y}`);
          g.fillStyle(raised ? 0x5a4a3a : band.wall[0], 1).fillRect(px, py, TILE, TILE);
          g.fillStyle(raised ? 0x7a6650 : band.wall[1], 1).fillRect(px + 4, py + 4, TILE - 8, TILE - 14);
          continue;
        }
        if (!b.ground) g.fillStyle(band.tile[(x + y) % 2], 1).fillRect(px, py, TILE, TILE);
        if (reach.has(`${x},${y}`)) g.fillStyle(0x4f86d0, 0.22).fillRect(px + 1, py + 1, TILE - 2, TILE - 2);
        if (sel && sel.target !== 'self' && dist(hero, { x, y }) <= sel.range) {
          g.fillStyle(0xe2b45a, 0.13).fillRect(px + 1, py + 1, TILE - 2, TILE - 2);
        }
        if (telegraph.has(`${x},${y}`)) {
          g.fillStyle(0xff5a3c, 0.35).fillRect(px + 1, py + 1, TILE - 2, TILE - 2);
          g.lineStyle(2, 0xff7b5c, 0.9).strokeRect(px + 3, py + 3, TILE - 6, TILE - 6);
        }
      }
    }
    // traps: faint to everyone, clear once a lumen has been near
    for (const t of b.traps) {
      if (!b.canSee(t)) continue;
      const cx = t.x * TILE + TILE / 2, cy = t.y * TILE + TILE / 2;
      const col = t.kind === 'spike' ? 0xd0574f : t.kind === 'snare' ? 0xc8a050 : 0x8a6ad8;
      g.lineStyle(2, col, t.revealed ? 0.9 : 0.22).strokeRect(cx - 12, cy - 12, 24, 24);
      if (t.revealed) this.label(cx, cy, t.kind === 'spike' ? '^' : t.kind === 'snare' ? '@' : '*', '#e8e2d0', 14);
    }
    if (b.shrine) {
      const cx = b.shrine.x * TILE + TILE / 2, cy = b.shrine.y * TILE + TILE / 2;
      g.fillStyle(b.shrine.used ? 0x4a4a5a : 0xb08ae8, b.shrine.used ? 0.5 : 0.9).fillTriangle(cx, cy - 18, cx - 14, cy + 12, cx + 14, cy + 12);
      this.label(cx, cy + 22, 'shrine', '#cfc0f0', 10);
    }
    if (b.vault) {
      const vx = b.vault.x * TILE, vy = b.vault.y * TILE;
      g.fillStyle(b.vault.opened ? 0x4a4a52 : 0x9aa8c8, 1).fillRect(vx + 10, vy + 16, TILE - 20, TILE - 26);
      g.lineStyle(2, 0x2a3040, 1).strokeRect(vx + 10, vy + 16, TILE - 20, TILE - 26);
      this.label(vx + TILE / 2, vy + TILE - 6, 'vault', '#cfd6e4', 10);
    }
    // puzzle pieces and the reward case (hidden in the dark like everything else)
    if (b.puzzle) {
      const pz = b.puzzle;
      for (const q of pz.pieces) {
        if (!b.canSee(q) || (pz.kind === 'masks' && q.done)) continue;
        const cx = q.x * TILE + TILE / 2, cy = q.y * TILE + TILE / 2;
        if (pz.kind === 'braziers') {
          g.fillStyle(0x5a4a3a, 1).fillRect(cx - 10, cy + 2, 20, 10);
          if (q.done) g.fillStyle(0xffa040, 0.95).fillTriangle(cx, cy - 16, cx - 8, cy + 2, cx + 8, cy + 2);
          this.label(cx, cy + 20, q.label, q.done ? '#ffcf7a' : '#b8a890', 10);
        } else if (pz.kind === 'gongs') {
          const r = [15, 12, 9, 6][pz.pieces.indexOf(q)] ?? 9;
          g.fillStyle(q.done ? 0xe8c060 : 0xa88a40, 1).fillCircle(cx, cy - 2, r);
          g.lineStyle(2, 0x3a2e18, 1).strokeCircle(cx, cy - 2, r);
          this.label(cx, cy + 20, q.label, '#e0d0a0', 10);
        } else if (pz.kind === 'plates') {
          const down = (q.pressed ?? 0) > 0;
          g.fillStyle(down ? 0x6a8a6a : 0x7a7a86, 1).fillRect(cx - 16, cy - 16, 32, 32);
          g.lineStyle(2, down ? 0x9ae09a : 0x3a3a44, 1).strokeRect(cx - 16, cy - 16, 32, 32);
          this.label(cx, cy + 22, down ? `down ${q.pressed}` : 'plate', '#d0d4dc', 10);
        } else {
          g.fillStyle(0xe8e0c8, 0.95).fillEllipse(cx, cy, 18, 22);
          this.label(cx, cy + 20, q.label, '#e8e0c8', 10);
        }
      }
      if (b.canSee(pz.case)) {
        const kx = pz.case.x * TILE, ky = pz.case.y * TILE;
        g.fillStyle(pz.solved ? 0x2e4a46 : 0x2a8a7c, 1).fillRect(kx + 12, ky + 12, TILE - 24, TILE - 22);
        g.lineStyle(2, 0x4fe0c8, pz.solved ? 0.4 : 1).strokeRect(kx + 12, ky + 12, TILE - 24, TILE - 22);
        this.label(kx + TILE / 2, ky + TILE - 6, pz.solved ? 'open' : 'case', '#a8f0e4', 10);
      }
    }
    // start orb (leave early, losing today's finds) and boss orb (clears the floor)
    const orb = (p: { x: number; y: number }, color: number, text: string) => {
      const ox = p.x * TILE + TILE / 2;
      const oy = p.y * TILE + TILE / 2;
      g.fillStyle(color, 0.18).fillCircle(ox, oy, 24);
      g.lineStyle(2, color, 0.9).strokeCircle(ox, oy, 20);
      g.fillStyle(color, 0.7).fillCircle(ox, oy, 7);
      this.label(ox, oy + 22, text, '#cfd6e4', 10);
    };
    orb(b.startOrb, 0x6fa8dc, 'start orb');
    if (b.bossOrb) orb(b.bossOrb, 0xffd36b, 'boss orb');
    for (const pile of b.piles) {
      g.fillStyle(0x9a7b4f, 1).fillRect(pile.x * TILE + 18, pile.y * TILE + 30, 20, 14);
      this.label(pile.x * TILE + TILE / 2, pile.y * TILE + 22, 'gear', '#e2b45a', 10);
    }

    // chest
    if (b.chest) {
      const cx = b.chest.x * TILE;
      const cy = b.chest.y * TILE;
      g.fillStyle(b.chest.opened ? 0x6b5a36 : 0xe2b45a, 1).fillRect(cx + 12, cy + 18, TILE - 24, TILE - 30);
      g.lineStyle(2, 0x3b3320, 1).strokeRect(cx + 12, cy + 18, TILE - 24, TILE - 30);
    }

    // units
    const pos = (id: string) => {
      const u = b.units.find((x) => x.id === id)!;
      const d = this.display?.get(id);
      return d ? { x: d.x, y: d.y, hp: d.hp } : { x: u.x, y: u.y, hp: u.hp };
    };
    if (this.moveTrail) {
      const { from, to } = this.moveTrail;
      g.lineStyle(3, 0xffffff, 0.35).lineBetween(from.x * TILE + TILE / 2, from.y * TILE + TILE / 2, to.x * TILE + TILE / 2, to.y * TILE + TILE / 2);
    }
    for (const unit of b.units) {
      const p = pos(unit.id);
      if (p.hp <= 0) continue;
      const u = { ...unit, x: p.x, y: p.y, hp: p.hp };
      const cx = u.x * TILE + TILE / 2;
      const cy = u.y * TILE + TILE / 2;
      if (this.actorId === u.id) {
        g.fillStyle(0xffffff, 0.12).fillRect(u.x * TILE, u.y * TILE, TILE, TILE);
        g.lineStyle(3, 0xffe08a, 1).strokeRect(u.x * TILE + 2, u.y * TILE + 2, TILE - 4, TILE - 4);
      }
      if (u.kind === 'hero') {
        const isActive = u.heroIdx === b.active && b.phase === 'player';
        const done = unit.moved && unit.acted;
        g.fillStyle(isActive ? 0xe2b45a : done ? 0x6a6458 : 0xb8a070, done && !isActive ? 0.5 : 1).fillCircle(cx, cy, 18);
        g.lineStyle(3, isActive ? 0xfff3d0 : 0x6b5a36, 1).strokeCircle(cx, cy, 18);
        if (isActive && b.party.length > 1) g.lineStyle(2, 0xfff3d0, 0.8).strokeCircle(cx, cy, 25);
        if (u.statuses.brace) g.lineStyle(3, 0x4f86d0, 1).strokeCircle(cx, cy, 23);
        const ho = b.heroOf(unit);
        this.label(cx, cy, ho.classId === 'bulwark' ? '⛨' : '✦', '#2a2210', 20);
        if (b.party.length > 1) this.label(cx, cy + 25, ho.name.split(' ')[0], '#e8e2d0', 10);
        // Move and Action markers: lit while unused, dark once spent.
        if (b.phase === 'player') {
          const pip = (px: number, on: boolean, color: number) => {
            g.fillStyle(on ? color : 0x2a2c33, 1).fillCircle(px, cy - 16, 5);
            g.lineStyle(1, 0x000000, 0.8).strokeCircle(px, cy - 16, 5);
          };
          pip(cx - 21, !unit.moved, 0x6fa8dc);
          pip(cx + 21, !unit.acted, 0xff9b5a);
        }
      } else {
        if (!b.canSee(u)) continue;
        const st = ENEMY_STYLE[u.enemyType ?? 'gloop'];
        if (unit.burrowed) {
          // Just a mound of broken floor until it surfaces.
          g.fillStyle(0x4a3a2a, unit.awake ? 0.9 : 0.6).fillEllipse(cx, cy + 6, 34, 16);
          this.label(cx, cy + 4, '~', '#c8b090', 16);
          continue;
        }
        const r = u.isBoss || u.enemyType === 'heart' || u.enemyType === 'behemoth' ? 23 : u.enemyType === 'shard' ? 11 : 16;
        g.fillStyle(st.color, u.awake ? 1 : 0.55).fillCircle(cx, cy, r);
        if (u.statuses.stun > 0) g.lineStyle(3, 0xffffff, 1).strokeCircle(cx, cy, r + 4);
        if (u.statuses.slow > 0) g.lineStyle(3, 0x9fd3ff, 1).strokeCircle(cx, cy, r + 4);
        if (unit.elite) {
          const ec = { armored: 0xc0c8d8, swift: 0x7ae0a0, vampiric: 0xd04a6a, volatile: 0xffa040 }[unit.elite];
          g.lineStyle(3, ec, 1).strokeCircle(cx, cy, r + 2);
          this.label(cx, cy + r + 8, unit.elite, '#f0e0c0', 9);
        }
        this.label(cx, cy, st.letter, '#111', u.isBoss ? 22 : 16);
        if (!u.awake) this.label(cx + 16, cy - 20, 'z', '#9a9da8', 12);
      }
      // hp bar
      const w = TILE - 12;
      g.fillStyle(0x0e0f12, 1).fillRect(u.x * TILE + 6, u.y * TILE + 4, w, 5);
      g.fillStyle(u.kind === 'hero' ? 0x6fbf73 : 0xd0574f, 1).fillRect(u.x * TILE + 6, u.y * TILE + 4, w * (u.hp / u.maxHp), 5);
    }

    // A dark floor: only tiles near your heroes can be seen.
    if (b.event === 'dark') {
      for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) if (!b.canSee({ x, y })) g.fillStyle(0x05060a, 0.82).fillRect(x * TILE, y * TILE, TILE, TILE);
    }

    if (this.strikeLine) {
      const a = pos(this.strikeLine.from);
      const t = pos(this.strikeLine.to);
      const ax = a.x * TILE + TILE / 2, ay = a.y * TILE + TILE / 2, tx = t.x * TILE + TILE / 2, ty = t.y * TILE + TILE / 2;
      g.lineStyle(4, this.strikeLine.color, 0.9).lineBetween(ax, ay, tx, ty);
      g.fillStyle(this.strikeLine.color, 0.9).fillCircle(tx, ty, 6);
    }

    if (this.banner) {
      g.fillStyle(0x000000, 0.7).fillRect(0, 0, VIEW_W, 34);
      const t = this.add.text(VIEW_W / 2, 17, this.banner.text, { fontFamily: 'system-ui, sans-serif', fontSize: '20px', color: this.banner.color, fontStyle: 'bold' });
      t.setOrigin(0.5, 0.5);
      this.labels.push(t);
    }

    // hover
    if (this.hover && !this.display) {
      const hx = this.hover.x * TILE;
      const hy = this.hover.y * TILE;
      g.lineStyle(2, 0xffffff, 0.6).strokeRect(hx + 1, hy + 1, TILE - 2, TILE - 2);
      if (sel?.target === 'tile') {
        for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
          g.fillStyle(0xe2b45a, 0.25).fillRect((this.hover.x + dx) * TILE, (this.hover.y + dy) * TILE, TILE, TILE);
        }
      }
    }

    this.floatNumbers(b);
  }

  private label(x: number, y: number, text: string, color: string, size: number): void {
    const t = this.add.text(x, y, text, { fontFamily: 'system-ui, sans-serif', fontSize: `${size}px`, color, fontStyle: 'bold' });
    t.setOrigin(0.5, 0.5);
    this.labels.push(t);
  }

  private floatNumbers(b: Battle): void {
    const fresh = b.log.slice(this.seenLog);
    this.seenLog = b.log.length;
    let delay = 0;
    for (const e of fresh) {
      const target = b.units.find((u) => u.id === (e.kind === 'heal' ? e.unitId : e.targetId));
      if (!target) continue;
      let text = '';
      let color = '#ffffff';
      if (e.kind === 'attack') { text = `-${e.amount}`; color = target.kind === 'hero' ? '#ff8a80' : '#ffffff'; }
      else if (e.kind === 'heal') { text = `+${e.amount}`; color = '#8be28f'; }
      else if (e.kind === 'miss') { text = 'miss'; color = '#9a9da8'; }
      else continue;
      const t = this.add.text(target.x * TILE + TILE / 2, target.y * TILE + 10, text, {
        fontFamily: 'system-ui, sans-serif', fontSize: '16px', color, fontStyle: 'bold', stroke: '#000', strokeThickness: 3,
      }).setOrigin(0.5, 1).setAlpha(0);
      this.tweens.add({ targets: t, alpha: 1, duration: 80, delay });
      this.tweens.add({ targets: t, y: t.y - 26, alpha: 0, duration: 900, delay: delay + 250, onComplete: () => t.destroy() });
      delay += 140;
    }
  }
}

/** One tile of real ground at the east gate: the town's edge, its wall and gate, and the road out toward the Spire. */
function drawGround(g: Phaser.GameObjects.Graphics, kind: string, px: number, py: number, x: number, y: number, slime: number, open: boolean): void {
  const T = TILE;
  const town = kind === 'yard' || kind === 'building' || kind === 'home' || kind === 'plaza';
  g.fillStyle(town ? 0x2a3826 : (x + y) % 2 ? 0x1f2e22 : 0x223224, 1).fillRect(px, py, T, T);
  if (kind === 'road' || kind === 'gate' || kind === 'gap') g.fillStyle(0x4a4a3c, 1).fillRect(px, py + (kind === 'road' ? 8 : 0), T, kind === 'road' ? T - 16 : T);
  if (kind === 'yard') g.fillStyle(0x3a3a2c, 0.6).fillRect(px, py, T, T);
  if (kind === 'river') g.fillStyle(0x1c3448, 1).fillRect(px, py, T, T);
  if (kind === 'wall') {
    for (let i = 0; i < 3; i++) {
      g.fillStyle(0x6b5236, 1).fillRect(px + (i * T) / 3 + 2, py + 8, T / 3 - 4, T - 12);
      g.fillStyle(0x8a6a46, 1).fillTriangle(px + (i * T) / 3 + 2, py + 8, px + (i * T) / 3 + T / 6, py + 1, px + ((i + 1) * T) / 3 - 2, py + 8);
    }
  }
  if (kind === 'stone') {
    g.fillStyle(0x8a8a8a, 1).fillRect(px, py + 4, T, T - 8);
    g.lineStyle(1, 0x5a5a5a, 0.8).strokeRect(px + 1, py + 4, T / 2 - 1, (T - 8) / 2).strokeRect(px + T / 2, py + T / 2, T / 2 - 1, (T - 8) / 2);
  }
  if (kind === 'gate') g.fillStyle(0x3a2c1c, 1).fillRect(px, py, 8, T).fillRect(px + T - 8, py, 8, T);
  if (kind === 'gap') g.fillStyle(0x6b5236, 0.7).fillRect(px + 6, py + T - 16, 14, 10).fillRect(px + T - 22, py + T - 14, 16, 8);
  if (kind === 'tree') {
    g.fillStyle(0x000000, 0.3).fillCircle(px + T / 2 + 3, py + T / 2 + 4, 22);
    g.fillStyle(0x1e3a24, 1).fillCircle(px + T / 2, py + T / 2, 22);
    g.fillStyle(0x2c5232, 1).fillCircle(px + T / 2 - 6, py + T / 2 - 6, 12);
  }
  if (kind === 'building' || kind === 'home') {
    g.fillStyle(0x6a5a48, 1).fillRect(px + 3, py + T * 0.4, T - 6, T * 0.6 - 3);
    g.fillStyle(0x5a3a2a, 1).fillRect(px + 1, py + 3, T - 2, T * 0.45);
    g.fillStyle(0xe2b45a, 0.7).fillRect(px + T / 2 - 3, py + T * 0.62, 6, 6);
  }
  if (kind === 'tower' || kind === 'fountain') g.fillStyle(0x2a2633, 1).fillRect(px + 2, py + 2, T - 4, T - 4);
  if (slime > 0 && open) {
    g.fillStyle(0x8a3fb5, slime).fillCircle(px + T / 2 + ((x * 7 + y * 3) % 9) - 4, py + T / 2 + ((x * 5 + y * 11) % 9) - 4, T * 0.48);
  }
}
