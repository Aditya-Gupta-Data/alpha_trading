/** Test bots: enumerate every legal move, then mostly play sensibly and sometimes at random. */
import { geometry } from './hex';
import { pick, randInt, shuffle, type RngState } from './rng';
import {
  COSTS, covers, handSize, legalCities, legalRoads, legalRobberHexes, legalSettlements,
  legalSetupTargets, currentSetupStep, neutralTargets, other, playableCard, tradeRatios,
} from './rules';
import {
  FACTIONS, RESOURCES,
  type Action, type Hand, type MasterGameState, type Resource, type Seat,
} from './types';

function randomCards(rng: RngState, hand: Hand, n: number): Partial<Hand> {
  const out: Partial<Hand> = {};
  for (const r of shuffle(rng, RESOURCES.flatMap((r) => Array<Resource>(hand[r]).fill(r))).slice(0, n)) {
    out[r] = (out[r] ?? 0) + 1;
  }
  return out;
}

export function enumerateActions(s: MasterGameState, seat: Seat, rng: RngState): Action[] {
  const p = s.players[seat];
  const out: Action[] = [];
  if (s.phase === 'DISCARD_PENDING') {
    if (s.pendingDiscards.includes(seat)) {
      out.push({ type: 'SUBMIT_DISCARD', cards: randomCards(rng, p.resources, Math.floor(handSize(p.resources) / 2)) });
    }
    return out;
  }
  if (s.offer?.to === seat) {
    if (covers(p.resources, s.offer.want)) out.push({ type: 'RESPOND_TRADE', offerId: s.offer.id, response: 'ACCEPT' });
    out.push({ type: 'RESPOND_TRADE', offerId: s.offer.id, response: 'REJECT' });
  }
  if (seat !== s.turn) return out;

  const playable = [...new Set(p.devCards.filter((c) => playableCard(s, c)).map((c) => c.type))];
  switch (s.phase) {
    case 'SETUP_DRAFT':
      for (const t of legalSetupTargets(s)) {
        out.push(currentSetupStep(s).kind === 'SETTLEMENT'
          ? { type: 'PLACE_SETUP_SETTLEMENT', vertexId: t } : { type: 'PLACE_SETUP_ROAD', edgeId: t });
      }
      break;
    case 'PRE_ROLL':
      out.push({ type: 'ROLL_DICE' });
      if (playable.includes('KNIGHT')) out.push({ type: 'PLAY_DEV_CARD', card: 'KNIGHT' });
      break;
    case 'ROBBER_PLACEMENT': for (const h of legalRobberHexes(s)) out.push({ type: 'MOVE_ROBBER', hexId: h }); break;
    case 'ROAD_BUILDING_FREE': for (const e of legalRoads(s, seat)) out.push({ type: 'PLACE_FREE_ROAD', edgeId: e }); break;
    case 'YEAR_OF_PLENTY_PICK':
      for (const a of RESOURCES) for (const b of RESOURCES) out.push({ type: 'SELECT_RESOURCES', resources: [a, b] });
      break;
    case 'MONOPOLY_PICK': for (const r of RESOURCES) out.push({ type: 'SELECT_RESOURCE_TYPE', resource: r }); break;
    case 'NEUTRAL_PLACEMENT':
      for (const f of FACTIONS) for (const t of neutralTargets(s, s.neutralNeed!, f)) {
        out.push({ type: 'PLACE_NEUTRAL_PIECE', faction: f, targetId: t });
      }
      break;
    case 'MAIN_TURN': {
      out.push({ type: 'END_TURN' });
      const can = (c: Partial<Hand>) => covers(p.resources, c);
      if (p.roadsLeft && can(COSTS.ROAD)) for (const e of legalRoads(s, seat)) out.push({ type: 'BUILD_ROAD', edgeId: e });
      if (p.settlementsLeft && can(COSTS.SETTLEMENT)) for (const v of legalSettlements(s, seat)) out.push({ type: 'BUILD_SETTLEMENT', vertexId: v });
      if (p.citiesLeft && can(COSTS.CITY)) for (const v of legalCities(s, seat)) out.push({ type: 'BUILD_CITY', vertexId: v });
      if (s.devDeck.length && can(COSTS.DEV_CARD)) out.push({ type: 'BUY_DEV_CARD' });
      for (const c of playable) {
        if (c === 'VP' || (c === 'ROAD_BUILDING' && !(p.roadsLeft && legalRoads(s, seat).length))) continue;
        out.push({ type: 'PLAY_DEV_CARD', card: c });
      }
      if (p.devCards.some((c) => c.type === 'KNIGHT')) out.push({ type: 'DISCARD_KNIGHT' });
      const ratio = tradeRatios(s, seat);
      for (const give of RESOURCES) {
        if (p.resources[give] < ratio[give]) continue;
        for (const want of RESOURCES) if (want !== give) out.push({ type: 'BANK_TRADE', give, want, count: 1 });
      }
      if (!s.offer) for (const give of RESOURCES) if (p.resources[give]) {
        out.push({ type: 'PROPOSE_TRADE', give: { [give]: 1 }, want: { [pick(rng, RESOURCES.filter((r) => r !== give))]: 1 } });
      }
      if (p.tokens && !s.tokenSpentThisTurn) {
        const n = Math.min(2, handSize(s.players[other(seat)].resources));
        if (n && handSize(p.resources) >= n) out.push({ type: 'SPEND_TRADE_TOKEN', use: 'BARTER', cards: randomCards(rng, p.resources, n) });
        if (s.board.hexes.find((h) => h.id === s.robber)!.resource !== 'desert') out.push({ type: 'SPEND_TRADE_TOKEN', use: 'BANISH_ROBBER' });
      }
      break;
    }
  }
  return out;
}

const pips = (n: number | null) => (n ? 6 - Math.abs(7 - n) : 0);

export function chooseAction(s: MasterGameState, seat: Seat, rng: RngState, chaos = 0.1): Action | null {
  const all = enumerateActions(s, seat, rng);
  if (!all.length) return null;
  if (randInt(rng, 1000) < chaos * 1000) return pick(rng, all);

  const g = geometry(s.board.mode);
  const roll = Object.fromEntries(s.board.hexes.map((h) => [h.id, pips(h.roll)]));
  const worth = (v: string) => g.vertices[v].hexIds.reduce((n, h) => n + roll[h], 0);
  const best = (list: Action[], score: (a: Action) => number) =>
    shuffle(rng, list).reduce((a, b) => (score(b) > score(a) ? b : a));
  const of = <T extends Action['type']>(t: T) => all.filter((a): a is Extract<Action, { type: T }> => a.type === t);

  const spots = of('PLACE_SETUP_SETTLEMENT');
  if (spots.length) {
    const own = currentSetupStep(s).owner === seat;
    return best(spots, (a) => (own ? 1 : -1) * worth((a as { vertexId: string }).vertexId));
  }
  if (s.phase === 'ROBBER_PLACEMENT') {
    return best(all, (a) => g.hexes[(a as { hexId: string }).hexId].vertexIds.reduce((n, v) => {
      const o = s.buildings[v]?.owner;
      return n + (o === other(seat) ? 2 : o === seat ? -3 : 0) * roll[(a as { hexId: string }).hexId];
    }, 0));
  }
  if (s.phase !== 'MAIN_TURN' || seat !== s.turn) return pick(rng, all);

  for (const t of ['BUILD_CITY', 'BUILD_SETTLEMENT'] as const) {
    if (of(t).length) return best(of(t), (a) => worth((a as { vertexId: string }).vertexId));
  }
  if (of('PLAY_DEV_CARD').length) return pick(rng, of('PLAY_DEV_CARD'));
  const hasSpot = legalSettlements(s, seat).length > 0;
  if (!hasSpot && of('BUILD_ROAD').length) return pick(rng, of('BUILD_ROAD'));
  if (of('BUY_DEV_CARD').length) return of('BUY_DEV_CARD')[0];
  // Trade surplus towards the cheapest thing still missing.
  const p = s.players[seat];
  const goals = [
    ...(p.citiesLeft && legalCities(s, seat).length ? [COSTS.CITY] : []),
    ...(hasSpot && p.settlementsLeft ? [COSTS.SETTLEMENT] : []),
    ...(s.devDeck.length ? [COSTS.DEV_CARD] : []),
    ...(p.roadsLeft && legalRoads(s, seat).length ? [COSTS.ROAD] : []),
  ] as Partial<Hand>[];
  for (const goal of goals) {
    const t = of('BANK_TRADE').filter((a) =>
      p.resources[a.want] < (goal[a.want] ?? 0) &&
      p.resources[a.give] - tradeRatios(s, seat)[a.give] >= (goal[a.give] ?? 0));
    if (t.length) return pick(rng, t);
  }
  return { type: 'END_TURN' };
}
