import { totalVp } from './engine';
import { handSize, visibleVp } from './rules';
import type { GameView, MasterGameState, PlayerView, Seat } from './types';

/**
 * The only route by which match state leaves the server. Fields are listed one by one on
 * purpose: anything new added to MasterGameState stays private until someone adds it here.
 */
export function sanitizeStateForPlayer(s: MasterGameState, you: Seat): GameView {
  const over = s.phase === 'GAME_OVER';
  const player = (seat: Seat): PlayerView => {
    const p = s.players[seat];
    const view: PlayerView = {
      resourceCount: handSize(p.resources), devCardCount: p.devCards.length,
      tokens: p.tokens, knightsPlayed: p.knightsPlayed,
      roadsLeft: p.roadsLeft, settlementsLeft: p.settlementsLeft, citiesLeft: p.citiesLeft,
      roadLength: p.roadLength, visibleVp: visibleVp(s, seat), stats: p.stats,
    };
    if (seat === you || over) {
      view.resources = p.resources; view.devCards = p.devCards; view.totalVp = totalVp(s, seat);
    }
    return view;
  };
  return {
    you,
    settings: s.settings, board: s.board, buildings: s.buildings, roads: s.roads, robber: s.robber,
    phase: s.phase, turn: s.turn, turnNumber: s.turnNumber, firstSeat: s.firstSeat,
    setupSteps: s.setupSteps, setupIndex: s.setupIndex, lastSetupVertex: s.lastSetupVertex,
    pendingDiscards: s.pendingDiscards, turnDevCardPlayed: s.turnDevCardPlayed,
    tokenSpentThisTurn: s.tokenSpentThisTurn, freeRoads: s.freeRoads, neutralNeed: s.neutralNeed,
    offer: s.offer, longestRoad: s.longestRoad, largestArmy: s.largestArmy, lastRoll: s.lastRoll,
    diceCounts: s.diceCounts, winner: s.winner, winReason: s.winReason,
    players: [player(0), player(1)],
    devDeckRemaining: s.devDeck.length,
    eventDeckRemaining: s.eventDeck ? s.eventDeck.length : null,
    log: s.log.map((e) => ({
      id: e.id, turn: e.turn, seat: e.seat, text: e.secret?.seat === you ? e.secret.text : e.text,
    })),
  };
}
