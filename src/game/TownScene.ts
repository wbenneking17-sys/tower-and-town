import Phaser from 'phaser';
import { buildingDef, fanciness } from '../world/buildings';
import type { Person } from '../world/people';
import { slimeCover } from '../world/townmap';
import type { Ground, Rect, TownMap } from '../world/townmap';
import type { World } from '../world/world';
import { DINNER } from '../world/world';
import { VIEW_H, VIEW_W } from './BattleScene';

export interface TownHooks {
  getWorld(): World | null;
  onPerson(id: string): void;
  onBuilding(defId: string): void;
  selected(): { kind: 'person' | 'building'; id: string } | null;
}

/** Roof and wall colours by building. */
const COLORS: Record<string, number> = {
  inn: 0x9c6b3c, eelWeirs: 0x4a7a6a, flaxField: 0x5b7fc0, palisade: 0x6b5236, houses: 0x7a6a58, townHall: 0x8a7a9a,
  well: 0x5a8aa0, market: 0xa08a4a, watermill: 0x7a8a6a, greatWatermill: 0x6a8a7a, eelSmokehouse: 0x6a5a4a, blacksmith: 0x5a5560,
  library: 0x6a5a8a, bathhouse: 0x5a8a9a, stables: 0x8a6a3a, armory: 0x6a6a70, alchemist: 0x6a8a5a, arcaneStudy: 0x5a4a8a,
};
/** Tiles of open land shown around the walls. */
const MARGIN = 3;

/** Where a person is at this hour: at work, at the inn for supper, at home, or in the tower. */
export function whereIs(p: Person, w: World, here?: string[]): string | null {
  const has = (id: string) => (here ? here.includes(id) : w.hasBuilding(id));
  const t = w.time;
  if (p.role === 'hero' && w.climbedToday && t < DINNER && (w.party.includes(p.id) || p.assignment === 'climb')) return null;
  if (p.role === 'hero' && p.assignment === 'climb' && !w.npcClimbsDone && t >= 9 * 60 && t < DINNER && !p.isPlayer) return null;
  if (t >= DINNER && t < 21 * 60 && has('inn')) return 'inn';
  if (t >= 7 * 60 && t < 17 * 60 && p.workplace && has(p.workplace)) return p.workplace;
  if (p.role === 'hero' || p.role === 'bygone') return t < DINNER ? 'fountain' : 'houses';
  if (!p.job) return 'fountain';
  return 'houses';
}

/** A small fixed jitter per tile, so the land doesn't look stamped. */
function jit(x: number, y: number, k = 0): number {
  return ((Math.imul(x * 92837111 ^ y * 689287499 ^ k * 283923481, 0x45d9f3b) >>> 0) % 1000) / 1000;
}

/**
 * The town map: the land, the river, the walls (which push out as the town needs room), every building inside them,
 * the tower and fountain in the middle, and people going about their day. Click anyone to talk to them.
 */
export class TownScene extends Phaser.Scene {
  private hooks!: TownHooks;
  private gfx!: Phaser.GameObjects.Graphics;
  private labels: Phaser.GameObjects.Text[] = [];
  private hits: Array<{ r: { x: number; y: number; w: number; h: number }; kind: 'person' | 'building'; id: string; label: string }> = [];
  private hover: { x: number; y: number } | null = null;
  /** Tile size and offset of the current view, in pixels. */
  private ts = 40;
  private ox = 0;
  private oy = 0;

  constructor() {
    super('town');
  }

  init(data: { hooks: TownHooks }): void {
    this.hooks = data.hooks;
  }

  create(): void {
    this.gfx = this.add.graphics();
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => { this.hover = { x: p.x, y: p.y }; this.refresh(); });
    this.input.on('pointerout', () => { this.hover = null; this.refresh(); });
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      const hit = this.hitAt(p.x, p.y);
      if (!hit) return;
      if (hit.kind === 'person') this.hooks.onPerson(hit.id);
      else this.hooks.onBuilding(hit.id);
    });
    this.refresh();
  }

  private hitAt(x: number, y: number) {
    // People are drawn on top, so check them first.
    const ordered = [...this.hits].sort((a, b) => (a.kind === 'person' ? -1 : 1) - (b.kind === 'person' ? -1 : 1));
    return ordered.find((h) => x >= h.r.x && x <= h.r.x + h.r.w && y >= h.r.y && y <= h.r.y + h.r.h);
  }

  private px(x: number): number { return this.ox + x * this.ts; }
  private py(y: number): number { return this.oy + y * this.ts; }

  /** Fits the walls and a few tiles of land around them into the view. */
  private frame(m: TownMap): void {
    const r = m.ring;
    const cols = r.x1 - r.x0 + 1 + MARGIN * 2, rows = r.y1 - r.y0 + 1 + MARGIN * 2;
    this.ts = Math.min(VIEW_W / cols, VIEW_H / rows);
    const cx = (r.x0 + r.x1 + 1) / 2, cy = (r.y0 + r.y1 + 1) / 2;
    this.ox = VIEW_W / 2 - cx * this.ts;
    this.oy = VIEW_H / 2 - cy * this.ts;
  }

  refresh(): void {
    if (!this.gfx) return;
    const g = this.gfx;
    g.clear();
    for (const l of this.labels) l.destroy();
    this.labels = [];
    this.hits = [];
    const w = this.hooks.getWorld();
    if (!w) return;
    const night = w.time >= 20 * 60 || w.time < 6 * 60;
    const v = w.view();
    const m = v.map;
    this.frame(m);
    const ts = this.ts;
    const level = v.level;

    // the land: river meadows at home, dry golden hill country at the new town
    g.fillStyle(night ? (v.hill ? 0x26281c : 0x1b2a22) : (v.hill ? 0x55603a : 0x2f4a36), 1).fillRect(0, 0, VIEW_W, VIEW_H);
    const x0 = Math.floor(-this.ox / ts) - 1, x1 = Math.ceil((VIEW_W - this.ox) / ts) + 1;
    const y0 = Math.floor(-this.oy / ts) - 1, y1 = Math.ceil((VIEW_H - this.oy) / ts) + 1;
    const groundAt = (x: number, y: number): Ground => (x >= 0 && y >= 0 && x < m.w && y < m.h ? m.tiles[y * m.w + x] : y === m.roadY ? 'road' : x === m.riverX ? 'river' : 'grass');
    const pathColor = level >= 4 ? 0x8a8478 : level >= 2 ? 0x6e6a5e : 0x5a5a44;
    const inside = (x: number, y: number) => x > m.ring.x0 && x < m.ring.x1 && y > m.ring.y0 && y < m.ring.y1;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const k = groundAt(x, y);
      const X = this.px(x), Y = this.py(y);
      if (inside(x, y)) g.fillStyle(night ? (v.hill ? 0x2c2e20 : 0x22301f) : (v.hill ? 0x646a40 : 0x3a5236), 1).fillRect(X, Y, ts + 0.5, ts + 0.5);
      else if (v.hill && jit(x, y, 9) < 0.06) g.fillStyle(0x7a7450, 0.45).fillEllipse(X + ts / 2, Y + ts / 2, ts * 2.6, ts * 1.4);
      else if (jit(x, y) < 0.3) g.fillStyle(v.hill ? 0x6e7044 : 0x3a5a40, 0.35).fillCircle(X + ts * jit(x, y, 1), Y + ts * jit(x, y, 2), ts * 0.25);
      if (k === 'road' || k === 'gate') {
        if (y === m.roadY) g.fillStyle(pathColor, 1).fillRect(X, Y + ts * 0.22, ts + 0.5, ts * 0.56);
        else g.fillStyle(pathColor, 1).fillRect(X + ts * 0.22, Y, ts * 0.56, ts + 0.5);
      }
      if (k === 'yard') g.fillStyle(0x4a4a36, 0.5).fillRect(X, Y, ts + 0.5, ts + 0.5);
      if (k === 'plaza') {
        g.fillStyle(level >= 2 ? 0x7a766a : 0x5e5a48, 1).fillRect(X, Y, ts + 0.5, ts + 0.5);
        if (level >= 4) g.lineStyle(1, 0x5a564c, 0.6).strokeRect(X + 2, Y + 2, ts - 4, ts - 4);
      }
      if (k === 'river' || k === 'bridge') {
        g.fillStyle(night ? 0x1c3448 : 0x2f5d7c, 1).fillRect(X - 1, Y, ts + 2, ts + 0.5);
        g.fillStyle(0x9fc3d8, 0.25).fillRect(X + ts * (0.2 + 0.5 * jit(x, y)), Y + ts * 0.3, ts * 0.25, 2);
      }
      if (k === 'bridge') {
        g.fillStyle(0x7a5a3a, 1).fillRect(X - 2, Y + ts * 0.2, ts + 4, ts * 0.6);
        for (let i = 1; i < 4; i++) g.lineStyle(1, 0x4a3420, 0.8).lineBetween(X - 2 + (i * (ts + 4)) / 4, Y + ts * 0.2, X - 2 + (i * (ts + 4)) / 4, Y + ts * 0.8);
      }
    }
    // trees, drawn after the ground so canopies overlap a little
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      if (groundAt(x, y) !== 'tree') continue;
      const cx = this.px(x) + ts / 2 + (jit(x, y, 3) - 0.5) * ts * 0.3, cy = this.py(y) + ts / 2;
      g.fillStyle(0x000000, 0.25).fillCircle(cx + 2, cy + 3, ts * 0.42);
      g.fillStyle(night ? 0x1e3a24 : 0x2c5a32, 1).fillCircle(cx, cy, ts * 0.42);
      g.fillStyle(night ? 0x284a2e : 0x3c7442, 1).fillCircle(cx - ts * 0.1, cy - ts * 0.1, ts * 0.24);
    }

    // the walls: timber with gaps that close as the town grows, stone from level 5
    for (let y = m.ring.y0; y <= m.ring.y1; y++) for (let x = m.ring.x0; x <= m.ring.x1; x++) {
      const k = groundAt(x, y);
      const X = this.px(x), Y = this.py(y);
      if (k === 'wall') {
        for (let i = 0; i < 3; i++) {
          g.fillStyle(0x6b5236, 1).fillRect(X + (i * ts) / 3 + 1, Y + ts * 0.15, ts / 3 - 2, ts * 0.7);
          g.fillStyle(0x8a6a46, 1).fillTriangle(X + (i * ts) / 3 + 1, Y + ts * 0.15, X + (i * ts) / 3 + ts / 6, Y, X + ((i + 1) * ts) / 3 - 1, Y + ts * 0.15);
        }
      } else if (k === 'stone') {
        g.fillStyle(0x8a8a8a, 1).fillRect(X, Y + ts * 0.1, ts + 0.5, ts * 0.8);
        g.lineStyle(1, 0x5a5a5a, 0.7).strokeRect(X + 1, Y + ts * 0.1, ts / 2 - 1, ts * 0.4).strokeRect(X + ts / 2, Y + ts * 0.5, ts / 2 - 1, ts * 0.4);
      } else if (k === 'gap') {
        g.fillStyle(0x6b5236, 0.6).fillRect(X + ts * 0.1, Y + ts * 0.6, ts * 0.25, ts * 0.25);
        g.fillStyle(0x6b5236, 0.6).fillRect(X + ts * 0.6, Y + ts * 0.65, ts * 0.3, ts * 0.2);
      } else if (k === 'gate') {
        const stone = level >= 5;
        g.fillStyle(stone ? 0x6a6a6a : 0x4a3a26, 1).fillRect(X, Y, ts * 0.18, ts).fillRect(X + ts * 0.82, Y, ts * 0.18, ts);
        if (x === m.ring.x0 || x === m.ring.x1) g.fillStyle(stone ? 0x6a6a6a : 0x4a3a26, 1).fillRect(X, Y, ts, ts * 0.12);
      }
    }
    // gate towers at the east gate once the town is walled in stone
    if (level >= 5) for (const dy of [-2, 2]) g.fillStyle(0x9a9a9a, 1).fillRect(this.px(m.ring.x1) - ts * 0.1, this.py(m.roadY + dy) - ts * 0.1, ts * 1.2, ts * 1.2);

    // homes
    const sel = this.hooks.selected();
    const drawHomes = (r: Rect, n: number) => {
      const per = Math.max(1, Math.min(n, r.w * 2 * r.h));
      const cols = Math.min(per, r.w * 2), rows = Math.ceil(per / cols);
      const hw = (r.w * ts) / cols, hh = (r.h * ts) / rows;
      for (let i = 0; i < per; i++) {
        const hx = this.px(r.x) + (i % cols) * hw, hy = this.py(r.y) + Math.floor(i / cols) * hh;
        g.fillStyle(0x000000, 0.25).fillRect(hx + 4, hy + hh * 0.35 + 3, hw - 6, hh * 0.6);
        g.fillStyle(level >= 5 ? 0xb0a48a : 0x7a6a58, 1).fillRect(hx + 3, hy + hh * 0.35, hw - 6, hh * 0.55);
        g.fillStyle(0x5a3a2a, 1).fillTriangle(hx + 1, hy + hh * 0.4, hx + hw / 2, hy + hh * 0.05, hx + hw - 1, hy + hh * 0.4);
        if (night) g.fillStyle(0xe2b45a, 0.8).fillRect(hx + hw / 2 - 2, hy + hh * 0.55, 4, 4);
      }
    };
    for (const r of m.homes) {
      drawHomes(r, 4);
      this.hits.push({ r: { x: this.px(r.x), y: this.py(r.y), w: r.w * ts, h: r.h * ts }, kind: 'building', id: 'houses', label: 'Homes' });
    }

    // buildings
    for (const b of v.buildings) {
      const r = m.plots.get(b.defId);
      if (!r) continue;
      const X = this.px(r.x), Y = this.py(r.y), W = r.w * ts, H = r.h * ts;
      const col = COLORS[b.defId] ?? 0x7d6a8a;
      const pad = Math.max(2, ts * 0.08);
      if (b.defId === 'houses') {
        drawHomes(r, Math.min(r.w * 2 * r.h, 2 + level));
      } else if (b.defId === 'flaxField') {
        g.fillStyle(0x3d5a2e, 1).fillRect(X + pad, Y + pad, W - pad * 2, H - pad * 2);
        for (let i = 0; i < r.h * 3; i++) g.lineStyle(1, 0x2e4622, 1).lineBetween(X + pad, Y + pad + (i + 0.5) * ((H - pad * 2) / (r.h * 3)), X + W - pad, Y + pad + (i + 0.5) * ((H - pad * 2) / (r.h * 3)));
        for (let i = 0; i < 6 * r.w * r.h; i++) g.fillStyle(0x7fa0e0, 0.9).fillCircle(X + pad * 2 + jit(i, 1) * (W - pad * 4), Y + pad * 2 + jit(i, 2) * (H - pad * 4), Math.max(1.5, ts * 0.05));
      } else if (b.defId === 'eelWeirs') {
        g.lineStyle(Math.max(2, ts * 0.06), 0x8a7a5a, 1);
        for (let i = 0; i < r.h; i++) g.lineBetween(X - ts * 0.1, Y + ts * (i + 0.3), X + W + ts * 0.1, Y + ts * (i + 0.7));
      } else if (b.defId === 'well') {
        g.fillStyle(0x8a8a90, 1).fillCircle(X + W / 2, Y + H / 2, ts * 0.32);
        g.fillStyle(0x2a3a4a, 1).fillCircle(X + W / 2, Y + H / 2, ts * 0.2);
        g.fillStyle(0x5a3a2a, 1).fillRect(X + W / 2 - ts * 0.35, Y + H / 2 - ts * 0.38, ts * 0.7, ts * 0.1);
      } else if (b.defId === 'palisade') {
        // the training yard: trodden earth, posts and a straw target
        g.fillStyle(0x5a5038, 1).fillRect(X + pad, Y + pad, W - pad * 2, H - pad * 2);
        g.lineStyle(2, 0x6b5236, 1).strokeRect(X + pad, Y + pad, W - pad * 2, H - pad * 2);
        for (let i = 0; i < 3; i++) g.fillStyle(0x8a6a46, 1).fillRect(X + W * (0.25 + i * 0.25) - 2, Y + H * 0.3, 4, H * 0.3);
        g.fillStyle(0xd8c070, 1).fillCircle(X + W * 0.75, Y + H * 0.72, ts * 0.14);
      } else if (b.defId === 'market') {
        const stalls = r.w * r.h;
        for (let i = 0; i < stalls; i++) {
          const sx = X + (i % r.w) * ts + pad, sy = Y + Math.floor(i / r.w) * ts + pad, sw = ts - pad * 2;
          g.fillStyle(0x6a5a3a, 1).fillRect(sx, sy + sw * 0.45, sw, sw * 0.5);
          for (let s = 0; s < 4; s++) g.fillStyle(s % 2 ? 0xe8e0c8 : col, 1).fillRect(sx + (s * sw) / 4, sy, sw / 4, sw * 0.45);
        }
      } else {
        // a building: walls, a pitched roof, a door; older buildings get a trim
        g.fillStyle(0x000000, 0.25).fillRect(X + pad + 3, Y + pad + 3, W - pad * 2, H - pad * 2);
        g.fillStyle(level >= 5 ? 0xb8ac94 : 0x8a7a64, 1).fillRect(X + pad, Y + H * 0.4, W - pad * 2, H * 0.6 - pad);
        g.fillStyle(col, 1).fillRect(X + pad, Y + pad, W - pad * 2, H * 0.45);
        g.fillStyle(0x000000, 0.18).fillRect(X + pad, Y + pad + H * 0.22, W - pad * 2, H * 0.23);
        g.fillStyle(0x2a2210, 1).fillRect(X + W / 2 - ts * 0.08, Y + H - pad - ts * 0.25, ts * 0.16, ts * 0.25);
        if (night) g.fillStyle(0xe2b45a, 0.8).fillRect(X + W * 0.25, Y + H * 0.6, 4, 4).fillRect(X + W * 0.7, Y + H * 0.6, 4, 4);
        if (b.age >= 2) g.lineStyle(2, 0xe2b45a, 0.5).strokeRect(X + pad + 2, Y + pad + 2, W - pad * 2 - 4, H - pad * 2 - 4);
        if (b.defId === 'inn') g.fillStyle(0xffd070, night ? 1 : 0.6).fillCircle(X + W - pad - 4, Y + H * 0.5, 4);
      }
      if (sel?.kind === 'building' && sel.id === b.defId) g.lineStyle(3, 0xfff3d0, 1).strokeRect(X, Y, W, H);
      const short = (v.hill && b.defId === 'inn' ? 'The Bracken Cup (inn)' : buildingDef(b.defId).name).replace(/ \(.*\)/, '').replace('The ', '').replace(' and training yard', '').replace(/'s .*/, '').replace(' square', '');
      this.label(X + W / 2, b.defId === 'eelWeirs' ? Y - 6 : Y + H - Math.min(9, ts * 0.22), short, '#f0ead8', ts < 34 ? 9 : 10, true);
      this.hits.push({ r: { x: X, y: Y, w: W, h: H }, kind: 'building', id: b.defId, label: `${buildingDef(b.defId).name}, level ${b.level} (${fanciness(b)})` });
    }

    // the tower, in the middle of town, and the fountain at its base
    const T = m.tower, tx = this.px(T.x), ty = this.py(T.y), tw = T.w * ts, th = T.h * ts;
    const top = ty - ts * 0.35, tall = th + ts * 0.35;
    g.fillStyle(0x000000, 0.3).fillRect(tx + tw * 0.15 + 4, top + 4, tw * 0.7, tall);
    g.fillStyle(0x2a2633, 1).fillRect(tx + tw * 0.15, top, tw * 0.7, tall);
    g.fillStyle(0x3a3546, 1).fillRect(tx + tw * 0.1, top - 2, tw * 0.8, tall * 0.12);
    for (let i = 0; i < 3; i++) g.fillStyle(0xe2b45a, 0.55).fillRect(tx + tw / 2 - 3, top + tall * (0.2 + i * 0.22), 6, tall * 0.1);
    g.fillStyle(0x15121c, 1).fillRect(tx + tw / 2 - ts * 0.22, ty + th - ts * 0.4, ts * 0.44, ts * 0.4);
    this.label(tx + tw / 2, top - 8, 'The tower', '#cfc8e0', 10, true);
    this.hits.push({ r: { x: tx + tw * 0.15, y: top, w: tw * 0.7, h: tall }, kind: 'building', id: '__tower', label: 'The tower. Every climb starts at floor 1.' });
    const fx = this.px(m.fountain.x) + (m.fountain.w * ts) / 2, fy = this.py(m.fountain.y) + (m.fountain.h * ts) / 2;
    const fr = ts * 0.55;
    g.fillStyle(0x8a8a90, 1).fillCircle(fx, fy, fr);
    g.fillStyle(0x6fa8dc, 1).fillCircle(fx, fy, fr * 0.75);
    g.fillStyle(0xbfe0ff, 0.7).fillCircle(fx, fy, fr * (0.2 + Math.min(0.4, v.reserve / 4000)));
    this.label(fx, fy - fr - 8, 'Fountain', '#e2e8f0', 10, true);
    this.hits.push({ r: { x: fx - fr, y: fy - fr, w: fr * 2, h: fr * 2 }, kind: 'building', id: '__fountain', label: `The fountain: ${v.reserve} Value` });

    // people
    const groups = new Map<string, Person[]>();
    for (const p of v.people) {
      if (p.isPlayer) continue;
      const at = whereIs(p, w, v.buildings.map((b) => b.defId));
      if (!at) continue;
      groups.set(at, [...(groups.get(at) ?? []), p]);
    }
    const pr = Math.max(6, Math.min(11, ts * 0.24));
    for (const [at, ps] of groups) {
      const plot = m.plots.get(at);
      const homeBlocks = at === 'houses' ? [plot, ...m.homes].filter((r): r is Rect => !!r) : null;
      ps.forEach((p, i) => {
        let cx: number, cy: number;
        if (at === 'fountain' || !plot) {
          // around the plaza
          const ring = Math.floor(i / 10), a = (i % 10) / 10 * Math.PI * 2 + ring * 0.3;
          cx = fx + Math.cos(a) * (fr + pr + 4 + ring * pr * 2.2);
          cy = fy + Math.sin(a) * (fr + pr + 4 + ring * pr * 2.2) * 0.8;
        } else {
          const r = homeBlocks ? homeBlocks[i % homeBlocks.length] : plot;
          const j = homeBlocks ? Math.floor(i / homeBlocks.length) : i;
          const per = Math.max(1, Math.floor((r.w * ts) / (pr * 2.3)));
          cx = this.px(r.x) + pr + 2 + (j % per) * pr * 2.3;
          cy = this.py(r.y) + pr + 2 + Math.floor(j / per) * pr * 2.3;
        }
        const color = p.role === 'hero' ? 0xe2b45a : p.role === 'bygone' ? 0xb8a0d8 : 0xe8e2d0;
        g.fillStyle(0x000000, 0.35).fillCircle(cx + 1, cy + 2, pr);
        g.fillStyle(color, 1).fillCircle(cx, cy, pr);
        if (sel?.kind === 'person' && sel.id === p.id) g.lineStyle(3, 0xfff3d0, 1).strokeCircle(cx, cy, pr + 3);
        if (p.mood < 30) g.fillStyle(0x6f8fbf, 1).fillCircle(cx + pr * 0.8, cy - pr * 0.8, 3);
        this.label(cx, cy, p.name[0], '#2a2210', pr >= 9 ? 11 : 9, false);
        this.hits.push({ r: { x: cx - pr, y: cy - pr, w: pr * 2, h: pr * 2 }, kind: 'person', id: p.id, label: p.name });
      });
    }

    // the corruption's purple slime, creeping in from the edges of the land, soonest along the Spire road
    const fromTown = v.fromTown, depth = v.depth;
    if (fromTown <= 2.2) {
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const a = slimeCover(m, x, y, fromTown, depth);
        if (a <= 0) continue;
        const X = this.px(x) + ts / 2, Y = this.py(y) + ts / 2;
        g.fillStyle(0x8a3fb5, a).fillCircle(X + (jit(x, y, 5) - 0.5) * ts * 0.4, Y + (jit(x, y, 6) - 0.5) * ts * 0.4, ts * (0.35 + jit(x, y, 7) * 0.25));
        if (jit(x, y, 8) < 0.3) g.fillStyle(0x6a2a8a, a).fillCircle(X, Y, ts * 0.2);
      }
    }
    if (night) g.fillStyle(0x0a0f20, 0.35).fillRect(0, 0, VIEW_W, VIEW_H);

    // hover label
    if (this.hover) {
      const h = this.hitAt(this.hover.x, this.hover.y);
      if (h) {
        const t = this.add.text(this.hover.x + 12, this.hover.y - 18, h.label, { fontFamily: 'system-ui, sans-serif', fontSize: '12px', color: '#fff', backgroundColor: '#000000aa', padding: { x: 5, y: 3 } });
        this.labels.push(t);
      }
    }
  }

  private label(x: number, y: number, text: string, color: string, size: number, shadow: boolean): void {
    const t = this.add.text(x, y, text, { fontFamily: 'system-ui, sans-serif', fontSize: `${size}px`, color, fontStyle: 'bold', stroke: shadow ? '#000' : undefined, strokeThickness: shadow ? 3 : 0 });
    t.setOrigin(0.5, 0.5);
    this.labels.push(t);
  }
}
