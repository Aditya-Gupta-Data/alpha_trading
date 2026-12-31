import { describe, expect, it } from 'vitest';
import { whyNot } from '../src/client/why';
import { createGame, reduce } from '../src/shared/engine';
import { geometry } from '../src/shared/hex';
import { legalRoads } from '../src/shared/rules';
import type { MasterGameState, Seat } from '../src/shared/types';
import { sanitizeStateForPlayer } from '../src/shared/view';
import { settings } from './util';

const names: [string, string] = ['Adi', 'Mac'];
const g = geometry('STANDARD');
const y = Object.values(g.vertices).find((v) => v.neighborEdgeIds.length === 3 && v.hexIds.length === 3)!;
const [ea, eb, free] = y.neighborEdgeIds;
const far = (e: string) => g.edges[e].vertexIds.find((v) => v !== y.id)!;

/** Two homes two roads apart, one road each, meeting at a Y. */
function meeting(turn: Seat): MasterGameState {
  const s = createGame(settings({ mode: 'STANDARD' }), '7'.repeat(64));
  return { ...s, phase: 'MAIN_TURN', turn, turnNumber: 5,
    buildings: { [far(ea)]: { type: 'SETTLEMENT', owner: 0 }, [far(eb)]: { type: 'SETTLEMENT', owner: 1 } }, roads: { [ea]: 0, [eb]: 1 },
    players: s.players.map((p) => ({ ...p, resources: { wood: 3, brick: 3, sheep: 3, wheat: 3, ore: 3 } })) as MasterGameState['players'] };
}

describe('a Y where both players have a road', () => {
  it.each([0, 1] as Seat[])('lets seat %i take the open road, whoever is first', (seat) => {
    const s = meeting(seat);
    expect(legalRoads(s, 0)).toContain(free); expect(legalRoads(s, 1)).toContain(free);
    expect(reduce(s, seat, { type: 'BUILD_ROAD', edgeId: free }).roads[free]).toBe(seat);
  });
  it('explains each closed spot in plain words', () => {
    const s = meeting(0); const v = sanitizeStateForPlayer(s, 0);
    const why = (p: 'ROAD' | 'SETTLEMENT' | 'CITY', id: string) => whyNot(v, p, 0, id, names);
    expect(why('ROAD', ea)).toBe('Your road is already here.');
    expect(why('ROAD', eb)).toBe("Mac's road is already here.");
    expect(why('SETTLEMENT', far(eb))).toBe("Mac's settlement is already here.");
    expect(why('SETTLEMENT', y.id)).toMatch(/^Too close: .* is only 1 edge away/);
    expect(why('SETTLEMENT', far(free))).toBe('Your road does not reach this corner yet.');
    // My road runs up to Mac's home: the edge beyond it is closed.
    const beyond = g.vertices[far(eb)].neighborEdgeIds.find((e) => e !== eb)!;
    const cut = { ...v, roads: { [eb]: 0 as const } };
    expect(legalRoads(cut, 0)).not.toContain(beyond);
    expect(whyNot(cut, 'ROAD', 0, beyond, names)).toBe("Mac's settlement stands in the way. A road cannot pass through it.");
    expect(whyNot({ ...v, roads: { [free]: 'NB' } }, 'ROAD', 0, free, names)).toBe('A neutral (white) road is already here.');
  });
});
