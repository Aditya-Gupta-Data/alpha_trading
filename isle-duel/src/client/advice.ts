import { decide } from '../shared/ai';
import { CARD_NAME } from '../shared/engine';
import { describeHand, tradeRatios } from '../shared/rules';
import type { Action, GameView } from '../shared/types';

export interface Advice { action: Action; head: string; sub: string; button: string }

/** What the Hard computer player would do with exactly the cards this player can see. */
export function advise(g: GameView): Advice | null {
  let action: Action;
  // A fixed seed keeps the advice steady while the player thinks.
  try { action = decide(g, 'HARD', { seed: '5'.repeat(64), counter: g.turnNumber * 4096 }); } catch { return null; }
  const say = (head: string, sub: string, button: string): Advice => ({ action, head, sub, button });
  switch (action.type) {
    case 'BUILD_CITY': return say('You can build a city', 'Pays double, plus 1 point.', 'Build city');
    case 'BUILD_SETTLEMENT': return say('You can build a settlement', '1 point, and it pays cards.', 'Build settlement');
    case 'BUILD_ROAD': return say('You can build a road', 'Opens the way to a new spot.', 'Build road');
    case 'BUY_DEV_CARD': return say('You can buy a card', 'A Knight, a bonus or a point.', 'Buy card');
    case 'PLAY_DEV_CARD': return say(`Play your ${CARD_NAME[action.card]}`, 'Now is a good time to use it.', 'Open cards');
    case 'BANK_TRADE': return say(`Trade ${tradeRatios(g, g.you)[action.give] * action.count} ${action.give} for ${action.count} ${action.want}`, 'It brings your next build closer.', 'Open trade');
    case 'PROPOSE_TRADE': return say(`Ask for ${describeHand(action.want)}`, 'The one card you need.', 'Open trade');
    case 'SPEND_TRADE_TOKEN': return action.use === 'BARTER'
      ? say('Swap spare cards with a token', 'You may draw what you need.', 'Open trade')
      : say('Send the robber away', 'A token frees your blocked hex.', 'Open trade');
    case 'END_TURN': return say('Nothing better to do', 'Save up for your next build.', 'End turn');
    default: return say('', '', '');
  }
}

/** The map spot an action points at, if any. */
export function spotOf(a: Action | undefined): string | null {
  if (!a) return null;
  if ('vertexId' in a) return a.vertexId;
  if ('edgeId' in a) return a.edgeId;
  if ('hexId' in a) return a.hexId;
  return 'targetId' in a ? a.targetId : null;
}
