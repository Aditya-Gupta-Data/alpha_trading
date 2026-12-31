import { geometry } from '../shared/hex';
import type { GameView, Owner } from '../shared/types';

export type Spot = 'ROAD' | 'SETTLEMENT' | 'CITY' | 'ROBBER';

/** Plain words for why a piece cannot go on a spot the player tapped. Only call it for a spot that is not legal. */
export function whyNot(g: GameView, piece: Spot, owner: Owner, id: string, names: [string, string]): string {
  const geo = geometry(g.board.mode);
  const mine = owner === g.you;
  const whose = (o: Owner) => (o === g.you ? 'your' : o === 'NA' ? 'a neutral (slate)' : o === 'NB' ? 'a neutral (white)' : `${names[o]}'s`);
  const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
  const kind = (v: string) => g.buildings[v].type.toLowerCase();

  if (piece === 'ROBBER') return id === g.robber ? 'The robber is already here. Move it to another hex.' : 'Friendly robber is on: a player beside this hex has 2 points or fewer.';
  if (piece === 'CITY') return 'A city replaces one of your own settlements.';
  if (piece === 'ROAD') {
    const on = g.roads[id];
    if (on !== undefined) return `${cap(whose(on))} road is already here.`;
    if (g.phase === 'SETUP_DRAFT') return 'This road must start at the settlement just placed.';
    const cut = geo.edges[id].vertexIds.find((v) => g.buildings[v] && g.buildings[v].owner !== owner && geo.vertices[v].neighborEdgeIds.some((e) => g.roads[e] === owner));
    if (cut) return `${cap(whose(g.buildings[cut].owner))} ${kind(cut)} stands in the way. A road cannot pass through it.`;
    return mine ? 'A new road must touch your own road or building.' : 'This road must touch a piece of the same neutral colour.';
  }
  if (g.buildings[id]) return `${cap(whose(g.buildings[id].owner))} ${kind(id)} is already here.`;
  const near = geo.vertices[id].neighborVertexIds.find((v) => g.buildings[v]);
  if (near) return `Too close: ${whose(g.buildings[near].owner)} ${kind(near)} is only 1 edge away. Leave at least 2.`;
  return mine ? 'Your road does not reach this corner yet.' : 'This corner must touch a road of the same neutral colour.';
}
