/**
 * The authoritative finite state machine: a pure reducer over MasterGameState.
 * `reduce` never mutates its input and throws RuleError for any illegal intent.
 */
import { generateBoard, geometry } from './hex';
import { pick, randInt, shuffle } from './rng';
import {
  COSTS, MAX_HAND, anyNeutralTarget, calculateLongestRoad, covers, currentSetupStep, desertId,
  describeHand, emptyHand, handSize, legalCities, legalRoads, legalRobberHexes, legalSettlements,
  legalSetupTargets, neutralTargets, other, playableCard, tokensForSettlement, tradeRatios, visibleVp,
} from './rules';
import {
  FACTIONS, RESOURCES, RuleError,
  type Action, type DevCardType, type Hand, type MasterGameState, type Owner, type Phase,
  type PlayerState, type Resource, type Seat, type Settings, type SetupStep, type SystemAction,
} from './types';

const LOG_LIMIT = 80;
const STARTING_TOKENS = 5;
const EVENT_DECK_RESHUFFLE_AT = 5;

const EVENT_DECK = Array.from({ length: 6 }, (_, a) => Array.from({ length: 6 }, (_, b) => a + b + 2)).flat();
const DEV_DECK: DevCardType[] = [
  ...Array(14).fill('KNIGHT'), ...Array(5).fill('VP'),
  ...Array(2).fill('ROAD_BUILDING'), ...Array(2).fill('YEAR_OF_PLENTY'), ...Array(2).fill('MONOPOLY'),
];

export const CARD_NAME: Record<DevCardType, string> = {
  KNIGHT: 'Knight', VP: 'Victory Point', ROAD_BUILDING: 'Road Building',
  YEAR_OF_PLENTY: 'Year of Plenty', MONOPOLY: 'Monopoly',
};
const FACTION_NAME = { NA: 'Neutral Alpha', NB: 'Neutral Beta' } as const;

function fail(code: string, message: string): never { throw new RuleError(code, message); }
function need(ok: unknown, code: string, message: string): asserts ok { if (!ok) fail(code, message); }

// ---------------------------------------------------------------- creation

function setupOrder(first: Seat, withNeutrals: boolean): SetupStep[] {
  const second = other(first);
  const factions = ['NA', 'NB', 'NA', 'NB'] as const;
  return ([first, second, second, first] as Seat[]).flatMap((seat, i) => {
    const round = i < 2 ? 1 : 2;
    const steps: SetupStep[] = [
      { seat, kind: 'SETTLEMENT', owner: seat, round }, { seat, kind: 'ROAD', owner: seat, round },
    ];
    if (withNeutrals) {
      steps.push({ seat, kind: 'SETTLEMENT', owner: factions[i], round },
        { seat, kind: 'ROAD', owner: factions[i], round });
    }
    return steps;
  });
}

const newPlayer = (): PlayerState => ({
  resources: emptyHand(), devCards: [], tokens: STARTING_TOKENS, knightsPlayed: 0,
  roadsLeft: 15, settlementsLeft: 5, citiesLeft: 4, roadLength: 0,
  stats: { produced: 0, blocked: 0, discarded: 0, stolen: 0, bankTrades: 0, playerTrades: 0, tokensSpent: 0 },
});

export function createGame(settings: Settings, seed: string, firstSeat: Seat = 0): MasterGameState {
  const rng = { seed, counter: 0 };
  const board = generateBoard(rng, settings.mode);
  const s: MasterGameState = {
    settings, board, buildings: {}, roads: {},
    robber: board.hexes.find((h) => h.resource === 'desert')!.id,
    phase: 'SETUP_DRAFT', turn: firstSeat, turnNumber: 0, firstSeat,
    setupSteps: setupOrder(firstSeat, !!settings.neutrals), setupIndex: 0, lastSetupVertex: null,
    pendingDiscards: [], turnDevCardPlayed: false, tokenSpentThisTurn: false, freeRoads: 0,
    neutralNeed: null, offer: null, longestRoad: null, largestArmy: null,
    lastRoll: null, diceCounts: Array(13).fill(0), winner: null, winReason: null,
    players: [newPlayer(), newPlayer()],
    devDeck: shuffle(rng, DEV_DECK),
    eventDeck: settings.dice === 'BALANCED' ? shuffle(rng, EVENT_DECK) : null,
    rng, returnPhase: 'MAIN_TURN', offerSeq: 0, log: [], logSeq: 0,
  };
  log(s, null, 'The island is charted. Place your first settlements.');
  return s;
}

// ---------------------------------------------------------------- helpers

function log(s: MasterGameState, seat: Seat | null, text: string, secret?: { seat: Seat; text: string }) {
  s.log.push({ id: ++s.logSeq, turn: s.turnNumber, seat, text, ...(secret && { secret }) });
  if (s.log.length > LOG_LIMIT) s.log.splice(0, s.log.length - LOG_LIMIT);
}

function addCards(h: Hand, cards: Partial<Hand>, sign = 1) {
  for (const r of RESOURCES) h[r] += sign * (cards[r] ?? 0);
}

function pay(s: MasterGameState, seat: Seat, cost: Partial<Hand>) {
  need(covers(s.players[seat].resources, cost), 'INSUFFICIENT_RESOURCES', `You need ${describeHand(cost)}.`);
  addCards(s.players[seat].resources, cost, -1);
}

/** Remove one uniformly random card from a hand; null when the hand is empty. */
function drawCard(s: MasterGameState, from: Seat): Resource | null {
  const cards = RESOURCES.flatMap((r) => Array<Resource>(s.players[from].resources[r]).fill(r));
  if (!cards.length) return null;
  const r = pick(s.rng, cards);
  s.players[from].resources[r]--;
  return r;
}

/** Both players are re-measured on every road and settlement, since either can change either. */
function updateLongestRoad(s: MasterGameState) {
  s.players.forEach((p, i) => { p.roadLength = calculateLongestRoad(s, i as Seat); });
  const len = s.players.map((p) => p.roadLength);
  const was = s.longestRoad;
  const lead: Seat | null = len[0] === len[1] ? null : len[0] > len[1] ? 0 : 1;
  // A tie leaves the title where it is, provided the holder still qualifies.
  if (lead !== null) s.longestRoad = len[lead] >= 5 ? lead : null;
  else if (len[0] < 5) s.longestRoad = null;
  if (s.longestRoad !== was) {
    if (s.longestRoad === null) log(s, was, 'lost the Longest Road');
    else log(s, s.longestRoad, `claimed the Longest Road (${len[s.longestRoad]})`);
  }
}

function updateLargestArmy(s: MasterGameState, seat: Seat) {
  const mine = s.players[seat].knightsPlayed;
  if (s.largestArmy === seat || mine < 3 || mine <= s.players[other(seat)].knightsPlayed) return;
  s.largestArmy = seat;
  log(s, seat, `claimed the Largest Army (${mine})`);
}

export function totalVp(s: MasterGameState, seat: Seat): number {
  return visibleVp(s, seat) + s.players[seat].devCards.filter((c) => c.type === 'VP').length;
}

function checkVictory(s: MasterGameState) {
  if (s.phase === 'SETUP_DRAFT' || s.phase === 'GAME_OVER') return;
  if (totalVp(s, s.turn) >= s.settings.targetVp) finish(s, s.turn, 'POINTS');
}

function finish(s: MasterGameState, winner: Seat, reason: 'POINTS' | 'FORFEIT') {
  s.phase = 'GAME_OVER';
  s.winner = winner;
  s.winReason = reason;
  s.offer = null;
  s.neutralNeed = null;
  s.pendingDiscards = [];
  log(s, winner, reason === 'POINTS' ? `won with ${totalVp(s, winner)} points` : 'won: the opponent left the match');
}

function placeBuilding(s: MasterGameState, vertexId: string, owner: Owner) {
  s.buildings[vertexId] = { type: 'SETTLEMENT', owner };
  if (owner === 0 || owner === 1) {
    const p = s.players[owner];
    p.settlementsLeft--;
    const earned = tokensForSettlement(s, vertexId);
    p.tokens += earned;
    log(s, owner, `built a settlement${earned ? ` (+${earned} trade token${earned > 1 ? 's' : ''})` : ''}`);
  }
  updateLongestRoad(s);
}

function placeRoad(s: MasterGameState, edgeId: string, owner: Owner) {
  s.roads[edgeId] = owner;
  if (owner === 0 || owner === 1) {
    s.players[owner].roadsLeft--;
    log(s, owner, 'built a road');
  }
  updateLongestRoad(s);
}

// ---------------------------------------------------------------- phase flow

/** In a match that began with neutral pieces, one must follow every owned road or settlement. */
function requireNeutral(s: MasterGameState, kind: 'ROAD' | 'SETTLEMENT') {
  if (!s.setupSteps.some((x) => typeof x.owner === 'string')) return;
  // No room for a neutral settlement: a neutral road stands in. No room at all: skip.
  const actual = anyNeutralTarget(s, kind) ? kind : anyNeutralTarget(s, 'ROAD') ? 'ROAD' : null;
  if (!actual) return;
  s.neutralNeed = actual;
  s.returnPhase = s.phase;
  s.phase = 'NEUTRAL_PLACEMENT';
}

const freeRoadAllowance = (s: MasterGameState, seat: Seat) =>
  Math.min(2, s.players[seat].roadsLeft, legalRoads(s, seat).length);

/** Leave the free-road phase as soon as another road is impossible, so it can never trap anyone. */
function settleFreeRoads(s: MasterGameState) {
  if (s.phase !== 'ROAD_BUILDING_FREE') return;
  s.freeRoads = Math.min(s.freeRoads, freeRoadAllowance(s, s.turn));
  if (s.freeRoads === 0) s.phase = 'MAIN_TURN';
}

function startRobber(s: MasterGameState, returnTo: Phase) {
  s.returnPhase = returnTo;
  s.phase = 'ROBBER_PLACEMENT';
}

function rollDice(s: MasterGameState) {
  let dice: [number, number];
  if (s.eventDeck) {
    const sum = s.eventDeck.pop()!;
    if (s.eventDeck.length <= EVENT_DECK_RESHUFFLE_AT) s.eventDeck = shuffle(s.rng, EVENT_DECK);
    const lo = Math.max(1, sum - 6);
    const a = lo + randInt(s.rng, Math.min(6, sum - 1) - lo + 1);
    dice = [a, sum - a];
  } else {
    dice = [1 + randInt(s.rng, 6), 1 + randInt(s.rng, 6)];
  }
  const sum = dice[0] + dice[1];
  s.lastRoll = { dice, sum, turn: s.turnNumber };
  s.diceCounts[sum]++;
  log(s, s.turn, `rolled ${sum}`);

  if (sum === 7) {
    s.pendingDiscards = ([0, 1] as Seat[]).filter((p) => handSize(s.players[p].resources) > MAX_HAND);
    if (s.pendingDiscards.length) { s.returnPhase = 'MAIN_TURN'; s.phase = 'DISCARD_PENDING'; }
    else startRobber(s, 'MAIN_TURN');
    return;
  }
  distribute(s, sum);
  s.phase = 'MAIN_TURN';
}

/** The bank is unlimited (PRD pothole 8, option B), so both players are always paid in full. */
function distribute(s: MasterGameState, sum: number) {
  const g = geometry(s.board.mode);
  const gains = [emptyHand(), emptyHand()];
  for (const h of s.board.hexes) {
    if (h.roll !== sum || h.resource === 'desert') continue;
    for (const v of g.hexes[h.id].vertexIds) {
      const b = s.buildings[v];
      if (!b || (b.owner !== 0 && b.owner !== 1)) continue;
      const n = b.type === 'CITY' ? 2 : 1;
      if (h.id === s.robber) s.players[b.owner].stats.blocked += n;
      else gains[b.owner][h.resource] += n;
    }
  }
  gains.forEach((hand, i) => {
    const n = handSize(hand);
    if (!n) return;
    addCards(s.players[i].resources, hand);
    s.players[i].stats.produced += n;
    log(s, i as Seat, `collected ${describeHand(hand)}`);
  });
}

function discard(s: MasterGameState, seat: Seat, cards: Partial<Hand>) {
  need(s.pendingDiscards.includes(seat), 'NOT_PENDING', 'You have nothing to discard.');
  const p = s.players[seat];
  const quota = Math.floor(handSize(p.resources) / 2);
  need(handSize(cards) === quota, 'BAD_DISCARD', `Choose exactly ${quota} cards.`);
  need(covers(p.resources, cards), 'INSUFFICIENT_RESOURCES', 'You do not hold those cards.');
  addCards(p.resources, cards, -1);
  p.stats.discarded += quota;
  s.pendingDiscards = s.pendingDiscards.filter((x) => x !== seat);
  log(s, seat, `discarded ${quota} cards`);
  if (!s.pendingDiscards.length) startRobber(s, 'MAIN_TURN');
}

function moveRobber(s: MasterGameState, seat: Seat, hexId: string) {
  need(legalRobberHexes(s).includes(hexId), 'ILLEGAL_ROBBER', 'The robber cannot go there.');
  s.robber = hexId;
  log(s, seat, 'moved the robber');
  // STEAL_TARGET resolves on the spot: there is only ever one possible victim.
  const victim = other(seat);
  const present = geometry(s.board.mode).hexes[hexId].vertexIds.some((v) => s.buildings[v]?.owner === victim);
  const card = present ? drawCard(s, victim) : null;
  if (card) {
    s.players[seat].resources[card]++;
    s.players[seat].stats.stolen++;
    // Both players know which card moved, so both read the same line; it holds no other secret.
    log(s, seat, `stole 1 ${card}`);
  }
  s.phase = s.returnPhase;
}

function endTurn(s: MasterGameState) {
  s.turn = other(s.turn);
  s.turnNumber++;
  s.phase = 'PRE_ROLL';
  s.turnDevCardPlayed = false;
  s.tokenSpentThisTurn = false;
  s.freeRoads = 0;
  s.neutralNeed = null;
  s.offer = null;
}

function placeSetup(s: MasterGameState, kind: 'SETTLEMENT' | 'ROAD', target: string) {
  const step = currentSetupStep(s);
  need(step.kind === kind, 'WRONG_STEP', `Place a ${step.kind.toLowerCase()} now.`);
  need(legalSetupTargets(s).includes(target), 'ILLEGAL_PLACEMENT', 'That spot is not available.');
  if (kind === 'SETTLEMENT') {
    placeBuilding(s, target, step.owner);
    s.lastSetupVertex = target;
    if (step.round === 2 && step.owner === step.seat) {
      const hand = emptyHand();
      for (const h of geometry(s.board.mode).vertices[target].hexIds) {
        const r = s.board.hexes.find((x) => x.id === h)!.resource;
        if (r !== 'desert') hand[r]++;
      }
      addCards(s.players[step.seat].resources, hand);
      s.players[step.seat].stats.produced += handSize(hand);
      log(s, step.seat, `starts with ${describeHand(hand)}`);
    }
  } else {
    placeRoad(s, target, step.owner);
    s.lastSetupVertex = null;
  }
  s.setupIndex++;
  if (s.setupIndex < s.setupSteps.length) { s.turn = currentSetupStep(s).seat; return; }
  s.turn = s.firstSeat;
  s.turnNumber = 1;
  s.phase = 'PRE_ROLL';
  log(s, s.turn, 'takes the first turn');
}

// ---------------------------------------------------------------- trading

function checkOffer(s: MasterGameState, from: Seat, give: Partial<Hand>, want: Partial<Hand>) {
  need(handSize(give) > 0 && handSize(want) > 0, 'BAD_OFFER', 'Both sides of a trade need at least one card.');
  need(!RESOURCES.some((r) => give[r] && want[r]), 'BAD_OFFER', 'The same resource is on both sides.');
  need(covers(s.players[from].resources, give), 'INSUFFICIENT_RESOURCES', 'You do not hold those cards.');
}

function openOffer(s: MasterGameState, from: Seat, give: Partial<Hand>, want: Partial<Hand>) {
  checkOffer(s, from, give, want);
  s.offer = { id: ++s.offerSeq, from, to: other(from), give, want };
  log(s, from, `offers ${describeHand(give)} for ${describeHand(want)}`);
}

function respondTrade(s: MasterGameState, seat: Seat, offerId: number, accept: boolean) {
  const o = s.offer;
  need(o && o.id === offerId, 'OFFER_EXPIRED', 'That offer is no longer open.');
  need(o.to === seat, 'NOT_YOUR_OFFER', 'That offer is not addressed to you.');
  if (!accept) { s.offer = null; log(s, seat, 'declined the trade'); return; }
  const [a, b] = [s.players[o.from], s.players[o.to]];
  need(covers(b.resources, o.want), 'INSUFFICIENT_RESOURCES', 'You do not hold the requested cards.');
  need(covers(a.resources, o.give), 'OFFER_EXPIRED', 'The offered cards are gone.');
  addCards(a.resources, o.give, -1); addCards(b.resources, o.give);
  addCards(b.resources, o.want, -1); addCards(a.resources, o.want);
  a.stats.playerTrades++; b.stats.playerTrades++;
  s.offer = null;
  log(s, seat, `accepted: ${describeHand(o.give)} for ${describeHand(o.want)}`);
}

function barter(s: MasterGameState, seat: Seat, cards: Partial<Hand>) {
  const [me, them] = [s.players[seat], s.players[other(seat)]];
  const n = Math.min(2, handSize(them.resources));
  need(n > 0, 'OPPONENT_EMPTY', 'Your opponent has no cards to barter.');
  need(handSize(cards) === n, 'BAD_BARTER', `Choose exactly ${n} card${n > 1 ? 's' : ''} to pass over.`);
  need(covers(me.resources, cards), 'INSUFFICIENT_RESOURCES', 'You do not hold those cards.');
  // Draw first, so the cards handed over can never be drawn straight back.
  const drawn: Partial<Hand> = {};
  for (let i = 0; i < n; i++) { const r = drawCard(s, other(seat))!; drawn[r] = (drawn[r] ?? 0) + 1; }
  addCards(me.resources, cards, -1);
  addCards(them.resources, cards);
  addCards(me.resources, drawn);
  log(s, seat, `bartered ${describeHand(cards)} for ${describeHand(drawn)}`);
}

// ---------------------------------------------------------------- reducer

const MAIN_ONLY = new Set<Action['type']>([
  'BUILD_ROAD', 'BUILD_SETTLEMENT', 'BUILD_CITY', 'BUY_DEV_CARD', 'DISCARD_KNIGHT', 'BANK_TRADE',
  'PROPOSE_TRADE', 'RESPOND_TRADE', 'COUNTER_TRADE', 'CANCEL_TRADE', 'SPEND_TRADE_TOKEN', 'END_TURN',
]);
const PHASE_OF: Partial<Record<Action['type'], Phase>> = {
  PLACE_SETUP_SETTLEMENT: 'SETUP_DRAFT', PLACE_SETUP_ROAD: 'SETUP_DRAFT', ROLL_DICE: 'PRE_ROLL',
  SUBMIT_DISCARD: 'DISCARD_PENDING', MOVE_ROBBER: 'ROBBER_PLACEMENT', PLACE_FREE_ROAD: 'ROAD_BUILDING_FREE',
  SELECT_RESOURCES: 'YEAR_OF_PLENTY_PICK', SELECT_RESOURCE_TYPE: 'MONOPOLY_PICK',
  PLACE_NEUTRAL_PIECE: 'NEUTRAL_PLACEMENT',
};
/** Actions the waiting player may take. */
const OFF_TURN = new Set<Action['type']>(['SUBMIT_DISCARD', 'RESPOND_TRADE', 'COUNTER_TRADE', 'CANCEL_TRADE']);
const KEEPS_OFFER = new Set<Action['type']>(['PROPOSE_TRADE', 'RESPOND_TRADE', 'COUNTER_TRADE', 'CANCEL_TRADE']);

export function reduce(prev: MasterGameState, seat: Seat, a: Action): MasterGameState {
  need(prev.phase !== 'GAME_OVER', 'GAME_OVER', 'The match is over.');
  const phase = MAIN_ONLY.has(a.type) ? 'MAIN_TURN' : PHASE_OF[a.type];
  need(!phase || prev.phase === phase, 'WRONG_PHASE', 'You cannot do that right now.');
  need(seat === prev.turn || OFF_TURN.has(a.type), 'NOT_YOUR_TURN', 'It is not your turn.');

  const s = structuredClone(prev);
  // Any other move by the active player changes the basis of an open offer.
  if (!KEEPS_OFFER.has(a.type)) s.offer = null;
  apply(s, seat, a);
  checkVictory(s);
  return s;
}

function apply(s: MasterGameState, seat: Seat, a: Action) {
  const p = s.players[seat];
  switch (a.type) {
    case 'PLACE_SETUP_SETTLEMENT': return placeSetup(s, 'SETTLEMENT', a.vertexId);
    case 'PLACE_SETUP_ROAD': return placeSetup(s, 'ROAD', a.edgeId);
    case 'ROLL_DICE': return rollDice(s);
    case 'SUBMIT_DISCARD': return discard(s, seat, a.cards);
    case 'MOVE_ROBBER': return moveRobber(s, seat, a.hexId);

    case 'BUILD_ROAD':
      need(p.roadsLeft > 0, 'NO_PIECES', 'You have no roads left.');
      need(legalRoads(s, seat).includes(a.edgeId), 'ILLEGAL_PLACEMENT', 'You cannot build a road there.');
      pay(s, seat, COSTS.ROAD);
      placeRoad(s, a.edgeId, seat);
      return requireNeutral(s, 'ROAD');
    case 'BUILD_SETTLEMENT':
      need(p.settlementsLeft > 0, 'NO_PIECES', 'You have no settlements left.');
      need(legalSettlements(s, seat).includes(a.vertexId), 'ILLEGAL_PLACEMENT', 'You cannot settle there.');
      pay(s, seat, COSTS.SETTLEMENT);
      placeBuilding(s, a.vertexId, seat);
      return requireNeutral(s, 'SETTLEMENT');
    case 'BUILD_CITY':
      need(p.citiesLeft > 0, 'NO_PIECES', 'You have no cities left.');
      need(legalCities(s, seat).includes(a.vertexId), 'ILLEGAL_PLACEMENT', 'Cities replace your own settlements.');
      pay(s, seat, COSTS.CITY);
      s.buildings[a.vertexId].type = 'CITY';
      p.citiesLeft--;
      p.settlementsLeft++;
      return log(s, seat, 'upgraded to a city');

    case 'BUY_DEV_CARD': {
      need(s.devDeck.length > 0, 'DECK_EMPTY', 'The development deck is empty.');
      pay(s, seat, COSTS.DEV_CARD);
      const type = s.devDeck.pop()!;
      p.devCards.push({ type, boughtOnTurn: s.turnNumber });
      return log(s, seat, 'bought a development card', { seat, text: `bought a development card: ${CARD_NAME[type]}` });
    }
    case 'PLAY_DEV_CARD': return playCard(s, seat, a.card);
    case 'DISCARD_KNIGHT': {
      const i = p.devCards.findIndex((c) => c.type === 'KNIGHT');
      need(i >= 0, 'NO_CARD', 'You have no Knight to trade in.');
      p.devCards.splice(i, 1);
      p.tokens++;
      return log(s, seat, 'traded in a Knight for a trade token');
    }
    case 'PLACE_FREE_ROAD':
      need(legalRoads(s, seat).includes(a.edgeId), 'ILLEGAL_PLACEMENT', 'You cannot build a road there.');
      placeRoad(s, a.edgeId, seat);
      s.freeRoads--;
      requireNeutral(s, 'ROAD');
      return settleFreeRoads(s);
    case 'SELECT_RESOURCES':
      for (const r of a.resources) p.resources[r]++;
      s.phase = 'MAIN_TURN';
      return log(s, seat, `took ${a.resources.join(' and ')} from the bank`);
    case 'SELECT_RESOURCE_TYPE': {
      const them = s.players[other(seat)];
      const n = them.resources[a.resource];
      them.resources[a.resource] = 0;
      p.resources[a.resource] += n;
      s.phase = 'MAIN_TURN';
      return log(s, seat, `monopolised ${a.resource} and took ${n}`);
    }
    case 'PLACE_NEUTRAL_PIECE': {
      const kind = s.neutralNeed!;
      need(neutralTargets(s, kind, a.faction).includes(a.targetId), 'ILLEGAL_PLACEMENT',
        `${FACTION_NAME[a.faction]} cannot build there.`);
      if (kind === 'ROAD') placeRoad(s, a.targetId, a.faction); else placeBuilding(s, a.targetId, a.faction);
      log(s, seat, `placed a ${kind.toLowerCase()} for ${FACTION_NAME[a.faction]}`);
      s.neutralNeed = null;
      s.phase = s.returnPhase;
      return settleFreeRoads(s);
    }

    case 'BANK_TRADE': {
      need(a.give !== a.want, 'BAD_TRADE', 'Choose two different resources.');
      const cost = tradeRatios(s, seat)[a.give] * a.count;
      pay(s, seat, { [a.give]: cost });
      p.resources[a.want] += a.count;
      p.stats.bankTrades++;
      return log(s, seat, `traded ${cost} ${a.give} for ${a.count} ${a.want}`);
    }
    case 'PROPOSE_TRADE': return openOffer(s, seat, a.give, a.want);
    case 'RESPOND_TRADE': return respondTrade(s, seat, a.offerId, a.response === 'ACCEPT');
    case 'COUNTER_TRADE':
      need(s.offer?.id === a.offerId, 'OFFER_EXPIRED', 'That offer is no longer open.');
      need(s.offer.to === seat, 'NOT_YOUR_OFFER', 'That offer is not addressed to you.');
      return openOffer(s, seat, a.give, a.want);
    case 'CANCEL_TRADE':
      need(s.offer?.from === seat, 'NOT_YOUR_OFFER', 'You have no open offer.');
      s.offer = null;
      return log(s, seat, 'withdrew the trade');

    case 'SPEND_TRADE_TOKEN':
      need(!s.tokenSpentThisTurn, 'TOKEN_LIMIT', 'Only one trade token may be spent per turn.');
      need(p.tokens > 0, 'NO_TOKENS', 'You have no trade tokens.');
      if (a.use === 'BARTER') barter(s, seat, a.cards);
      else {
        const home = desertId(s);
        need(s.robber !== home, 'ROBBER_HOME', 'The robber is already in the desert.');
        s.robber = home;
        log(s, seat, 'banished the robber to the desert');
      }
      p.tokens--;
      p.stats.tokensSpent++;
      s.tokenSpentThisTurn = true;
      return;
    case 'END_TURN': return endTurn(s);
  }
}

function playCard(s: MasterGameState, seat: Seat, type: Exclude<DevCardType, 'VP'>) {
  const p = s.players[seat];
  need(p.devCards.some((c) => c.type === type), 'NO_CARD', 'You do not hold that card.');
  need(!s.turnDevCardPlayed, 'ONE_CARD_PER_TURN', 'You already played a development card this turn.');
  const i = p.devCards.findIndex((c) => c.type === type && playableCard(s, c));
  need(i >= 0, 'CARD_NOT_READY', s.phase === 'PRE_ROLL' && type !== 'KNIGHT'
    ? 'Only a Knight may be played before rolling.' : 'Cards cannot be played on the turn they were bought.');
  if (type === 'ROAD_BUILDING') {
    // Checked before the card leaves the hand, so a useless play costs nothing.
    s.freeRoads = freeRoadAllowance(s, seat);
    need(s.freeRoads > 0, 'NO_ROAD_POSSIBLE', 'You have nowhere to build a road, so the card stays in your hand.');
  }
  p.devCards.splice(i, 1);
  s.turnDevCardPlayed = true;
  log(s, seat, `played ${CARD_NAME[type]}`);
  if (type === 'KNIGHT') {
    p.knightsPlayed++;
    updateLargestArmy(s, seat);
    startRobber(s, s.phase);
  } else {
    s.phase = type === 'ROAD_BUILDING' ? 'ROAD_BUILDING_FREE'
      : type === 'YEAR_OF_PLENTY' ? 'YEAR_OF_PLENTY_PICK' : 'MONOPOLY_PICK';
  }
}

// ---------------------------------------------------------------- server-raised events

export function reduceSystem(prev: MasterGameState, a: SystemAction): MasterGameState {
  need(prev.phase !== 'GAME_OVER', 'GAME_OVER', 'The match is over.');
  const s = structuredClone(prev);
  if (a.type === 'FORFEIT') finish(s, a.winner, 'FORFEIT');
  else timeout(s);
  return s;
}

/** Turn timer expiry: resolve whatever is compulsory at random, roll if needed, pass the turn. */
function timeout(s: MasterGameState) {
  const seat = s.turn;
  log(s, seat, 'ran out of time');
  s.offer = null;
  if (s.phase === 'SETUP_DRAFT') {
    while (s.phase === 'SETUP_DRAFT' && s.turn === seat) {
      const kind = currentSetupStep(s).kind;
      placeSetup(s, kind, pick(s.rng, legalSetupTargets(s)));
      // In the middle of the snake one player drafts twice; stop after a single draft.
      if (kind === 'ROAD' && s.setupSteps[s.setupIndex]?.owner === seat) break;
    }
    return;
  }
  for (;;) {
    switch (s.phase) {
      case 'PRE_ROLL': rollDice(s); break;
      case 'DISCARD_PENDING':
        for (const p of [...s.pendingDiscards]) {
          const cards = shuffle(s.rng, RESOURCES.flatMap((r) => Array<Resource>(s.players[p].resources[r]).fill(r)));
          const drop: Partial<Hand> = {};
          for (const r of cards.slice(0, Math.floor(cards.length / 2))) drop[r] = (drop[r] ?? 0) + 1;
          discard(s, p, drop);
        }
        break;
      case 'ROBBER_PLACEMENT': moveRobber(s, seat, pick(s.rng, legalRobberHexes(s))); break;
      case 'NEUTRAL_PLACEMENT': {
        const kind = s.neutralNeed!;
        const faction = pick(s.rng, FACTIONS.filter((f) => neutralTargets(s, kind, f).length));
        const target = pick(s.rng, neutralTargets(s, kind, faction));
        if (kind === 'ROAD') placeRoad(s, target, faction); else placeBuilding(s, target, faction);
        s.neutralNeed = null;
        s.phase = s.returnPhase;
        break;
      }
      default: endTurn(s); checkVictory(s); return; // main turn, or an unfinished optional pick
    }
    checkVictory(s);
    if (s.winner !== null) return;
  }
}
