import { createHash } from 'node:crypto';
import { createGame, reduce } from '../src/shared/engine';
import { chooseAction } from '../src/shared/bot';
import { geometry } from '../src/shared/hex';
import { emptyHand } from '../src/shared/rules';
import { DEFAULT_SETTINGS, RuleError, type Hand, type MasterGameState, type Settings } from '../src/shared/types';

export const seedOf = (s: string) => createHash('sha256').update(s).digest('hex');
export const settings = (o: Partial<Settings> = {}): Settings => ({ ...DEFAULT_SETTINGS, mode: 'COMPACT', ...o });
export const hand = (o: Partial<Hand>): Hand => ({ ...emptyHand(), ...o });

/** A match past its setup, waiting for the first roll. */
export function ready(o: Partial<Settings> = {}, seed = 'ready'): MasterGameState {
  let s = createGame(settings(o), seedOf(seed));
  const rng = { seed: seedOf('bot'), counter: 0 };
  while (s.phase === 'SETUP_DRAFT') s = reduce(s, s.turn, chooseAction(s, s.turn, rng, 0)!);
  return s;
}
/** Player 0's main turn on a cleared board, ready to be arranged by hand. */
export function blank(o: Partial<Settings> = {}): MasterGameState {
  const s = ready(o);
  Object.assign(s, { phase: 'MAIN_TURN', turn: 0, turnNumber: 5, buildings: {}, roads: {}, longestRoad: null });
  for (const p of s.players) { p.resources = emptyHand(); p.roadsLeft = 15; p.settlementsLeft = 5; p.roadLength = 0; }
  return s;
}
/** Corner ids around a hex, in order, and the edge joining corners i and i+1. */
export function ring(s: MasterGameState, hex = 'hex_0_0_0') {
  const g = geometry(s.board.mode);
  const v = g.hexes[hex].vertexIds;
  const edge = (a: string, b: string) => Object.values(g.edges).find((e) => e.vertexIds.includes(a) && e.vertexIds.includes(b))!.id;
  const spoke = (i: number) => g.vertices[v[i]].neighborEdgeIds.find((e) => !v.includes(g.edges[e].vertexIds.find((x) => x !== v[i])!))!;
  return { v, e: v.map((x, i) => edge(x, v[(i + 1) % 6])), spoke, g };
}
export function code(fn: () => unknown): string {
  try { fn(); } catch (e) { if (e instanceof RuleError) return e.code; throw e; }
  return 'OK';
}
