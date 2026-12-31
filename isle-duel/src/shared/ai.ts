/**
 * The computer opponent. It is given a GameView, the same sanitized picture a human in its
 * seat would receive, so it cannot see hidden cards, the deck or coming dice.
 *
 * Each turn it lists goals (a city here, a settlement there, a longer road, a card), rates
 * each as value discounted by the time it needs, and takes the next step of the best one.
 */
import { geometry } from './hex';
import { pick, randInt, shuffle, type RngState } from './rng';
import {
  COSTS, calculateLongestRoad, covers, currentSetupStep, desertId, emptyHand, handSize, legalCities,
  legalRoads, legalRobberHexes, legalSetupTargets, neutralTargets, other,
  playableCard, respectsDistanceRule, tradeRatios,
} from './rules';
import { FACTIONS, RESOURCES, type Action, type GameView, type Hand, type Owner, type Resource, type Seat } from './types';

export const AI_LEVELS = ['EASY', 'MEDIUM', 'HARD'] as const;
export type AiLevel = (typeof AI_LEVELS)[number];

interface Skill {
  /** Relative wobble added to every judgement. */
  noise: number;
  /** Chance per decision of missing the best build and simply ending the turn. */
  lapse: number;
  /** Uses trade tokens, blocks with neutral pieces, races for the bonus titles, offers trades. */
  cunning: boolean;
}
const SKILL: Record<AiLevel, Skill> = {
  EASY: { noise: 0.9, lapse: 0.35, cunning: false },
  MEDIUM: { noise: 0.35, lapse: 0.08, cunning: false },
  HARD: { noise: 0.03, lapse: 0, cunning: true },
};

const pips = (n: number | null) => (n ? 6 - Math.abs(7 - n) : 0);
/** How much a card of each kind helps over a whole match. */
const WEIGHT: Hand = { wood: 1, brick: 1, sheep: 0.85, wheat: 1.2, ore: 1.15 };
const DISCOUNT = 0.86;

type Goal = { value: number; cost: Partial<Hand>; step: Action | null; stepCost: Partial<Hand> };

const plus = (a: Partial<Hand>, b: Partial<Hand>, n = 1): Partial<Hand> =>
  Object.fromEntries(RESOURCES.map((r) => [r, (a[r] ?? 0) + n * (b[r] ?? 0)]));
const missing = (have: Hand, need: Partial<Hand>): Partial<Hand> =>
  Object.fromEntries(RESOURCES.map((r) => [r, Math.max(0, (need[r] ?? 0) - have[r])]));

/** Expected pips per roll of the dice, by resource. */
function income(g: GameView, seat: Seat, ignoreRobber = false): Hand {
  const geo = geometry(g.board.mode);
  const out = emptyHand();
  for (const h of g.board.hexes) {
    if (h.resource === 'desert' || (!ignoreRobber && h.id === g.robber)) continue;
    for (const v of geo.hexes[h.id].vertexIds) {
      const b = g.buildings[v];
      if (b?.owner === seat) out[h.resource] += pips(h.roll) * (b.type === 'CITY' ? 2 : 1);
    }
  }
  return out;
}

/** Worth of a corner to a player with the given income. */
function cornerValue(g: GameView, v: string, have: Hand): number {
  const geo = geometry(g.board.mode);
  let score = 0;
  const local = emptyHand();
  for (const id of geo.vertices[v].hexIds) {
    const h = g.board.hexes.find((x) => x.id === id)!;
    if (h.resource !== 'desert') local[h.resource] += pips(h.roll);
  }
  for (const r of RESOURCES) {
    if (!local[r]) continue;
    // The first source of a resource matters far more than the third.
    score += local[r] * WEIGHT[r] * (have[r] === 0 ? 1.45 : have[r] < 4 ? 1.1 : 0.85);
  }
  const port = g.board.ports.find((p) => geo.edges[p.edgeId].vertexIds.includes(v));
  if (port) score += port.type === 'any' ? 1.2 : 0.4 + 0.25 * (have[port.type] + local[port.type]);
  return score;
}

/** Turns until a cost is affordable, counting bank trades of whatever else comes in. */
function eta(g: GameView, hand: Hand, rate: Hand, cost: Partial<Hand>): number {
  const lack = missing(hand, cost);
  if (!handSize(lack)) return 0;
  const ratio = tradeRatios(g, g.you);
  const spare = RESOURCES.reduce((n, r) => n + Math.max(0, hand[r] - (cost[r] ?? 0)) / ratio[r], 0);
  const flow = RESOURCES.reduce((n, r) => n + (cost[r] ? 0.4 : 1) * rate[r] / ratio[r], 0) / 36;
  let turns = 0; let short = 0;
  for (const r of RESOURCES) {
    if (!lack[r]) continue;
    turns = Math.max(turns, lack[r]! / ((2 * rate[r]) / 36 + 2 * flow * 0.6 + 0.02));
    short += lack[r]!;
  }
  return Math.max(0.5, turns * Math.max(0.15, 1 - spare / Math.max(short, 1)));
}

/** Free corners reachable within three more roads: distance and the first road to build. */
function reachable(g: GameView, owner: Owner, limit = 3): Map<string, { roads: number; first: string | null }> {
  const geo = geometry(g.board.mode);
  const out = new Map<string, { roads: number; first: string | null }>();
  const open = (v: string) => !g.buildings[v] || g.buildings[v].owner === owner;
  let edge: { v: string; first: string | null }[] = [];
  for (const [e, o] of Object.entries(g.roads)) if (o === owner) for (const v of geo.edges[e].vertexIds) edge.push({ v, first: null });
  const seen = new Set<string>();
  for (let d = 0; d <= limit && edge.length; d++) {
    const next: typeof edge = [];
    for (const { v, first } of edge) {
      if (seen.has(v)) continue;
      seen.add(v);
      if (respectsDistanceRule(g, v)) out.set(v, { roads: d, first });
      if (!open(v)) continue;
      for (const e of geo.vertices[v].neighborEdgeIds) {
        if (g.roads[e] !== undefined) continue;
        const to = geo.edges[e].vertexIds.find((x) => x !== v)!;
        if (!seen.has(to)) next.push({ v: to, first: first ?? e });
      }
    }
    edge = next;
  }
  return out;
}

/** The legal road that lengthens the longest route most; ties are left to chance. */
function lengthen(g: GameView, seat: Seat, rng: RngState): { edge: string; length: number } | null {
  let best: { edge: string; length: number } | null = null;
  for (const e of shuffle(rng, legalRoads(g, seat))) {
    const length = calculateLongestRoad({ ...g, roads: { ...g.roads, [e]: seat } }, seat);
    if (!best || length > best.length) best = { edge: e, length };
  }
  return best;
}

export function decide(g: GameView, level: AiLevel, rng: RngState): Action {
  const skill = SKILL[level];
  const me = g.you; const foe = other(me);
  const p = g.players[me]; const q = g.players[foe];
  const hand = p.resources!;
  const geo = geometry(g.board.mode);
  const fuzz = (x: number) => x * (1 + skill.noise * (randInt(rng, 2001) / 1000 - 1));
  const best = <T,>(list: readonly T[], score: (x: T) => number): T => {
    const scored = shuffle(rng, list).map((x) => [x, fuzz(score(x))] as const);
    return scored.reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  };
  const rate = income(g, me, true);
  const foeRate = income(g, foe, true);
  const points = p.totalVp!;
  const toWin = g.settings.targetVp - points;

  // -------------------------------------------------------- goals

  const goals = (): Goal[] => {
    const out: Goal[] = [];
    // Production is worth more the longer there is left to enjoy it.
    const growth = 0.05 * Math.min(1, Math.max(0.15, (toWin - 1) / 7));
    if (p.citiesLeft) for (const v of legalCities(g, me)) {
      out.push({ value: 1 + growth * cornerValue(g, v, rate), cost: COSTS.CITY, stepCost: COSTS.CITY, step: { type: 'BUILD_CITY', vertexId: v } });
    }
    if (p.settlementsLeft) for (const [v, { roads, first }] of reachable(g, me)) {
      if (roads > p.roadsLeft) continue;
      const cost = plus(COSTS.SETTLEMENT, COSTS.ROAD, roads);
      // Far plans may be blocked before they are finished.
      out.push({
        value: (1 + growth * cornerValue(g, v, rate) * 1.2) * 0.93 ** roads, cost,
        stepCost: roads ? COSTS.ROAD : COSTS.SETTLEMENT,
        step: roads ? { type: 'BUILD_ROAD', edgeId: first! } : { type: 'BUILD_SETTLEMENT', vertexId: v },
      });
    }
    if (skill.cunning && g.longestRoad !== me && p.roadsLeft) {
      const goal = Math.max(5, q.roadLength + 1);
      const step = goal - p.roadLength <= 4 ? lengthen(g, me, rng) : null;
      const need = goal - p.roadLength;
      if (step && step.length > p.roadLength && need <= p.roadsLeft) {
        out.push({
          value: (g.longestRoad === foe ? 3 : 2) * 0.88 ** need, cost: plus({}, COSTS.ROAD, need),
          stepCost: COSTS.ROAD, step: { type: 'BUILD_ROAD', edgeId: step.edge },
        });
      }
    }
    if (g.devDeckRemaining) {
      const army = g.largestArmy === me ? 0.1 : q.knightsPlayed - p.knightsPlayed > 2 ? 0.12 : 0.34;
      out.push({ value: 0.42 + (skill.cunning ? army : 0.15) + (toWin <= 2 ? 0.25 : 0), cost: COSTS.DEV_CARD, stepCost: COSTS.DEV_CARD, step: { type: 'BUY_DEV_CARD' } });
    }
    return out;
  };
  const ranked = () => goals()
    .map((x) => ({ ...x, eta: eta(g, hand, rate, x.cost) }))
    .map((x) => ({ ...x, score: fuzz(x.value * DISCOUNT ** x.eta) }))
    .sort((a, b) => b.score - a.score);

  // -------------------------------------------------------- compulsory choices

  switch (g.phase) {
    case 'SETUP_DRAFT': {
      const step = currentSetupStep(g);
      const spots = legalSetupTargets(g);
      if (step.kind === 'SETTLEMENT') {
        if (step.owner === me) return { type: 'PLACE_SETUP_SETTLEMENT', vertexId: best(spots, (v) => cornerValue(g, v, rate)) };
        // Neutral pieces: take away the best corner still open.
        return { type: 'PLACE_SETUP_SETTLEMENT', vertexId: skill.cunning ? best(spots, (v) => cornerValue(g, v, foeRate)) : pick(rng, spots) };
      }
      const outlook = (e: string) => {
        const far = geo.edges[e].vertexIds.find((v) => v !== g.lastSetupVertex)!;
        return 0.1 + Math.max(0, ...geo.vertices[far].neighborVertexIds.filter((v) => respectsDistanceRule(g, v)).map((v) => cornerValue(g, v, rate)));
      };
      return { type: 'PLACE_SETUP_ROAD', edgeId: step.owner === me ? best(spots, outlook) : pick(rng, spots) };
    }
    case 'DISCARD_PENDING': {
      const plan = ranked()[0]?.cost ?? {};
      const keep = { ...hand };
      const drop: Partial<Hand> = {};
      for (let n = Math.floor(handSize(hand) / 2); n > 0; n--) {
        // Give up whatever is held furthest beyond the plan.
        const r = best(RESOURCES.filter((x) => keep[x] > 0), (x) => 50 + 10 * (keep[x] - (plan[x] ?? 0)) - 3 * WEIGHT[x] + (rate[x] > 4 ? 2 : 0));
        keep[r]--; drop[r] = (drop[r] ?? 0) + 1;
      }
      return { type: 'SUBMIT_DISCARD', cards: drop };
    }
    case 'ROBBER_PLACEMENT':
      return { type: 'MOVE_ROBBER', hexId: best(legalRobberHexes(g), (h) => robberScore(h)) };
    case 'NEUTRAL_PLACEMENT': {
      const kind = g.neutralNeed!;
      const all = FACTIONS.flatMap((faction) => neutralTargets(g, kind, faction).map((targetId) => ({ faction, targetId })));
      const choice = skill.cunning ? best(all, ({ targetId }) => 100 + blockScore(kind, targetId)) : pick(rng, all);
      return { type: 'PLACE_NEUTRAL_PIECE', ...choice };
    }
    case 'ROAD_BUILDING_FREE': return { type: 'PLACE_FREE_ROAD', edgeId: roadChoice() };
    case 'YEAR_OF_PLENTY_PICK': {
      const want = ranked()[0]?.cost ?? {};
      const lack = missing(hand, want);
      const list = RESOURCES.flatMap((r) => Array<Resource>(lack[r]!).fill(r));
      while (list.length < 2) list.push(best(RESOURCES, (r) => 10 - rate[r]));
      return { type: 'SELECT_RESOURCES', resources: [list[0], list[1]] };
    }
    case 'MONOPOLY_PICK': return { type: 'SELECT_RESOURCE_TYPE', resource: monopolyPick().r };
  }

  function robberScore(h: string): number {
    const roll = pips(g.board.hexes.find((x) => x.id === h)!.roll);
    let score = 20;
    let hit = false;
    for (const v of geo.hexes[h].vertexIds) {
      const b = g.buildings[v];
      if (!b) continue;
      const n = (b.type === 'CITY' ? 2 : 1) * roll;
      if (b.owner === foe) { score += n; hit = true; } else if (b.owner === me) score -= 1.6 * n;
    }
    return score + (hit && q.resourceCount ? 3 : 0);
  }

  /** How much a neutral piece here hurts the opponent more than it hurts us. */
  function blockScore(kind: 'ROAD' | 'SETTLEMENT', id: string): number {
    const after: GameView = kind === 'ROAD'
      ? { ...g, roads: { ...g.roads, [id]: 'NA' } }
      : { ...g, buildings: { ...g.buildings, [id]: { type: 'SETTLEMENT', owner: 'NA' } } };
    const prospects = (view: GameView, seat: Seat, r: Hand) => {
      const list = [...reachable(view, seat)].map(([v, { roads }]) => cornerValue(view, v, r) * 0.6 ** roads).sort((a, b) => b - a);
      return (list[0] ?? 0) + 0.5 * (list[1] ?? 0) + (legalRoads(view, seat).length ? 1 : -6);
    };
    const harm = (seat: Seat, r: Hand) => prospects(g, seat, r) - prospects(after, seat, r)
      + (g.players[seat].roadLength - (kind === 'SETTLEMENT' ? calculateLongestRoad(after, seat) : g.players[seat].roadLength)) * 2;
    return harm(foe, foeRate) - 1.3 * harm(me, rate);
  }

  function roadChoice(): string {
    const legal = legalRoads(g, me);
    const plan = [...reachable(g, me)].filter(([, x]) => x.first && legal.includes(x.first));
    const long = skill.cunning ? lengthen(g, me, rng) : null;
    if (long && g.longestRoad !== me && long.length >= Math.max(5, q.roadLength + 1)) return long.edge;
    if (plan.length && p.settlementsLeft) return best(plan, ([v, x]) => cornerValue(g, v, rate) * 0.7 ** x.roads)[1].first!;
    return long?.edge ?? pick(rng, legal);
  }

  /** Best resource to call, judged from the opponent's visible production and hand size. */
  function monopolyPick(): { r: Resource; expect: number } {
    const total = handSize(foeRate) || 1;
    const guess = (r: Resource) => (q.resourceCount * foeRate[r]) / total;
    const r = best(RESOURCES, (x) => 0.1 + guess(x) * (1 + (hand[x] ? 0 : 0.2)));
    return { r, expect: guess(r) };
  }

  // -------------------------------------------------------- answering a trade

  if (g.offer?.to === me) {
    const o = g.offer;
    const after = Object.fromEntries(RESOURCES.map((r) => [r, hand[r] - (o.want[r] ?? 0) + (o.give[r] ?? 0)])) as Hand;
    const worth = (h: Hand) => Math.max(0, ...goals().map((x) => x.value * DISCOUNT ** eta(g, h, rate, x.cost)));
    const generous = handSize(o.give) - handSize(o.want);
    // Anything that helps the only rival has to help us clearly more.
    const good = covers(hand, o.want) && q.visibleVp < g.settings.targetVp - 2
      && fuzz(worth(after)) > worth(hand) * 1.08 - generous * 0.1;
    return { type: 'RESPOND_TRADE', offerId: o.id, response: good ? 'ACCEPT' : 'REJECT' };
  }

  // -------------------------------------------------------- cards

  const ready = (t: string) => p.devCards!.some((c) => c.type === t && playableCard(g, c));
  const robbed = geo.hexes[g.robber].vertexIds.some((v) => g.buildings[v]?.owner === me) && g.robber !== desertId(g);
  if (ready('KNIGHT')) {
    const title = g.largestArmy !== me && p.knightsPlayed + 1 >= 3 && p.knightsPlayed + 1 > q.knightsPlayed;
    if (robbed || title || (g.phase === 'MAIN_TURN' && q.resourceCount > 0)) return { type: 'PLAY_DEV_CARD', card: 'KNIGHT' };
  }
  if (g.phase === 'PRE_ROLL') return { type: 'ROLL_DICE' };

  if (ready('ROAD_BUILDING') && p.roadsLeft && legalRoads(g, me).length) return { type: 'PLAY_DEV_CARD', card: 'ROAD_BUILDING' };
  if (ready('MONOPOLY') && (level === 'EASY' ? q.resourceCount > 0 : monopolyPick().expect >= 2)) return { type: 'PLAY_DEV_CARD', card: 'MONOPOLY' };
  const list = ranked();
  if (ready('YEAR_OF_PLENTY') && list[0] && handSize(missing(hand, list[0].stepCost)) <= 2 && !covers(hand, list[0].stepCost)) {
    return { type: 'PLAY_DEV_CARD', card: 'YEAR_OF_PLENTY' };
  }

  // -------------------------------------------------------- building and trading

  if (randInt(rng, 1000) < skill.lapse * 1000) return { type: 'END_TURN' };
  const top = list[0];
  if (top) {
    if (covers(hand, top.stepCost)) return top.step!;
    const ratio = tradeRatios(g, me);
    const lack = missing(hand, top.stepCost);
    const short = handSize(lack);
    const spare = (r: Resource) => hand[r] - (top.stepCost[r] ?? 0);
    const swaps = RESOURCES.reduce((n, r) => n + Math.max(0, Math.floor(spare(r) / ratio[r])), 0);
    const crowded = handSize(hand) > 7;
    if (short && (swaps >= short || (crowded && swaps > 0))) {
      const give = best(RESOURCES.filter((r) => spare(r) >= ratio[r]), (r) => 10 + spare(r) - ratio[r]);
      const want = RESOURCES.find((r) => lack[r])!;
      return { type: 'BANK_TRADE', give, want, count: 1 };
    }
    if (skill.cunning) {
      const junk: Partial<Hand> = {};
      const n = Math.min(2, q.resourceCount);
      for (const r of [...RESOURCES].sort((a, b) => spare(b) - spare(a))) {
        while (handSize(junk) < n && spare(r) - (junk[r] ?? 0) > 0) junk[r] = (junk[r] ?? 0) + 1;
      }
      const blocked = robbed ? handSize(income(g, me, true)) - handSize(income(g, me)) : 0;
      if (p.tokens && !g.tokenSpentThisTurn) {
        if (blocked >= 4) return { type: 'SPEND_TRADE_TOKEN', use: 'BANISH_ROBBER' };
        if (n && handSize(junk) === n && short <= 2) return { type: 'SPEND_TRADE_TOKEN', use: 'BARTER', cards: junk };
      }
      // Ask once per turn for the one card that completes the plan.
      const asked = g.log.some((e) => e.turn === g.turnNumber && e.seat === me && e.text.startsWith('offers'));
      const extra = RESOURCES.filter((r) => spare(r) >= 1 && !lack[r]);
      if (short === 1 && !asked && extra.length && q.resourceCount && g.turnNumber % 3 === 0) {
        return { type: 'PROPOSE_TRADE', give: { [best(extra, (r) => 10 + spare(r))]: 1 }, want: { [RESOURCES.find((r) => lack[r])!]: 1 } };
      }
    }
    // Do something else useful with cards the plan does not need, or before a 7 takes them.
    const aside = list.slice(1).find((x) => covers(hand, x.stepCost)
      && (crowded || (x.score > top.score * 0.45 && RESOURCES.every((r) => !x.stepCost[r] || !top.cost[r] || hand[r] - x.stepCost[r]! >= top.cost[r]!))));
    if (aside) return aside.step!;
  }
  return { type: 'END_TURN' };
}
