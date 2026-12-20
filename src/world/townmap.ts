import { HEIGHT, WIDTH } from '../core/battle';
import type { Point } from '../core/battle';
import { Rng } from '../core/rng';

/**
 * The town on its map. Pure layout: given the town's buildings, level and people, where everything stands.
 * The tower and fountain sit in the middle. Every building is inside the walls; when the next one won't fit,
 * the walls push out a ring. Buildings already placed never move. The road from the Greyfen Spire comes in
 * at the east gate, which is where night watches and waves are fought.
 */

export type Ground =
  | 'grass' | 'tree' | 'road' | 'yard' | 'plaza' | 'river' | 'bridge'
  | 'wall' | 'stone' | 'gate' | 'gap' | 'building' | 'home' | 'tower' | 'fountain';

export interface Rect { x: number; y: number; w: number; h: number }
export interface Ring { x0: number; y0: number; x1: number; y1: number }

export interface TownMap {
  w: number;
  h: number;
  /** How many times the walls have pushed out. */
  ringStep: number;
  /** The wall line, inclusive tile coordinates. */
  ring: Ring;
  tiles: Ground[];
  /** Each building's plot, by building id. */
  plots: Map<string, Rect>;
  /** Extra blocks of homes beyond the first (the first is the 'houses' plot). */
  homes: Rect[];
  tower: Rect;
  fountain: Rect;
  plaza: Rect;
  /** The road row through the town, east to west. */
  roadY: number;
  /** The river column, flowing north to south on the west side of town. */
  riverX: number;
}

export interface TownShape {
  /** Building ids in the order they were added. */
  buildings: string[];
  level: number;
  /** People living in town; homes are added as it grows. */
  people: number;
  /** Hill country: no river. */
  hill?: boolean;
}

export const MAP_W = 30;
export const MAP_H = 20;
export const CENTER = { x: 13, y: 10 };
const RIVER_X = 8;
const MAX_STEP = 3;
/** Open ground kept just inside the walls, where the guards form up. */
const YARD_W = 1;

/** A building's footprint on the map, in tiles. */
const FOOTPRINT: Record<string, [number, number]> = {
  houses: [3, 2], inn: [2, 2], market: [2, 2], townHall: [3, 2], well: [1, 1], palisade: [2, 2], flaxField: [2, 3],
  eelSmokehouse: [2, 1], rettingPond: [2, 1], ferryLanding: [1, 1], herbalistGarden: [2, 2], watermill: [2, 2],
  linenWeavery: [2, 2], chalkQuarry: [2, 2], goatPens: [2, 2], beehives: [1, 1], greatWatermill: [3, 2], linenHall: [3, 2],
  stables: [2, 2], blacksmith: [2, 1], armory: [2, 1], bathhouse: [2, 2], library: [2, 2], alchemist: [1, 1], arcaneStudy: [1, 1],
};
/** Buildings that want to stand on the riverbank, just east of the river. */
const BY_RIVER = new Set(['watermill', 'greatWatermill', 'rettingPond', 'ferryLanding', 'eelSmokehouse']);

/** The wall ring after this many push-outs. */
export function ringAt(step: number): Ring {
  const rx = 6 + 2 * step;
  const ry = 4 + step;
  return { x0: CENTER.x - rx, y0: CENTER.y - ry, x1: CENTER.x + rx, y1: Math.min(MAP_H - 1, CENTER.y + ry) };
}

/** A fixed scatter of trees on the open land, the same for any tile in or beyond the map. */
export function treeAt(x: number, y: number): boolean {
  let h = Math.imul(x * 374761393 + y * 668265263, 0x27d4eb2d) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b) >>> 0;
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296 < 0.07;
}

/** Gaps in a crumbling palisade, in the order they close as the town grows. The east ones face the Spire road. */
export function gapTiles(ring: Ring, level: number): Point[] {
  const all: Point[] = [
    { x: Math.round((ring.x0 + CENTER.x) / 2), y: ring.y0 },
    { x: Math.round((ring.x1 + CENTER.x) / 2), y: ring.y1 },
    { x: ring.x1, y: CENTER.y + 3 },
    { x: ring.x1, y: CENTER.y - 3 },
  ];
  const open = Math.max(0, 4 - Math.max(0, level - 1));
  return all.slice(4 - open);
}

export function buildTownMap(shape: TownShape): TownMap {
  const homeBlocks = Math.max(0, Math.ceil(shape.people / 6) - 1);
  // Place one building at a time, in the order they came. When one won't fit, push the walls out a ring:
  // everything already standing stays where it is.
  let step = 0;
  const plots = new Map<string, Rect>();
  const homes: Rect[] = [];
  const want: Array<{ id: string; home: boolean }> = [
    ...shape.buildings.map((id) => ({ id, home: false })),
    ...Array.from({ length: homeBlocks }, () => ({ id: 'home', home: true })),
  ];
  for (const item of want) {
    for (;;) {
      const m = lay(shape.level, step, plots, homes, shape.hill);
      const r = placeIn(m, item.id);
      if (r) { if (item.home) homes.push(r); else plots.set(item.id, r); break; }
      if (step >= MAX_STEP) break; // no room left even at the widest walls
      step++;
    }
  }
  return lay(shape.level, step, plots, homes, shape.hill);
}

/** The land at a ring size with these plots already standing. */
function lay(level: number, step: number, plots: Map<string, Rect>, homes: Rect[], hill = false): TownMap {
  const ring = ringAt(step);
  const tiles: Ground[] = new Array(MAP_W * MAP_H);
  const at = (x: number, y: number) => y * MAP_W + x;
  for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) tiles[at(x, y)] = treeAt(x, y) ? 'tree' : 'grass';
  // clear the land just inside and outside the walls
  for (let y = ring.y0 - 1; y <= ring.y1 + 1; y++) for (let x = ring.x0 - 1; x <= ring.x1 + 1; x++) {
    if (x >= 0 && y >= 0 && x < MAP_W && y < MAP_H) tiles[at(x, y)] = 'grass';
  }
  const roadY = CENTER.y;
  const plaza: Rect = { x: CENTER.x - 2, y: CENTER.y - 1, w: 4, h: 3 };
  const tower: Rect = { x: CENTER.x - 1, y: CENTER.y - 3, w: 2, h: 2 };
  const fountain: Rect = { x: CENTER.x - 1, y: CENTER.y, w: 2, h: 1 };
  const fill = (r: Rect, g: Ground) => { for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) tiles[at(x, y)] = g; };
  // the main road, east gate to west gate and on past the walls; a lane south from the plaza
  for (let x = 0; x < MAP_W; x++) tiles[at(x, roadY)] = 'road';
  for (let y = plaza.y + plaza.h; y <= ring.y1; y++) tiles[at(CENTER.x, y)] = 'road';
  fill(plaza, 'plaza');
  fill(tower, 'tower');
  fill(fountain, 'fountain');
  // the river, under the north and south walls, crossed by a bridge on the road
  if (!hill) for (let y = 0; y < MAP_H; y++) tiles[at(RIVER_X, y)] = y === roadY ? 'bridge' : 'river';
  // the walls, timber at first and stone from level 5, with gates where the roads come through
  const wall: Ground = level >= 5 ? 'stone' : 'wall';
  for (let x = ring.x0; x <= ring.x1; x++) { tiles[at(x, ring.y0)] = wall; tiles[at(x, ring.y1)] = wall; }
  for (let y = ring.y0; y <= ring.y1; y++) { tiles[at(ring.x0, y)] = wall; tiles[at(ring.x1, y)] = wall; }
  for (const dy of [-1, 0, 1]) tiles[at(ring.x1, roadY + dy)] = 'gate';
  tiles[at(ring.x0, roadY)] = 'gate';
  tiles[at(CENTER.x, ring.y1)] = 'gate';
  if (!hill) { tiles[at(RIVER_X, ring.y0)] = 'river'; tiles[at(RIVER_X, ring.y1)] = 'river'; }
  for (const g of gapTiles(ring, level)) tiles[at(g.x, g.y)] = 'gap';
  // a strip of open ground inside the east wall, where the guards form up
  for (let y = ring.y0 + 1; y < ring.y1; y++) for (let x = ring.x1 - YARD_W; x < ring.x1; x++) if (tiles[at(x, y)] === 'grass') tiles[at(x, y)] = 'yard';
  // the tower's shadow: nothing is built hard against its north face
  for (let x = tower.x; x < tower.x + tower.w; x++) if (tiles[at(x, tower.y - 1)] === 'grass') tiles[at(x, tower.y - 1)] = 'yard';
  for (const [id, r] of plots) if (id !== 'eelWeirs') fill(r, 'building');
  for (const r of homes) fill(r, 'home');
  return { w: MAP_W, h: MAP_H, ringStep: step, ring, tiles, plots: new Map(plots), homes: [...homes], tower, fountain, plaza, roadY, riverX: hill ? -999 : RIVER_X };
}

/** The best free plot for a building in this town, or null if none fits inside the walls. */
function placeIn(m: TownMap, id: string): Rect | null {
  const ring = m.ring;
  if (id === 'eelWeirs') {
    // the weirs stand in the river itself, just upstream of the bridge
    return { x: RIVER_X, y: Math.max(ring.y0 + 1, m.roadY - 3), w: 1, h: Math.min(3, m.roadY - ring.y0 - 1) };
  }
  const [w, h] = id === 'home' ? [2, 1] : FOOTPRINT[id] ?? [2, 2];
  const free = (r: Rect) => {
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
      if (x <= ring.x0 || x >= ring.x1 || y <= ring.y0 || y >= ring.y1 || m.tiles[y * m.w + x] !== 'grass') return false;
    }
    return true;
  };
  // Plots nearest the plaza first; riverside trades hug the river; the training yard sits by the east gate.
  const goal = id === 'palisade' ? { x: ring.x1 - 2, y: m.roadY + 2 } : BY_RIVER.has(id) ? { x: RIVER_X + 1, y: m.roadY } : CENTER;
  let best: Rect | null = null, bestD = Infinity;
  for (let y = ring.y0 + 1; y < ring.y1; y++) for (let x = ring.x0 + 1; x < ring.x1; x++) {
    const r = { x, y, w, h };
    if (!free(r)) continue;
    const d = Math.abs(x + w / 2 - goal.x) + Math.abs(y + h / 2 - goal.y) * 1.2;
    if (d < bestD) { bestD = d; best = r; }
  }
  return best;
}

/** Ground that stops a fighter. */
export function blocks(g: Ground): boolean {
  return g === 'wall' || g === 'stone' || g === 'tree' || g === 'river' || g === 'building' || g === 'home' || g === 'tower' || g === 'fountain';
}

export interface NightGround {
  /** WIDTH x HEIGHT, row by row. */
  kinds: Ground[];
  walls: boolean[];
  /** Where on the town map the battle's top-left tile lies. */
  origin: Point;
  /** How thick the slime lies on each tile, 0 to 1: only for drawing. */
  slime: number[];
}

/**
 * The stretch of the town map where a night fight happens: the east gate. The guards form up just inside it,
 * and the fight spills out onto the road from the Spire, the same size as any battle. The woods outside are
 * as sparse as they always were; which trees stand where changes from night to night.
 */
export function nightGround(m: TownMap, seed: number, fromTown = 99, depth = 0): NightGround {
  const rng = new Rng(seed);
  const origin = { x: m.ring.x1 - 1, y: m.roadY - Math.floor(HEIGHT / 2) };
  const kinds: Ground[] = [];
  for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) {
    const mx = origin.x + x, my = origin.y + y;
    const onMap = mx >= 0 && my >= 0 && mx < m.w && my < m.h;
    let g: Ground = onMap ? m.tiles[my * m.w + mx] : 'grass';
    if (x >= 2) g = my === m.roadY ? 'road' : x >= 3 && x < WIDTH - 2 && rng.chance(0.07) ? 'tree' : 'grass';
    kinds.push(g);
  }
  // the slime creeps up the road toward the gate as it nears; once it is in town it lies everywhere
  const slime = kinds.map((_, i) => {
    const x = i % WIDTH;
    if (fromTown <= 0) return Math.min(0.7, 0.35 + depth * 0.1);
    const reach = fromTown > 2.2 ? 0 : (2.2 - fromTown) * 4;
    return x >= WIDTH - reach ? Math.min(0.6, 0.2 + (x - (WIDTH - reach)) * 0.06) : 0;
  });
  return { kinds, walls: kinds.map(blocks), origin, slime };
}

/** How thickly the purple slime covers a map tile (0 to 1). fromTown: hours of road between its front and the
 *  walls; depth: hours it has spread past them. It creeps in from the edges of the land, soonest along the road
 *  from the Spire in the east, and once it is in the streets it lies in patches inside the walls too. */
export function slimeCover(m: TownMap, x: number, y: number, fromTown: number, depth: number): number {
  if (fromTown > 2.2) return 0;
  const r = m.ring;
  const inside = x > r.x0 && x < r.x1 && y > r.y0 && y < r.y1;
  const noise = (((Math.imul(x * 73856093 ^ y * 19349663, 0x9e3779b1) >>> 0) % 1000) / 1000);
  if (inside) {
    if (fromTown > 0) return 0;
    return noise < Math.min(0.75, 0.3 + depth * 0.3) ? 0.35 + depth * 0.1 : 0;
  }
  // tiles out from the wall; the east, where the Spire road comes in, counts as nearer
  const d = Math.max(r.x0 - x, x - r.x1, r.y0 - y, y - r.y1, 0) * (x > r.x1 ? 1.35 : 1);
  // An hour of road shows as about three tiles of land: at the doorstep it covers the outer fields, not all of them.
  const front = fromTown * 3 + noise * 0.8;
  if (d < front) return 0;
  return Math.min(0.55, 0.2 + (d - front) * 0.1 + (fromTown <= 0 ? 0.15 : 0));
}
