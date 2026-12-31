import type { Board, HexTile, Mode, Port, PortType, Resource } from './types';
import { pick, shuffle, type RngState } from './rng';

/** Axial neighbour directions, in clockwise order starting east. */
const DIRS = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]] as const;

export const hexId = (q: number, r: number) => `hex_${q}_${r}_${0 - q - r}`;
export const vertexId = (a: string, b: string, c: string) => `v_${[a, b, c].sort().join('_')}`;
export const edgeId = (a: string, b: string) => `e_${[a, b].sort().join('__')}`;

export interface Point { x: number; y: number }
export interface VertexGeo {
  id: string; hexIds: string[]; neighborVertexIds: string[]; neighborEdgeIds: string[];
  coastal: boolean; pos: Point;
}
export interface EdgeGeo { id: string; vertexIds: [string, string]; hexIds: string[]; mid: Point }
export interface HexGeo { id: string; q: number; r: number; vertexIds: string[]; center: Point }
export interface Geometry {
  hexes: Record<string, HexGeo>;
  vertices: Record<string, VertexGeo>;
  edges: Record<string, EdgeGeo>;
  /** Coastal edges in order around the island. */
  coast: string[];
}

/**
 * Pixel centre of a hex. The lattice units (52, 90) are integers whose vertex offsets,
 * (0, ±60) and (±52, ±30), are integers too, so no floating point is ever involved.
 */
const center = (q: number, r: number): Point => ({ x: 52 * (2 * q + r), y: 90 * r });

/** Rows of each layout as [r, first q, last q]. */
const LAYOUT: Record<Mode, [number, number, number][]> = {
  STANDARD: [[-2, 0, 2], [-1, -1, 2], [0, -2, 2], [1, -2, 1], [2, -2, 0]],
  // Three central hexes ringed by nine: the most compact 12-hex island.
  COMPACT: [[-1, 0, 2], [0, -1, 2], [1, -1, 1], [2, -1, 0]],
};
/** Hexes in the middle of the compact island, one of which holds the desert. */
const COMPACT_CORE = [hexId(0, 0), hexId(1, 0), hexId(0, 1)];

function buildGeometry(mode: Mode): Geometry {
  const coords = LAYOUT[mode].flatMap(([r, a, b]) =>
    Array.from({ length: b - a + 1 }, (_, i) => [a + i, r] as const));
  const land = new Set(coords.map(([q, r]) => hexId(q, r)));
  const g: Geometry = { hexes: {}, vertices: {}, edges: {}, coast: [] };

  for (const [q, r] of coords) {
    const id = hexId(q, r);
    const corners = DIRS.map((d, i) => {
      const e = DIRS[(i + 1) % 6];
      const around = [[q, r], [q + d[0], r + d[1]], [q + e[0], r + e[1]]] as const;
      const ids = around.map(([a, b]) => hexId(a, b));
      const vid = vertexId(ids[0], ids[1], ids[2]);
      if (!g.vertices[vid]) {
        const cs = around.map(([a, b]) => center(a, b));
        const hexIds = ids.filter((h) => land.has(h)).sort();
        g.vertices[vid] = {
          id: vid, hexIds, neighborVertexIds: [], neighborEdgeIds: [], coastal: hexIds.length < 3,
          pos: { x: (cs[0].x + cs[1].x + cs[2].x) / 3, y: (cs[0].y + cs[1].y + cs[2].y) / 3 },
        };
      }
      return vid;
    });
    g.hexes[id] = { id, q, r, vertexIds: corners, center: center(q, r) };
    corners.forEach((a, i) => {
      const b = corners[(i + 1) % 6];
      const eid = edgeId(a, b);
      if (g.edges[eid]) { g.edges[eid].hexIds.push(id); return; }
      const [pa, pb] = [g.vertices[a].pos, g.vertices[b].pos];
      g.edges[eid] = {
        id: eid, vertexIds: [a, b], hexIds: [id],
        mid: { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 },
      };
      g.vertices[a].neighborVertexIds.push(b); g.vertices[a].neighborEdgeIds.push(eid);
      g.vertices[b].neighborVertexIds.push(a); g.vertices[b].neighborEdgeIds.push(eid);
    });
  }

  // Walk the shoreline.
  const shore = Object.values(g.edges).filter((e) => e.hexIds.length === 1);
  let at = shore[0].vertexIds[1];
  g.coast.push(shore[0].id);
  while (g.coast.length < shore.length) {
    const next = shore.find((e) => !g.coast.includes(e.id) && e.vertexIds.includes(at))!;
    g.coast.push(next.id);
    at = next.vertexIds[0] === at ? next.vertexIds[1] : next.vertexIds[0];
  }
  return g;
}

/** Expected [hexes, vertices, edges]. Any island without holes obeys V - E + H = 1. */
export const TOPOLOGY: Record<Mode, [number, number, number]> = {
  STANDARD: [19, 54, 72],
  COMPACT: [12, 37, 48],
};

const cache: Partial<Record<Mode, Geometry>> = {};
export function geometry(mode: Mode): Geometry {
  if (!cache[mode]) {
    const g = buildGeometry(mode);
    const got = [g.hexes, g.vertices, g.edges].map((o) => Object.keys(o).length);
    if (got.join() !== TOPOLOGY[mode].join()) throw new Error(`bad ${mode} topology: ${got}`);
    cache[mode] = g;
  }
  return cache[mode]!;
}

const fill = (o: Partial<Record<Resource | 'any', number>>) =>
  Object.entries(o).flatMap(([k, n]) => Array<string>(n!).fill(k));

const TILES: Record<Mode, Resource[]> = {
  STANDARD: fill({ wood: 4, sheep: 4, wheat: 4, brick: 3, ore: 3 }) as Resource[],
  COMPACT: fill({ wood: 2, sheep: 2, wheat: 3, brick: 2, ore: 2 }) as Resource[],
};
const NUMBERS: Record<Mode, number[]> = {
  STANDARD: [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12],
  COMPACT: [2, 3, 4, 5, 6, 8, 9, 10, 11, 12],
};
const PORTS: Record<Mode, { slots: number[]; types: PortType[] }> = {
  STANDARD: {
    slots: [0, 3, 7, 10, 13, 17, 20, 23, 27],
    types: fill({ any: 4, wood: 1, brick: 1, sheep: 1, wheat: 1, ore: 1 }) as PortType[],
  },
  COMPACT: {
    slots: [0, 4, 8, 12, 16, 20],
    types: fill({ any: 1, wood: 1, brick: 1, sheep: 1, wheat: 1, ore: 1 }) as PortType[],
  },
};

export function areHexesAdjacent(a: HexTile, b: HexTile): boolean {
  return DIRS.some(([dq, dr]) => a.q + dq === b.q && a.r + dr === b.r);
}

const isRed = (h: HexTile) => h.roll === 6 || h.roll === 8;
export function hasRedCluster(hexes: HexTile[]): boolean {
  const red = hexes.filter(isRed);
  return red.some((a, i) => red.slice(i + 1).some((b) => areHexesAdjacent(a, b)));
}

export function generateBoard(rng: RngState, mode: Mode): Board {
  const g = geometry(mode);
  const ids = Object.keys(g.hexes);
  const desert = pick(rng, mode === 'COMPACT' ? COMPACT_CORE : ids);
  const tiles = shuffle(rng, TILES[mode]);
  // The compact island has 11 producing hexes for 10 distinct numbers, so one repeats.
  const numbers = [...NUMBERS[mode]];
  if (mode === 'COMPACT') numbers.push(pick(rng, [4, 5, 9, 10]));

  let hexes: HexTile[];
  do {
    const rolls = shuffle(rng, numbers);
    let i = 0;
    hexes = ids.map((id) => {
      const { q, r } = g.hexes[id];
      const base = { id, q, r, s: 0 - q - r };
      if (id === desert) return { ...base, resource: 'desert' as const, roll: null };
      return { ...base, resource: tiles[i], roll: rolls[i++] };
    });
  } while (hasRedCluster(hexes));

  const types = shuffle(rng, PORTS[mode].types);
  const ports: Port[] = PORTS[mode].slots.map((slot, i) => ({ edgeId: g.coast[slot], type: types[i] }));
  return { mode, hexes, ports };
}
