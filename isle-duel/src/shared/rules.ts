/**
 * Read-only rule queries. They need nothing but public state, so the server uses them to
 * validate and the browser uses the very same functions to highlight legal moves.
 */
import { geometry } from './hex';
import {
  FACTIONS, RESOURCES,
  type Faction, type GameView, type Hand, type MasterGameState, type Owner, type PublicState,
  type Resource, type Seat,
} from './types';

type AnyState = PublicState & Pick<GameView | MasterGameState, 'players'>;

export const COSTS = {
  ROAD: { wood: 1, brick: 1 },
  SETTLEMENT: { wood: 1, brick: 1, sheep: 1, wheat: 1 },
  CITY: { wheat: 2, ore: 3 },
  DEV_CARD: { sheep: 1, wheat: 1, ore: 1 },
} satisfies Record<string, Partial<Hand>>;

export const NEUTRAL_SUPPLY = { ROAD: 15, SETTLEMENT: 5 };
export const MAX_HAND = 7;

export const emptyHand = (): Hand => ({ wood: 0, brick: 0, sheep: 0, wheat: 0, ore: 0 });
export const handSize = (h: Partial<Hand>) => RESOURCES.reduce((n, r) => n + (h[r] ?? 0), 0);
export const covers = (have: Partial<Hand>, need: Partial<Hand>) =>
  RESOURCES.every((r) => (have[r] ?? 0) >= (need[r] ?? 0));
export const other = (s: Seat): Seat => (s === 0 ? 1 : 0);

/** Does the match wait for this player right now? */
export function isAwaited(s: PublicState, seat: Seat): boolean {
  if (s.phase === 'GAME_OVER') return false;
  if (s.phase === 'DISCARD_PENDING') return s.pendingDiscards.includes(seat);
  return s.offer ? s.offer.to === seat : s.turn === seat;
}

export function desertId(s: PublicState): string {
  return s.board.hexes.find((h) => h.resource === 'desert')!.id;
}

/** The single gate for every settlement, human or neutral: vacant, and no building next door. */
export function respectsDistanceRule(s: PublicState, vertexId: string): boolean {
  const v = geometry(s.board.mode).vertices[vertexId];
  return !!v && !s.buildings[vertexId] && v.neighborVertexIds.every((n) => !s.buildings[n]);
}

export function legalSettlements(s: PublicState, owner: Owner): string[] {
  const g = geometry(s.board.mode);
  return Object.values(g.vertices)
    .filter((v) => respectsDistanceRule(s, v.id) && v.neighborEdgeIds.some((e) => s.roads[e] === owner))
    .map((v) => v.id);
}

export function legalRoads(s: PublicState, owner: Owner): string[] {
  const g = geometry(s.board.mode);
  const reaches = (vid: string) => {
    const b = s.buildings[vid];
    // Someone else's building blocks the way through a corner.
    if (b) return b.owner === owner;
    return g.vertices[vid].neighborEdgeIds.some((e) => s.roads[e] === owner);
  };
  return Object.values(g.edges)
    .filter((e) => s.roads[e.id] === undefined && e.vertexIds.some(reaches))
    .map((e) => e.id);
}

export function legalCities(s: PublicState, seat: Seat): string[] {
  return Object.keys(s.buildings).filter((v) =>
    s.buildings[v].owner === seat && s.buildings[v].type === 'SETTLEMENT');
}

export const currentSetupStep = (s: PublicState) => s.setupSteps[s.setupIndex];

export function legalSetupTargets(s: PublicState): string[] {
  const step = currentSetupStep(s);
  const g = geometry(s.board.mode);
  if (step.kind === 'SETTLEMENT') return Object.keys(g.vertices).filter((v) => respectsDistanceRule(s, v));
  return g.vertices[s.lastSetupVertex!].neighborEdgeIds.filter((e) => s.roads[e] === undefined);
}

export function neutralTargets(s: PublicState, kind: 'ROAD' | 'SETTLEMENT', f: Faction): string[] {
  const used = kind === 'ROAD'
    ? Object.values(s.roads).filter((o) => o === f).length
    : Object.values(s.buildings).filter((b) => b.owner === f).length;
  if (used >= NEUTRAL_SUPPLY[kind]) return [];
  return kind === 'ROAD' ? legalRoads(s, f) : legalSettlements(s, f);
}
export const anyNeutralTarget = (s: PublicState, kind: 'ROAD' | 'SETTLEMENT') =>
  FACTIONS.some((f) => neutralTargets(s, kind, f).length > 0);

export function visibleVp(s: AnyState, seat: Seat): number {
  let vp = 0;
  for (const b of Object.values(s.buildings)) if (b.owner === seat) vp += b.type === 'CITY' ? 2 : 1;
  if (s.longestRoad === seat) vp += 2;
  if (s.largestArmy === seat) vp += 2;
  return vp;
}

export function legalRobberHexes(s: AnyState): string[] {
  const g = geometry(s.board.mode);
  const shielded = (hex: string) => s.settings.friendlyRobber && g.hexes[hex].vertexIds.some((v) => {
    const o = s.buildings[v]?.owner;
    return (o === 0 || o === 1) && visibleVp(s, o) <= 2;
  });
  const legal = Object.keys(g.hexes).filter((h) => h !== s.robber && !shielded(h));
  // With nowhere else to go the robber retires to the desert, even if it is already there.
  return legal.length ? legal : [desertId(s)];
}

/** Always derived from the live board, so a port works the moment it is settled. */
export function tradeRatios(s: PublicState, seat: Seat): Hand {
  const g = geometry(s.board.mode);
  const ratio: Hand = { wood: 4, brick: 4, sheep: 4, wheat: 4, ore: 4 };
  for (const p of s.board.ports) {
    if (!g.edges[p.edgeId].vertexIds.some((v) => s.buildings[v]?.owner === seat)) continue;
    if (p.type === 'any') RESOURCES.forEach((r) => { ratio[r] = Math.min(ratio[r], 3); });
    else ratio[p.type] = 2;
  }
  return ratio;
}

export function tokensForSettlement(s: PublicState, vertexId: string): number {
  const v = geometry(s.board.mode).vertices[vertexId];
  return (v.coastal ? 1 : 0) + (v.hexIds.includes(desertId(s)) ? 1 : 0);
}

/**
 * Longest trail over the owner's roads: each road once, corners as often as needed.
 *
 * The walk always leaves an edge by the end it did not enter. (Expanding from both ends at
 * every step, as the PRD's pseudocode does, scores a three-way fork as 3 instead of 2.)
 */
export function calculateLongestRoad(s: PublicState, owner: Owner): number {
  const g = geometry(s.board.mode);
  const mine = Object.keys(s.roads).filter((e) => s.roads[e] === owner);
  const used = new Set<string>();
  const walk = (at: string): number => {
    const b = s.buildings[at];
    if (used.size && b && b.owner !== owner) return 0;
    let best = 0;
    for (const e of g.vertices[at].neighborEdgeIds) {
      if (s.roads[e] !== owner || used.has(e)) continue;
      used.add(e);
      const [a, c] = g.edges[e].vertexIds;
      best = Math.max(best, 1 + walk(a === at ? c : a));
      used.delete(e);
    }
    return best;
  };
  let best = 0;
  for (const v of new Set(mine.flatMap((e) => g.edges[e].vertexIds))) best = Math.max(best, walk(v));
  return best;
}

export function playableCard(s: PublicState, card: { type: string; boughtOnTurn: number }): boolean {
  if (card.type === 'VP' || s.turnDevCardPlayed || card.boughtOnTurn >= s.turnNumber) return false;
  return s.phase === 'MAIN_TURN' || (s.phase === 'PRE_ROLL' && card.type === 'KNIGHT');
}

export const RESOURCE_LABEL: Record<Resource, string> = {
  wood: 'Wood', brick: 'Brick', sheep: 'Sheep', wheat: 'Wheat', ore: 'Ore',
};
export const describeHand = (h: Partial<Hand>) =>
  RESOURCES.filter((r) => h[r]).map((r) => `${h[r]} ${r}`).join(', ') || 'nothing';
