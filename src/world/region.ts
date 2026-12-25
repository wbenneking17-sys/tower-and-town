import { Rng } from '../core/rng';

/**
 * The world map: one fixed region drawn from the world's seed, a grid of 1-hour squares. Larkspan Ford sits on the
 * river near the west edge; the corrupted tower stands in the wilds to the east. The purple slime spreads over
 * the squares from the tower, slower over hills and rivers, faster through forest and marsh.
 */
export type Land = 'meadow' | 'hills' | 'forest' | 'marsh' | 'river';

export interface Pt { x: number; y: number }

export interface Region {
  w: number;
  h: number;
  land: Land[];
  road: boolean[];
  /** Where Larkspan Ford stands. */
  home: Pt;
  /** Squares someone from your towns has seen. Kept for fog later; everything is seen in step 1. */
  seen?: boolean[];
}

export const REGION_W = 36;
export const REGION_H = 24;

/** Hours of travel across one square of each land (roads are 1). */
export const TRAVEL_COST: Record<Land, number> = { meadow: 1.5, hills: 2, forest: 2, marsh: 3, river: 2 };
/** How hard each land is for the slime to cross: forest and marsh let it through, hills and rivers hold it back. */
export const SLIME_COST: Record<Land, number> = { meadow: 1, hills: 1.3, forest: 0.8, marsh: 0.7, river: 2.5 };

export const idx = (r: { w: number }, x: number, y: number) => y * r.w + x;

/** Smooth value noise in 0..1. */
function noise(seed: number, scale: number): (x: number, y: number) => number {
  const rng = new Rng(seed);
  const gw = Math.ceil(REGION_W / scale) + 2, gh = Math.ceil(REGION_H / scale) + 2;
  const g = Array.from({ length: gw * gh }, () => rng.next());
  const at = (x: number, y: number) => g[y * gw + x];
  return (x, y) => {
    const fx = x / scale, fy = y / scale;
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const tx = fx - x0, ty = fy - y0;
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
    const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
    return a + (b - a) * sy;
  };
}

/** Draws the region for a world. The same seed always gives the same land. */
export function generateRegion(seed: number): Region {
  const w = REGION_W, h = REGION_H;
  const rng = new Rng((seed ^ 0x5bd1e995) >>> 0);
  const elev = noise(rng.int(0, 1 << 30), 7);
  const wet = noise(rng.int(0, 1 << 30), 6);
  const land: Land[] = new Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const e = elev(x, y) * 0.75 + elev(x * 2.3, y * 2.3) * 0.25, m = wet(x, y);
    land[idx({ w }, x, y)] = e > 0.64 ? 'hills' : e < 0.32 && m > 0.5 ? 'marsh' : m > 0.55 ? 'forest' : 'meadow';
  }
  // The river runs north to south near the west edge, wandering a little.
  let rx = 7 + rng.int(0, 2);
  const riverAt: number[] = [];
  for (let y = 0; y < h; y++) {
    if (y > 0 && rng.chance(0.35)) rx = Math.max(5, Math.min(10, rx + (rng.chance(0.5) ? 1 : -1)));
    riverAt.push(rx);
    land[idx({ w }, rx, y)] = 'river';
  }
  const home: Pt = { x: riverAt[12] + 1, y: 12 };
  land[idx({ w }, home.x, home.y)] = 'meadow';
  // The main road runs west to east through town, bending gently.
  const road = new Array(w * h).fill(false);
  let ry = home.y;
  for (let x = 0; x < w; x++) {
    if (x > home.x + 2 && rng.chance(0.25)) ry = Math.max(4, Math.min(h - 5, ry + (rng.chance(0.5) ? 1 : -1)));
    if (x <= home.x + 2) ry = home.y;
    road[idx({ w }, x, ry)] = true;
  }
  return { w, h, land, road, home };
}

/** Cheapest cost from one square to every other (8 directions, diagonals cost 1.41x). */
export function costField(r: Region, from: Pt, cost: (i: number) => number): Float64Array {
  const n = r.w * r.h;
  const dist = new Float64Array(n).fill(Infinity);
  const start = idx(r, from.x, from.y);
  dist[start] = 0;
  // A simple binary heap of [dist, index].
  const heap: Array<[number, number]> = [[0, start]];
  const push = (d: number, i: number) => {
    heap.push([d, i]);
    let k = heap.length - 1;
    while (k > 0) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p; }
  };
  const pop = (): [number, number] => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let k = 0;
      for (;;) {
        const l = 2 * k + 1, rr = l + 1;
        let m = k;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (rr < heap.length && heap[rr][0] < heap[m][0]) m = rr;
        if (m === k) break;
        [heap[m], heap[k]] = [heap[k], heap[m]];
        k = m;
      }
    }
    return top;
  };
  while (heap.length) {
    const [d, i] = pop();
    if (d > dist[i]) continue;
    const x = i % r.w, y = (i - x) / r.w;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= r.w || ny >= r.h) continue;
      const j = idx(r, nx, ny);
      // Moving between squares costs the average of the two, longer on a diagonal.
      const step = ((cost(i) + cost(j)) / 2) * (dx && dy ? 1.41 : 1);
      if (d + step < dist[j]) { dist[j] = d + step; push(d + step, j); }
    }
  }
  return dist;
}

/** How far the slime has to come from a tower to each square, in hours. */
export function slimeField(r: Region, tower: Pt): Float64Array {
  return costField(r, tower, (i) => SLIME_COST[r.land[i]]);
}

/** Hours of travel from a place to each square: roads are quick, marsh is slow, slime slows you more. */
export function travelField(r: Region, from: Pt, slimed?: (i: number) => boolean): Float64Array {
  return costField(r, from, (i) => (r.road[i] ? 1 : TRAVEL_COST[r.land[i]]) + (slimed?.(i) ? 1 : 0));
}

/** A spot in the wilds for a corrupted tower, about this many hours of slime from town, east of it, off the road. */
export function placeTower(r: Region, hours: number, seed: number, avoid: Pt[] = []): Pt {
  const field = slimeField(r, r.home);
  const rng = new Rng((seed ^ 0x1b873593) >>> 0);
  let best: Pt = { x: Math.min(r.w - 1, r.home.x + Math.round(hours)), y: r.home.y };
  let bestScore = Infinity;
  for (let y = 1; y < r.h - 1; y++) for (let x = r.home.x + 1; x < r.w - 1; x++) {
    const i = idx(r, x, y);
    if (r.road[i] || r.land[i] === 'river' || avoid.some((a) => Math.abs(a.x - x) + Math.abs(a.y - y) < 3)) continue;
    const wild = r.land[i] === 'forest' || r.land[i] === 'marsh' ? 0 : 0.3;
    const score = Math.abs(field[i] - hours) * 2 + wild + rng.next() * 0.2;
    if (score < bestScore) { bestScore = score; best = { x, y }; }
  }
  return best;
}

/** Straight-line distance between squares, in hours: how far a fountain's clear circle reaches. */
export function crowDist(a: Pt, b: Pt): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
