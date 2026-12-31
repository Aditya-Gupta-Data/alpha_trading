import { describe, expect, it } from 'vitest';
import { createGame, reduce, reduceSystem, totalVp } from '../src/shared/engine';
import {
  calculateLongestRoad, desertId, handSize, legalRoads, legalRobberHexes, legalSettlements, tradeRatios,
} from '../src/shared/rules';
import { sanitizeStateForPlayer } from '../src/shared/view';
import type { MasterGameState, Seat } from '../src/shared/types';
import { blank, code, hand, ready, ring, seedOf, settings } from './util';
import { runMatch } from './harness';

const roads = (s: MasterGameState, owner: Seat, ids: string[]) => ids.forEach((e) => { s.roads[e] = owner; });

describe('longest road', () => {
  it('counts a three-way fork as 2, not 3', () => {
    const s = blank(); const r = ring(s);
    roads(s, 0, [r.e[0], r.e[5], r.spoke(0)]);
    expect(calculateLongestRoad(s, 0)).toBe(2);
  });
  it('walks a closed loop and its tail once each', () => {
    const s = blank(); const r = ring(s);
    roads(s, 0, r.e);
    expect(calculateLongestRoad(s, 0)).toBe(6);
    roads(s, 0, [r.spoke(2)]);
    expect(calculateLongestRoad(s, 0)).toBe(7);
  });
  it('is cut by a rival or neutral building, never by the owner\'s', () => {
    for (const [owner, expected] of [[1, 3], ['NA', 3], [0, 5]] as const) {
      const s = blank(); const r = ring(s);
      roads(s, 0, r.e.slice(0, 5));
      s.buildings[r.v[2]] = { type: 'SETTLEMENT', owner };
      expect(calculateLongestRoad(s, 0)).toBe(expected);
    }
  });
  it('a figure-eight is walked in full', () => {
    const s = blank(); const a = ring(s); const b = ring(s, 'hex_1_0_-1');
    roads(s, 0, [...new Set([...a.e, ...b.e])]);
    expect(calculateLongestRoad(s, 0)).toBe(11);
  });
  it('the title moves on a longer road, stays on a tie, and is lost when the road is split', () => {
    const s = blank(); const r = ring(s); const far = ring(s, 'hex_0_2_-2');
    roads(s, 0, r.e.slice(0, 4));
    s.players[0].resources = hand({ wood: 1, brick: 1 });
    let n = reduce(s, 0, { type: 'BUILD_ROAD', edgeId: r.e[4] });
    expect(n.longestRoad).toBe(0);
    roads(n, 1, far.e.slice(0, 4));
    n.turn = 1; n.players[1].resources = hand({ wood: 9, brick: 9, sheep: 9, wheat: 9 });
    n = reduce(n, 1, { type: 'BUILD_ROAD', edgeId: far.e[4] });
    expect(n.players.map((p) => p.roadLength)).toEqual([5, 5]);
    expect(n.longestRoad).toBe(0);
    // Player 1 reaches the middle of player 0's road and settles there.
    n.roads[r.spoke(2)] = 1;
    n = reduce(n, 1, { type: 'BUILD_SETTLEMENT', vertexId: r.v[2] });
    expect(n.players[0].roadLength).toBe(3);
    expect(n.longestRoad).toBe(1);
  });
});

describe('setup', () => {
  it('snakes, and pays only for the second settlement', () => {
    let s = createGame(settings(), seedOf('a'), 1);
    const order: Seat[] = [];
    while (s.phase === 'SETUP_DRAFT') {
      const before = s; const step = s.setupSteps[s.setupIndex];
      order.push(s.turn);
      s = reduceStep(s);
      const gained = handSize(s.players[step.seat].resources) - handSize(before.players[step.seat].resources);
      if (step.round === 1 || step.kind === 'ROAD') expect(gained).toBe(0); else expect(gained).toBeGreaterThan(0);
    }
    expect(order).toEqual([1, 1, 0, 0, 0, 0, 1, 1]);
    expect(s.turn).toBe(1);
  });
  it('has only the two players on the board, on either island, to the end', () => {
    for (const mode of ['STANDARD', 'COMPACT'] as const) {
      const { state, phases } = runMatch(settings({ mode }), seedOf(`two-${mode}`));
      expect(new Set([...Object.values(state.roads), ...Object.values(state.buildings).map((b) => b.owner)])).toEqual(new Set([0, 1]));
      expect([...phases]).not.toContain('NEUTRAL_PLACEMENT');
    }
  });
  it('adds two settlements for each neutral faction in a match saved with the old rule', () => {
    const s = ready({ mode: 'STANDARD', neutrals: true });
    for (const o of [0, 1, 'NA', 'NB']) {
      expect(Object.values(s.buildings).filter((b) => b.owner === o)).toHaveLength(2);
      expect(Object.values(s.roads).filter((x) => x === o)).toHaveLength(2);
    }
  });
  it('enforces the distance rule', () => {
    let s = createGame(settings(), seedOf('a'));
    const r = ring(s);
    s = reduce(s, 0, { type: 'PLACE_SETUP_SETTLEMENT', vertexId: r.v[0] });
    expect(code(() => reduce(s, 0, { type: 'PLACE_SETUP_ROAD', edgeId: r.e[2] }))).toBe('ILLEGAL_PLACEMENT');
    s = reduce(s, 0, { type: 'PLACE_SETUP_ROAD', edgeId: r.e[0] });
    expect(code(() => reduce(s, 1, { type: 'PLACE_SETUP_SETTLEMENT', vertexId: r.v[1] }))).toBe('ILLEGAL_PLACEMENT');
  });
});
function reduceStep(s: MasterGameState) {
  const step = s.setupSteps[s.setupIndex];
  if (step.kind === 'SETTLEMENT') {
    // An inland corner always yields something.
    const g = ring(s).g;
    const v = Object.values(g.vertices).find((x) => x.hexIds.length === 3 && !s.buildings[x.id] && x.neighborVertexIds.every((n) => !s.buildings[n]))!;
    return reduce(s, s.turn, { type: 'PLACE_SETUP_SETTLEMENT', vertexId: v.id });
  }
  const e = ring(s).g.vertices[s.lastSetupVertex!].neighborEdgeIds.find((x) => s.roads[x] === undefined)!;
  return reduce(s, s.turn, { type: 'PLACE_SETUP_ROAD', edgeId: e });
}

describe('rolling a 7', () => {
  const seven = (a: number, b: number) => {
    const s = ready({ dice: 'BALANCED' });
    s.turn = 0; s.eventDeck!.push(7);
    s.players[0].resources = hand({ wood: a }); s.players[1].resources = hand({ ore: b });
    return reduce(s, 0, { type: 'ROLL_DICE' });
  };
  it('lets both players discard in either order, and only then moves the robber', () => {
    let s = seven(9, 8);
    expect(s.phase).toBe('DISCARD_PENDING');
    expect(code(() => reduce(s, 0, { type: 'MOVE_ROBBER', hexId: legalRobberHexes(s)[0] }))).toBe('WRONG_PHASE');
    s = reduce(s, 1, { type: 'SUBMIT_DISCARD', cards: { ore: 4 } });
    expect(s.phase).toBe('DISCARD_PENDING');
    expect(code(() => reduce(s, 1, { type: 'SUBMIT_DISCARD', cards: { ore: 2 } }))).toBe('NOT_PENDING');
    expect(code(() => reduce(s, 0, { type: 'SUBMIT_DISCARD', cards: { wood: 5 } }))).toBe('BAD_DISCARD');
    s = reduce(s, 0, { type: 'SUBMIT_DISCARD', cards: { wood: 4 } });
    expect(s.phase).toBe('ROBBER_PLACEMENT');
    expect([s.players[0].resources.wood, s.players[1].resources.ore]).toEqual([5, 4]);
  });
  it('skips discarding at exactly seven cards', () => expect(seven(7, 7).phase).toBe('ROBBER_PLACEMENT'));
});

describe('robber', () => {
  it('must move, steals one card from a neighbour, and blocks production', () => {
    const s = blank(); const r = ring(s);
    Object.assign(s, { phase: 'ROBBER_PLACEMENT', returnPhase: 'MAIN_TURN', robber: 'hex_1_1_-2' });
    s.buildings[r.v[0]] = { type: 'CITY', owner: 1 };
    s.players[1].resources = hand({ ore: 3 });
    expect(code(() => reduce(s, 0, { type: 'MOVE_ROBBER', hexId: s.robber }))).toBe('ILLEGAL_ROBBER');
    let n = reduce(s, 0, { type: 'MOVE_ROBBER', hexId: 'hex_0_0_0' });
    expect([n.players[0].resources.ore, n.players[1].resources.ore, n.phase]).toEqual([1, 2, 'MAIN_TURN']);
    const tile = n.board.hexes.find((h) => h.id === 'hex_0_0_0')!;
    for (const h of n.board.hexes) if (h !== tile) h.roll = 2;
    Object.assign(tile, { resource: 'wood', roll: 9 });
    Object.assign(n, { phase: 'PRE_ROLL', eventDeck: [2, 2, 2, 2, 2, 2, 9] });
    n = reduce(n, 0, { type: 'ROLL_DICE' });
    expect(n.players[1].resources.wood).toBe(0);
    expect(n.players[1].stats.blocked).toBe(2);
  });
  it('friendly: shields players on 2 points or fewer, and falls back to the desert', () => {
    const s = blank({ friendlyRobber: true });
    Object.assign(s, { phase: 'ROBBER_PLACEMENT', returnPhase: 'MAIN_TURN' });
    const g = ring(s).g;
    // One lone settlement on every hex: nowhere is allowed.
    for (const h of Object.values(g.hexes)) s.buildings[h.vertexIds[0]] = { type: 'SETTLEMENT', owner: 1 };
    const crowded = legalRobberHexes(s);
    expect(crowded.length).toBeGreaterThan(1); // 12 points: no shield
    s.buildings = { [ring(s).v[0]]: { type: 'SETTLEMENT', owner: 1 } };
    for (const h of g.vertices[ring(s).v[0]].hexIds) expect(legalRobberHexes(s)).not.toContain(h);
    // Two points spread so widely that no hex is free cannot occur, so force the edge case.
    s.board = { ...s.board }; s.robber = desertId(s);
    const all = Object.fromEntries(Object.values(g.hexes).map((h) => [h.id, { ...h, vertexIds: [ring(s).v[0]] }]));
    const saved = { ...g.hexes }; Object.assign(g.hexes, all);
    try {
      expect(legalRobberHexes(s)).toEqual([desertId(s)]);
      expect(reduce(s, 0, { type: 'MOVE_ROBBER', hexId: desertId(s) }).phase).toBe('MAIN_TURN');
    } finally { Object.assign(g.hexes, saved); }
  });
});

describe('development cards', () => {
  const withCard = (type: 'KNIGHT' | 'ROAD_BUILDING' | 'MONOPOLY' | 'YEAR_OF_PLENTY' | 'VP', boughtOnTurn = 1) => {
    const s = blank(); s.players[0].devCards = [{ type, boughtOnTurn }]; return s;
  };
  it('cannot be played on the turn they are bought, nor two in one turn', () => {
    expect(code(() => reduce(withCard('MONOPOLY', 5), 0, { type: 'PLAY_DEV_CARD', card: 'MONOPOLY' }))).toBe('CARD_NOT_READY');
    let s = withCard('MONOPOLY'); s.players[0].devCards.push({ type: 'KNIGHT', boughtOnTurn: 1 });
    s.players[1].resources = hand({ wheat: 4, ore: 1 });
    s = reduce(s, 0, { type: 'PLAY_DEV_CARD', card: 'MONOPOLY' });
    s = reduce(s, 0, { type: 'SELECT_RESOURCE_TYPE', resource: 'wheat' });
    expect([s.players[0].resources.wheat, s.players[1].resources.wheat]).toEqual([4, 0]);
    expect(code(() => reduce(s, 0, { type: 'PLAY_DEV_CARD', card: 'KNIGHT' }))).toBe('ONE_CARD_PER_TURN');
  });
  it('a Knight before rolling returns to the roll; other cards must wait', () => {
    let s = withCard('KNIGHT'); s.phase = 'PRE_ROLL';
    s = reduce(s, 0, { type: 'PLAY_DEV_CARD', card: 'KNIGHT' });
    s = reduce(s, 0, { type: 'MOVE_ROBBER', hexId: legalRobberHexes(s)[0] });
    expect(s.phase).toBe('PRE_ROLL');
    const m = withCard('MONOPOLY'); m.phase = 'PRE_ROLL';
    expect(code(() => reduce(m, 0, { type: 'PLAY_DEV_CARD', card: 'MONOPOLY' }))).toBe('CARD_NOT_READY');
  });
  it('Road Building never traps: one piece left gives one road, none keeps the card', () => {
    const s = withCard('ROAD_BUILDING'); const r = ring(s);
    s.roads[r.e[0]] = 0; s.players[0].roadsLeft = 1;
    let n = reduce(s, 0, { type: 'PLAY_DEV_CARD', card: 'ROAD_BUILDING' });
    expect(n.freeRoads).toBe(1);
    n = reduce(n, 0, { type: 'PLACE_FREE_ROAD', edgeId: r.e[1] });
    expect(n.phase).toBe('MAIN_TURN');
    s.players[0].roadsLeft = 0;
    expect(code(() => reduce(s, 0, { type: 'PLAY_DEV_CARD', card: 'ROAD_BUILDING' }))).toBe('NO_ROAD_POSSIBLE');
    expect(s.players[0].devCards).toHaveLength(1);
  });
  it('a Knight can be traded in for a token', () => {
    const n = reduce(withCard('KNIGHT'), 0, { type: 'DISCARD_KNIGHT' });
    expect([n.players[0].tokens - blank().players[0].tokens, n.players[0].knightsPlayed, n.players[0].devCards.length]).toEqual([1, 0, 0]);
  });
  it('a hidden point card wins the moment it completes the target', () => {
    const s = blank(); const r = ring(s);
    s.players[0].devCards = Array.from({ length: 8 }, () => ({ type: 'VP' as const, boughtOnTurn: 5 }));
    s.buildings[r.v[0]] = { type: 'SETTLEMENT', owner: 0 };
    s.players[0].resources = hand({ wheat: 2, ore: 3 });
    const n = reduce(s, 0, { type: 'BUILD_CITY', vertexId: r.v[0] });
    expect([n.phase, n.winner, totalVp(n, 0)]).toEqual(['GAME_OVER', 0, 10]);
  });
});

describe('neutral factions, in matches saved with the old rule', () => {
  it('every owned road is answered by a neutral road, including free ones', () => {
    let s = ready({ mode: 'STANDARD', neutrals: true });
    s.phase = 'MAIN_TURN'; s.turnNumber = 5; s.turn = 0;
    s.players[0].devCards = [{ type: 'ROAD_BUILDING', boughtOnTurn: 1 }];
    s = reduce(s, 0, { type: 'PLAY_DEV_CARD', card: 'ROAD_BUILDING' });
    for (const after of ['ROAD_BUILDING_FREE', 'MAIN_TURN']) {
      s = reduce(s, 0, { type: 'PLACE_FREE_ROAD', edgeId: legalRoads(s, 0)[0] });
      expect(s.phase).toBe('NEUTRAL_PLACEMENT');
      expect(code(() => reduce(s, 0, { type: 'END_TURN' }))).toBe('WRONG_PHASE');
      s = reduce(s, 0, { type: 'PLACE_NEUTRAL_PIECE', faction: 'NB', targetId: legalRoads(s, 'NB')[0] });
      expect(s.phase).toBe(after);
    }
  });
  it('a settlement with no neutral room becomes a neutral road', () => {
    const s = ready({ mode: 'STANDARD', neutrals: true });
    s.phase = 'MAIN_TURN'; s.turn = 0;
    s.players[0].resources = hand({ wood: 5, brick: 5, sheep: 5, wheat: 5 });
    const g = ring(s).g;
    for (const v of Object.values(g.vertices)) {
      if (legalSettlements(s, 0).length) break;
      for (const e of v.neighborEdgeIds) if (s.roads[e] === undefined && legalRoads(s, 0).includes(e)) s.roads[e] = 0;
    }
    const spot = legalSettlements(s, 0)[0];
    expect(legalSettlements(s, 'NA').concat(legalSettlements(s, 'NB'))).toHaveLength(0);
    expect(reduce(s, 0, { type: 'BUILD_SETTLEMENT', vertexId: spot }).neutralNeed).toBe('ROAD');
  });
});

describe('trading', () => {
  it('a harbour works the moment it is settled', () => {
    const s = blank(); const g = ring(s).g;
    const port = s.board.ports.find((p) => p.type === 'wheat')!;
    const v = g.edges[port.edgeId].vertexIds[0];
    s.roads[g.vertices[v].neighborEdgeIds[0]] = 0;
    s.players[0].resources = hand({ wood: 1, brick: 1, sheep: 1, wheat: 3 });
    expect(tradeRatios(s, 0).wheat).toBe(4);
    let n = reduce(s, 0, { type: 'BUILD_SETTLEMENT', vertexId: v });
    n = reduce(n, 0, { type: 'BANK_TRADE', give: 'wheat', want: 'ore', count: 1 });
    expect(n.players[0].resources).toEqual(hand({ ore: 1 }));
  });
  it('offers can be accepted, countered, and lapse when the proposer acts', () => {
    const s = blank();
    s.players[0].resources = hand({ wood: 8 }); s.players[1].resources = hand({ ore: 1, sheep: 1 });
    const offered = reduce(s, 0, { type: 'PROPOSE_TRADE', give: { wood: 2 }, want: { ore: 1 } });
    expect(code(() => reduce(offered, 0, { type: 'RESPOND_TRADE', offerId: 1, response: 'ACCEPT' }))).toBe('NOT_YOUR_OFFER');
    const done = reduce(offered, 1, { type: 'RESPOND_TRADE', offerId: offered.offer!.id, response: 'ACCEPT' });
    expect([done.players[0].resources, done.players[1].resources]).toEqual([hand({ wood: 6, ore: 1 }), hand({ wood: 2, sheep: 1 })]);
    const counter = reduce(offered, 1, { type: 'COUNTER_TRADE', offerId: offered.offer!.id, give: { sheep: 1 }, want: { wood: 4 } });
    expect(counter.offer).toMatchObject({ from: 1, to: 0 });
    expect(reduce(offered, 0, { type: 'BANK_TRADE', give: 'wood', want: 'brick', count: 1 }).offer).toBeNull();
    expect(code(() => reduce(s, 0, { type: 'PROPOSE_TRADE', give: { ore: 1 }, want: { wood: 1 } }))).toBe('INSUFFICIENT_RESOURCES');
  });
  it('barter swaps 2 for 2, shrinks to 1 for 1, and needs an opponent with cards', () => {
    const s = blank();
    s.players[0].resources = hand({ wood: 3 }); s.players[1].resources = hand({ ore: 5 });
    const n = reduce(s, 0, { type: 'SPEND_TRADE_TOKEN', use: 'BARTER', cards: { wood: 2 } });
    expect([n.players[0].resources, n.players[1].resources]).toEqual([hand({ wood: 1, ore: 2 }), hand({ wood: 2, ore: 3 })]);
    expect(n.players[0].tokens).toBe(s.players[0].tokens - 1);
    expect(code(() => reduce(n, 0, { type: 'SPEND_TRADE_TOKEN', use: 'BARTER', cards: { wood: 1 } }))).toBe('TOKEN_LIMIT');
    s.players[1].resources = hand({ ore: 1 });
    expect(reduce(s, 0, { type: 'SPEND_TRADE_TOKEN', use: 'BARTER', cards: { wood: 1 } }).players[0].resources).toEqual(hand({ wood: 2, ore: 1 }));
    s.players[1].resources = hand({});
    expect(code(() => reduce(s, 0, { type: 'SPEND_TRADE_TOKEN', use: 'BARTER', cards: {} }))).toBe('OPPONENT_EMPTY');
  });
  it('a token sends the robber home', () => {
    const s = blank(); s.robber = s.board.hexes.find((h) => h.resource !== 'desert')!.id;
    const n = reduce(s, 0, { type: 'SPEND_TRADE_TOKEN', use: 'BANISH_ROBBER' });
    expect(n.robber).toBe(desertId(s));
  });
});

describe('balanced dice', () => {
  it('deals exact 2d6 proportions and reshuffles with five cards left', () => {
    let s = ready({ dice: 'BALANCED' });
    s.eventDeck!.sort((a, b) => a - b);
    for (let i = 0; i < 31; i++) {
      s.phase = 'PRE_ROLL'; for (const p of s.players) p.resources = hand({});
      s = reduce(s, s.turn, { type: 'ROLL_DICE' });
      const { dice, sum } = s.lastRoll!;
      expect(dice.every((d) => d >= 1 && d <= 6) && dice[0] + dice[1] === sum).toBe(true);
    }
    expect(s.diceCounts.slice(4)).toEqual([1, 4, 5, 6, 5, 4, 3, 2, 1].map((n, i) => (i === 0 ? 1 : n)));
    expect(s.eventDeck).toHaveLength(36);
  });
});

describe('secrecy', () => {
  it('never reveals the rival hand, cards, deck or seed while the match runs', () => {
    const s = blank();
    s.players[1].resources = hand({ ore: 3 }); s.players[1].devCards = [{ type: 'VP', boughtOnTurn: 1 }];
    const v = sanitizeStateForPlayer(s, 0);
    expect(v.players[1]).toMatchObject({ resourceCount: 3, devCardCount: 1 });
    for (const k of ['resources', 'devCards', 'totalVp']) expect(v.players[1]).not.toHaveProperty(k);
    for (const k of ['rng', 'devDeck', 'eventDeck']) expect(v).not.toHaveProperty(k);
    expect(JSON.stringify(v)).not.toContain(s.rng.seed);
    s.phase = 'GAME_OVER';
    expect(sanitizeStateForPlayer(s, 0).players[1].resources).toEqual(hand({ ore: 3 }));
  });
  it('names a bought card only to its buyer', () => {
    const s = blank(); s.players[0].resources = hand({ sheep: 1, wheat: 1, ore: 1 }); s.devDeck = ['MONOPOLY'];
    const n = reduce(s, 0, { type: 'BUY_DEV_CARD' });
    expect(sanitizeStateForPlayer(n, 0).log.at(-1)!.text).toContain('Monopoly');
    expect(JSON.stringify(sanitizeStateForPlayer(n, 1))).not.toMatch(/monopoly/i);
  });
});

describe('whole matches', () => {
  it('replay exactly from the seed and action log', () => {
    const cfg = settings({ mode: 'STANDARD', dice: 'BALANCED' });
    const { state, log } = runMatch(cfg, seedOf('replay'), { timeouts: 0.02 });
    let s = createGame(cfg, seedOf('replay'));
    for (const e of log) s = e.seat === null ? reduceSystem(s, e.action) : reduce(s, e.seat, e.action);
    expect(s).toEqual(state);
  });
  it('60 varied bot matches, some with timeouts, all finish', () => {
    for (let i = 0; i < 60; i++) {
      const cfg = settings({ mode: i % 2 ? 'COMPACT' : 'STANDARD', friendlyRobber: i % 3 === 0, targetVp: i % 5 ? 10 : 12 });
      expect(runMatch(cfg, seedOf(`m${i}`), { timeouts: i % 4 ? 0 : 0.05 }).state.winner).not.toBeNull();
    }
  }, 60_000);
  it('a player who never acts still passes every turn on the timer', () => {
    let s = createGame(settings({ mode: 'STANDARD' }), seedOf('idle'));
    for (let i = 0; i < 300 && s.winner === null; i++) {
      const [turn, n] = [s.turn, s.turnNumber];
      s = reduceSystem(s, { type: 'TIMEOUT' });
      if (n > 0 && s.winner === null) expect([s.turn, s.turnNumber, s.phase]).toEqual([1 - turn, n + 1, 'PRE_ROLL']);
    }
    expect(s.turnNumber).toBeGreaterThan(200);
  });
});
