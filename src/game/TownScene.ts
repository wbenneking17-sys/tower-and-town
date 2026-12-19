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

/** Where each building stands on the town map, in tiles. */
const FIXED: Record<string, Rect> = {
  inn: { x: 3, y: 1, w: 2, h: 2 },
  eelWeirs: { x: 1, y: 2, w: 1, h: 4 },
  flaxField: { x: 9, y: 0, w: 4, h: 2 },
  palisade: { x: 13, y: 2, w: 1, h: 6 },
  houses: { x: 3, y: 6, w: 3, h: 2 },
  townHall: { x: 6, y: 1, w: 2, h: 1 },
  well: { x: 9, y: 4, w: 1, h: 1 },
  market: { x: 6, y: 6, w: 3, h: 2 },
};
const FREE: Rect[] = [
  { x: 10, y: 3, w: 2, h: 1 }, { x: 10, y: 6, w: 2, h: 1 }, { x: 3, y: 4, w: 2, h: 1 }, { x: 9, y: 8, w: 3, h: 1 },
  { x: 0, y: 7, w: 2, h: 2 }, { x: 11, y: 5, w: 2, h: 1 }, { x: 6, y: 8, w: 2, h: 1 }, { x: 3, y: 8, w: 2, h: 1 },
  { x: 12, y: 0, w: 1, h: 2 }, { x: 0, y: 0, w: 2, h: 2 },
];
const FOUNTAIN = { x: 7, y: 4 };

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
    g.fillStyle(night ? 0x1c3448 : 0x2f5d7c, 1).fillRect(0, 0, TILE * 1.4, VIEW_H);
    g.fillStyle(0x9fc3d8, 0.2).fillRect(TILE * 1.4 - 4, 0, 4, VIEW_H);
    // gravel paths from level 2, cobbles from level 4
    const pathColor = w.town.level >= 4 ? 0x8a8478 : w.town.level >= 2 ? 0x6e6a5e : 0x4e5a3e;
    g.fillStyle(pathColor, 1).fillRect(TILE * 1.4, FOUNTAIN.y * TILE + 18, VIEW_W, 20);
    g.fillRect(FOUNTAIN.x * TILE + 18, 0, 20, VIEW_H);

    // buildings
    const sel = this.hooks.selected();
    const rects = buildingRects(w);
    for (const b of w.town.buildings) {
      const r = rects.get(b.defId)!;
      const px = r.x * TILE + 4, py = r.y * TILE + 4, pw = r.w * TILE - 8, ph = r.h * TILE - 8;
      const col = COLORS[b.defId] ?? 0x7d6a8a;
      if (b.defId === 'palisade') {
        const stone = w.town.level >= 5;
        g.fillStyle(stone ? 0x8a8a8a : 0x6b5236, 1);
        const gaps = Math.max(0, 4 - Math.max(0, w.town.level - 2));
        for (let i = 0; i < 12; i++) if (!(i % 3 === 1 && i / 3 < gaps)) g.fillRect(px + 12, py + i * (ph / 12), 14, ph / 12 - 2);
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
        for (let i = 0; i < 4; i++) g.lineBetween(px - 20, py + 20 + i * 50, px + pw + 6, py + 40 + i * 50);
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

    // fountain
    const fx = FOUNTAIN.x * TILE + TILE / 2, fy = FOUNTAIN.y * TILE + TILE / 2;
    g.fillStyle(0x8a8a90, 1).fillCircle(fx, fy, 30);
    g.fillStyle(0x6fa8dc, 1).fillCircle(fx, fy, 22);
    g.fillStyle(0xbfe0ff, 0.7).fillCircle(fx, fy, 7 + Math.min(10, w.town.reserve / 150));
    this.label(fx, fy + 38, 'Fountain', '#e2e8f0', 11, true);
    // the tower, beyond the fountain
    g.fillStyle(0x2a2633, 1).fillRect(VIEW_W - TILE * 0.9, 0, TILE * 0.9, TILE * 1.6);
    g.fillStyle(0xe2b45a, 0.6).fillRect(VIEW_W - TILE * 0.55, TILE * 0.3, 8, 12);
    this.label(VIEW_W - TILE * 0.45, TILE * 1.75, 'Tower', '#cfc8e0', 11, true);

    // people
    const groups = new Map<string, Person[]>();
    for (const p of w.living()) {
      if (p.isPlayer) continue;
      const at = whereIs(p, w);
      if (!at) continue;
      groups.set(at, [...(groups.get(at) ?? []), p]);
    }
    for (const [at, ps] of groups) {
      const base = at === 'fountain' ? { x: fx - 40, y: fy - 44 } : (() => { const r = rects.get(at); return r ? { x: r.x * TILE + 14, y: r.y * TILE + 16 } : { x: fx, y: fy }; })();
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
