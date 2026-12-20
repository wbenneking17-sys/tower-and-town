import Phaser from 'phaser';
import { buildingDef, fanciness } from '../world/buildings';
import type { Person } from '../world/people';
import type { World } from '../world/world';
import { DINNER } from '../world/world';
import { TILE, VIEW_H, VIEW_W } from './BattleScene';

export interface TownHooks {
  getWorld(): World | null;
  onPerson(id: string): void;
  onBuilding(defId: string): void;
  selected(): { kind: 'person' | 'building'; id: string } | null;
}

interface Rect { x: number; y: number; w: number; h: number }

/**
 * Where each building stands on the town map, in tiles. The tower stands in the middle, the most
 * protected spot, with the fountain at its base. The palisade rings the town; the river, the weirs
 * and the flax field lie outside it to the west.
 */
const FIXED: Record<string, Rect> = {
  inn: { x: 4, y: 1, w: 2, h: 2 },
  townHall: { x: 10, y: 1, w: 2, h: 1 },
  well: { x: 10, y: 3, w: 1, h: 1 },
  houses: { x: 4, y: 6, w: 3, h: 2 },
  market: { x: 10, y: 6, w: 2, h: 2 },
  palisade: { x: 7, y: 8, w: 2, h: 1 },
  flaxField: { x: 1.3, y: 0, w: 1.35, h: 4.6 },
  eelWeirs: { x: 0, y: 5, w: 1.3, h: 4 },
};
const FREE: Rect[] = [
  { x: 12, y: 1, w: 1, h: 2 }, { x: 4, y: 3, w: 2, h: 1 }, { x: 10, y: 5, w: 2, h: 1 }, { x: 4, y: 5, w: 2, h: 1 },
  { x: 12, y: 6, w: 1, h: 2 }, { x: 3, y: 6, w: 1, h: 2 }, { x: 3, y: 1, w: 1, h: 2 }, { x: 12, y: 3, w: 1, h: 1 },
];
/** Tile coordinates of the fountain's center, minus half a tile (it is drawn at x*TILE + TILE/2). */
const FOUNTAIN = { x: 7.5, y: 4.1 };
/** The palisade ring, in pixels. */
const WALL = { x: 2.75 * TILE, y: 0.3 * TILE, w: 11 * TILE - 6, h: 8.45 * TILE };

const COLORS: Record<string, number> = {
  inn: 0x9c6b3c, eelWeirs: 0x4a7a6a, flaxField: 0x5b7fc0, palisade: 0x6b5236, houses: 0x7a6a58, townHall: 0x8a7a9a,
  well: 0x5a8aa0, market: 0xa08a4a,
};

export function buildingRects(w: World): Map<string, Rect> {
  const out = new Map<string, Rect>();
  let free = 0;
  for (const b of w.town.buildings) {
    const r = FIXED[b.defId] ?? FREE[free++ % FREE.length];
    out.set(b.defId, r);
  }
  return out;
}

/** Where a person is at this hour: at work, at the inn for supper, at home, or in the tower. */
export function whereIs(p: Person, w: World): string | null {
  const t = w.time;
  if (p.role === 'hero' && w.climbedToday && t < DINNER && (w.party.includes(p.id) || p.assignment === 'climb')) return null;
  if (p.role === 'hero' && p.assignment === 'climb' && !w.npcClimbsDone && t >= 9 * 60 && t < DINNER && !p.isPlayer) return null;
  if (t >= DINNER && t < 21 * 60 && w.hasBuilding('inn')) return 'inn';
  if (t >= 7 * 60 && t < 17 * 60 && p.workplace && w.hasBuilding(p.workplace)) return p.workplace;
  if (p.role === 'hero' || p.role === 'bygone') return t < DINNER ? 'fountain' : 'houses';
  if (!p.job) return 'fountain';
  return 'houses';
}

/** The town map: buildings, the fountain, and people going about their day. Click anyone to talk to them. */
export class TownScene extends Phaser.Scene {
  private hooks!: TownHooks;
  private gfx!: Phaser.GameObjects.Graphics;
  private labels: Phaser.GameObjects.Text[] = [];
  private hits: Array<{ r: { x: number; y: number; w: number; h: number }; kind: 'person' | 'building'; id: string; label: string }> = [];
  private hover: { x: number; y: number } | null = null;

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

    // ground and river
    g.fillStyle(night ? 0x1b2a22 : 0x2f4a36, 1).fillRect(0, 0, VIEW_W, VIEW_H);
    for (let i = 0; i < 40; i++) g.fillStyle(0x3a5a40, 0.25).fillCircle((i * 97) % VIEW_W, (i * 61) % VIEW_H, 10);
    g.fillStyle(night ? 0x1c3448 : 0x2f5d7c, 1).fillRect(0, 0, TILE * 1.2, VIEW_H);
    g.fillStyle(0x9fc3d8, 0.2).fillRect(TILE * 1.2 - 4, 0, 4, VIEW_H);
    // the corruption's purple slime on the ground and trees outside the walls, thicker as it nears
    const band = w.slimeBand();
    const outside = (x: number, y: number) => x < WALL.x - 8 || x > WALL.x + WALL.w + 8 || y < WALL.y - 8 || y > WALL.y + WALL.h + 8;
    if (band !== 'far') {
      const a = band === 'horizon' ? 0.16 : band === 'doorstep' ? 0.38 : 0.55;
      const n = band === 'horizon' ? 40 : 90;
      for (let i = 0; i < n; i++) {
        const x = (i * 131 + 17) % VIEW_W;
        const y = (i * 71 + 29) % VIEW_H;
        if (x < TILE * 1.2 + 6 || !outside(x, y)) continue;
        if (band === 'horizon' && Math.min(x - TILE * 1.2, VIEW_W - x, y, VIEW_H - y) > 70) continue;
        g.fillStyle(0x8a3fb5, a).fillCircle(x, y, 12 + (i % 5) * 4);
      }
      // a creeping fringe along the edges of the land, deeper as it nears
      const reach = band === 'horizon' ? 10 : band === 'doorstep' ? 26 : 34;
      const fringe = (x: number, y: number, i: number) => g.fillStyle(0x8a3fb5, a + 0.1).fillCircle(x, y, reach * (0.7 + ((i * 37) % 10) / 15));
      for (let x = TILE * 1.2, i = 0; x <= VIEW_W; x += 18, i++) { fringe(x, 0, i); fringe(x, VIEW_H, i + 3); }
      for (let y = 0, i = 0; y <= VIEW_H; y += 18, i++) fringe(VIEW_W, y, i + 5);
      if (band !== 'horizon') for (let y = 0, i = 0; y <= VIEW_H; y += 22, i++) g.fillStyle(0x8a3fb5, a * 0.6).fillCircle(TILE * 1.2 + 6 + ((i * 29) % 30), y, 8 + (i % 3) * 4);
      for (let i = 0; i < 40; i++) {
        const x = (i * 97) % VIEW_W;
        const y = (i * 61) % VIEW_H;
        if (x > TILE * 1.2 && outside(x, y)) g.fillStyle(0x6a2a8a, a).fillCircle(x, y, 10);
      }
    }
    // the walled town is a little brighter: trodden ground inside the palisade
    g.fillStyle(night ? 0x22301f : 0x3a5236, 1).fillRect(WALL.x, WALL.y, WALL.w, WALL.h);
    // gravel paths from level 2, cobbles from level 4; they all lead to the fountain
    const pathColor = w.town.level >= 4 ? 0x8a8478 : w.town.level >= 2 ? 0x6e6a5e : 0x4e5a3e;
    const fy0 = FOUNTAIN.y * TILE + TILE / 2;
    const fx0 = FOUNTAIN.x * TILE + TILE / 2;
    g.fillStyle(pathColor, 1).fillRect(WALL.x, fy0 - 10, WALL.w, 20);
    g.fillRect(fx0 - 10, fy0, 20, VIEW_H - fy0);
    g.fillRect(TILE * 1.2, fy0 - 10, WALL.x - TILE * 1.2, 20);
    // the palisade ring (timber, then stone at level 5), with gaps that close as the town grows
    const stone = w.town.level >= 5;
    const gaps = Math.max(0, 4 - Math.max(0, w.town.level - 1));
    g.lineStyle(7, stone ? 0x8a8a8a : 0x6b5236, 1).strokeRect(WALL.x, WALL.y, WALL.w, WALL.h);
    const gapAt = [[WALL.x + WALL.w * 0.25, WALL.y], [WALL.x + WALL.w * 0.75, WALL.y], [WALL.x + WALL.w, WALL.y + WALL.h * 0.3], [WALL.x + WALL.w, WALL.y + WALL.h * 0.75]];
    for (let i = 0; i < gaps; i++) g.fillStyle(night ? 0x1b2a22 : 0x2f4a36, 1).fillRect(gapAt[i][0] - 10, gapAt[i][1] - 10, 20, 20);
    // the west gate where the river path comes in
    g.fillStyle(pathColor, 1).fillRect(WALL.x - 5, fy0 - 10, 10, 20);

    // buildings
    const sel = this.hooks.selected();
    const rects = buildingRects(w);
    for (const b of w.town.buildings) {
      const r = rects.get(b.defId)!;
      const px = r.x * TILE + 4, py = r.y * TILE + 4, pw = r.w * TILE - 8, ph = r.h * TILE - 8;
      const col = COLORS[b.defId] ?? 0x7d6a8a;
      if (b.defId === 'palisade') {
        // the gatehouse and training yard at the south gate
        g.fillStyle(w.town.level >= 5 ? 0x8a8a8a : 0x6b5236, 1).fillRect(px, py, pw, ph);
        g.fillStyle(0x2a2210, 1).fillRect(px + pw / 2 - 10, py + 6, 20, ph - 6);
      } else if (b.defId === 'flaxField') {
        g.fillStyle(0x3d5a2e, 1).fillRect(px, py, pw, ph);
        for (let i = 0; i < 26; i++) g.fillStyle(0x7fa0e0, 0.9).fillCircle(px + 8 + ((i * 37) % (pw - 16)), py + 8 + ((i * 23) % (ph - 16)), 3);
      } else if (b.defId === 'houses') {
        const n = 3 + w.town.level * 2;
        for (let i = 0; i < Math.min(n, 12); i++) {
          const hx = px + (i % 6) * (pw / 6), hy = py + Math.floor(i / 6) * (ph / 2);
          g.fillStyle(0x7a6a58, 1).fillRect(hx + 2, hy + 10, pw / 6 - 6, ph / 2 - 14);
          g.fillStyle(0x5a3a2a, 1).fillTriangle(hx, hy + 12, hx + pw / 12 - 1, hy, hx + pw / 6 - 2, hy + 12);
        }
      } else if (b.defId === 'eelWeirs') {
        g.lineStyle(3, 0x8a7a5a, 1);
        for (let i = 0; i < 4; i++) g.lineBetween(px - 4, py + 14 + i * 50, px + pw, py + 34 + i * 50);
      } else {
        g.fillStyle(col, 1).fillRoundedRect(px, py, pw, ph, 6);
        g.lineStyle(2, 0x000000, 0.25).strokeRoundedRect(px, py, pw, ph, 6);
        if (b.age >= 2) g.lineStyle(2, 0xe2b45a, 0.5).strokeRoundedRect(px + 3, py + 3, pw - 6, ph - 6, 5);
      }
      if (sel?.kind === 'building' && sel.id === b.defId) g.lineStyle(3, 0xfff3d0, 1).strokeRect(px - 2, py - 2, pw + 4, ph + 4);
      const short = buildingDef(b.defId).name.replace(/ \(.*\)/, '').replace('The ', '');
      this.label(px + pw / 2, py + ph - 9, short, '#f0ead8', 11, true);
      this.hits.push({ r: { x: px, y: py, w: pw, h: ph }, kind: 'building', id: b.defId, label: `${buildingDef(b.defId).name}, level ${b.level} (${fanciness(b)})` });
    }

    // the tower, in the middle of town, and the fountain at its base
    const tx = FOUNTAIN.x * TILE + TILE / 2;
    g.fillStyle(0x000000, 0.3).fillRect(tx - 26, TILE * 0.7, 60, TILE * 3.3);
    g.fillStyle(0x2a2633, 1).fillRect(tx - 30, TILE * 0.5, 60, TILE * 3.4);
    g.fillStyle(0x3a3546, 1).fillRect(tx - 30, TILE * 0.5, 60, 10);
    for (let i = 0; i < 4; i++) g.fillStyle(0xe2b45a, 0.55).fillRect(tx - 4, TILE * 0.9 + i * 38, 8, 12);
    g.fillStyle(0x15121c, 1).fillRect(tx - 12, TILE * 3.4, 24, TILE * 0.5);
    this.label(tx, TILE * 0.35, 'The tower', '#cfc8e0', 11, true);
    this.hits.push({ r: { x: tx - 30, y: TILE * 0.5, w: 60, h: TILE * 3.4 }, kind: 'building', id: '__tower', label: 'The tower. Every climb starts at floor 1.' });
    const fx = tx, fy = FOUNTAIN.y * TILE + TILE / 2;
    g.fillStyle(0x8a8a90, 1).fillCircle(fx, fy, 26);
    g.fillStyle(0x6fa8dc, 1).fillCircle(fx, fy, 19);
    g.fillStyle(0xbfe0ff, 0.7).fillCircle(fx, fy, 6 + Math.min(9, w.town.reserve / 150));
    this.label(fx + 54, fy - 18, 'Fountain', '#e2e8f0', 11, true);
    this.hits.push({ r: { x: fx - 26, y: fy - 26, w: 52, h: 52 }, kind: 'building', id: '__fountain', label: `The fountain: ${w.town.reserve} Value` });

    // people
    const groups = new Map<string, Person[]>();
    for (const p of w.living()) {
      if (p.isPlayer) continue;
      const at = whereIs(p, w);
      if (!at) continue;
      groups.set(at, [...(groups.get(at) ?? []), p]);
    }
    for (const [at, ps] of groups) {
      const base = at === 'fountain' ? { x: fx + 36, y: fy + 4 } : (() => { const r = rects.get(at); return r ? { x: r.x * TILE + 14, y: r.y * TILE + 16 } : { x: fx, y: fy }; })();
      ps.forEach((p, i) => {
        const cx = base.x + (i % 4) * 26;
        const cy = base.y + Math.floor(i / 4) * 26;
        const color = p.role === 'hero' ? 0xe2b45a : p.role === 'bygone' ? 0xb8a0d8 : 0xe8e2d0;
        g.fillStyle(0x000000, 0.35).fillCircle(cx + 1, cy + 2, 11);
        g.fillStyle(color, 1).fillCircle(cx, cy, 11);
        if (sel?.kind === 'person' && sel.id === p.id) g.lineStyle(3, 0xfff3d0, 1).strokeCircle(cx, cy, 14);
        if (p.mood < 30) g.fillStyle(0x6f8fbf, 1).fillCircle(cx + 9, cy - 9, 4);
        this.label(cx, cy, p.name[0], '#2a2210', 12, false);
        this.hits.push({ r: { x: cx - 12, y: cy - 12, w: 24, h: 24 }, kind: 'person', id: p.id, label: p.name });
      });
    }

    // once the slime is in the streets, it glistens over everything inside the walls too
    if (band === 'inTown') {
      for (let i = 0; i < 50; i++) {
        const x = WALL.x + ((i * 113 + 41) % WALL.w);
        const y = WALL.y + ((i * 67 + 13) % WALL.h);
        g.fillStyle(0x8a3fb5, 0.3).fillCircle(x, y, 10 + (i % 4) * 5);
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
