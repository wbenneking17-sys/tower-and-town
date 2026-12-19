import Phaser from 'phaser';
import type { Battle } from '../core/battle';
import { HEIGHT, WIDTH, dist } from '../core/battle';

export const TILE = 56;
export const VIEW_W = WIDTH * TILE;
export const VIEW_H = HEIGHT * TILE;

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
};

/** Draws the current floor from game state. All rules live in core; this only renders and forwards clicks. */
export class BattleScene extends Phaser.Scene {
  private hooks!: SceneHooks;
  private gfx!: Phaser.GameObjects.Graphics;
  private labels: Phaser.GameObjects.Text[] = [];
  private hover: { x: number; y: number } | null = null;
  private seenLog = 0;
  private lastBattle: Battle | null = null;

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
      this.seenLog = 0;
    }

    const hero = b.heroUnit();
    const sel = this.hooks.getSelectedAbility();
    const reach = b.phase === 'player' && !b.heroMoved && !sel ? b.reachable() : new Map<string, number>();
    const telegraph = new Set(b.telegraph.map((p) => `${p.x},${p.y}`));

    // tiles
    for (let y = 0; y < HEIGHT; y++) {
      for (let x = 0; x < WIDTH; x++) {
        const px = x * TILE;
        const py = y * TILE;
        if (b.isWall(x, y)) {
          g.fillStyle(0x2c2f38, 1).fillRect(px, py, TILE, TILE);
          g.fillStyle(0x3a3e4a, 1).fillRect(px + 4, py + 4, TILE - 8, TILE - 14);
          continue;
        }
        g.fillStyle((x + y) % 2 === 0 ? 0x1f232b : 0x22262f, 1).fillRect(px, py, TILE, TILE);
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
    // exit marker at the start column
    g.lineStyle(2, 0x6fbf73, 0.5).strokeRect(2, Math.floor(HEIGHT / 2) * TILE + 2, TILE - 4, TILE - 4);

    // chest
    if (b.chest) {
      const cx = b.chest.x * TILE;
      const cy = b.chest.y * TILE;
      g.fillStyle(b.chest.opened ? 0x6b5a36 : 0xe2b45a, 1).fillRect(cx + 12, cy + 18, TILE - 24, TILE - 30);
      g.lineStyle(2, 0x3b3320, 1).strokeRect(cx + 12, cy + 18, TILE - 24, TILE - 30);
    }

    // units
    for (const u of b.units) {
      if (u.hp <= 0) continue;
      const cx = u.x * TILE + TILE / 2;
      const cy = u.y * TILE + TILE / 2;
      if (u.kind === 'hero') {
        g.fillStyle(0xe2b45a, 1).fillCircle(cx, cy, 18);
        g.lineStyle(3, 0xfff3d0, 1).strokeCircle(cx, cy, 18);
        if (u.statuses.brace) g.lineStyle(3, 0x4f86d0, 1).strokeCircle(cx, cy, 23);
        this.label(cx, cy, b.hero.classId === 'bulwark' ? '⛨' : '✦', '#2a2210', 20);
      } else {
        const st = ENEMY_STYLE[u.enemyType ?? 'gloop'];
        const r = u.isBoss ? 23 : 16;
        g.fillStyle(st.color, u.awake ? 1 : 0.55).fillCircle(cx, cy, r);
        if (u.statuses.stun > 0) g.lineStyle(3, 0xffffff, 1).strokeCircle(cx, cy, r + 4);
        if (u.statuses.slow > 0) g.lineStyle(3, 0x9fd3ff, 1).strokeCircle(cx, cy, r + 4);
        this.label(cx, cy, st.letter, '#111', u.isBoss ? 22 : 16);
        if (!u.awake) this.label(cx + 16, cy - 20, 'z', '#9a9da8', 12);
      }
      // hp bar
      const w = TILE - 12;
      g.fillStyle(0x0e0f12, 1).fillRect(u.x * TILE + 6, u.y * TILE + 4, w, 5);
      g.fillStyle(u.kind === 'hero' ? 0x6fbf73 : 0xd0574f, 1).fillRect(u.x * TILE + 6, u.y * TILE + 4, w * (u.hp / u.maxHp), 5);
    }

    // hover
    if (this.hover) {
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
