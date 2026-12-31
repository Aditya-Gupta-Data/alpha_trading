/** Wire contract shared by server and browser (PRD section 4.4). */
import { AI_LEVELS, type AiLevel } from './ai';
import {
  FACTIONS, RESOURCES, RuleError,
  type Action, type GameView, type Hand, type Resource, type Seat, type Settings, type TradeOffer,
} from './types';

/** Letters and digits without the look-alikes 0, O, 1, I and L. */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_RE = new RegExp(`^[${CODE_ALPHABET}]{6}$`);
export const TOKEN_RE = /^[0-9a-f]{64}$/;
export const NAME_MAX = 20;
export const GRACE_SECONDS = 60;
export const CLAIM_AFTER_SECONDS = 180;

export type SeatView = {
  name: string; ready: boolean; connected: boolean; disconnectedForMs: number; wantsRematch: boolean;
  /** Difficulty when the seat is played by the computer. */
  bot: AiLevel | null;
} | null;
export interface RoomView {
  code: string; you: Seat; seats: [SeatView, SeatView]; settings: Settings;
  /** Milliseconds left on the turn timer when this was sent; null without a timer. */
  turnMsLeft: number | null;
  game: GameView | null;
}
export interface StateSync { stateVersion: number; sanitizedState: RoomView }
export interface ActionRejected { actionId: string | null; rejectionCode: string; message: string }
export interface PeerConnectionUpdate {
  peerId: Seat; status: 'CONNECTED' | 'DISCONNECTED'; graceSecondsRemaining: number;
}
export type JoinReply = { ok: true; roomCode: string } | { ok: false; code: string; message: string };

export interface ServerEvents {
  STATE_SYNC: (p: StateSync) => void;
  ACTION_REJECTED: (p: ActionRejected) => void;
  TRADE_OFFER_DISPATCH: (p: TradeOffer) => void;
  PEER_CONNECTION_UPDATE: (p: PeerConnectionUpdate) => void;
  NUDGE: () => void;
}

export type RoomCommand =
  | { type: 'TOGGLE_READY' } | { type: 'LEAVE_ROOM' } | { type: 'REQUEST_REMATCH' }
  | { type: 'EXIT_TO_LOBBY' } | { type: 'CLAIM_VICTORY' } | { type: 'NUDGE' }
  | { type: 'UPDATE_SETTINGS'; settings: Settings }
  | { type: 'ADD_BOT'; level: AiLevel } | { type: 'REMOVE_BOT' };
export const ROOM_COMMANDS = [
  'TOGGLE_READY', 'LEAVE_ROOM', 'REQUEST_REMATCH', 'EXIT_TO_LOBBY', 'CLAIM_VICTORY', 'NUDGE', 'UPDATE_SETTINGS',
  'ADD_BOT', 'REMOVE_BOT',
] as const;

const STRUCTURE = { BUILD_ROAD: 'ROAD', BUILD_SETTLEMENT: 'SETTLEMENT', BUILD_CITY: 'CITY' } as const;

/** Browser side: turn an engine action into its wire event. */
export function toIntent(a: Action): [event: string, payload: Record<string, unknown>] {
  switch (a.type) {
    case 'BUILD_ROAD': return ['INTENT_BUILD_STRUCTURE', { structureType: STRUCTURE[a.type], targetId: a.edgeId }];
    case 'BUILD_SETTLEMENT':
    case 'BUILD_CITY': return ['INTENT_BUILD_STRUCTURE', { structureType: STRUCTURE[a.type], targetId: a.vertexId }];
    case 'BANK_TRADE': return ['INTENT_TRADE_BANK', { giveResource: a.give, wantResource: a.want, count: a.count }];
    case 'PROPOSE_TRADE': return ['INTENT_PROPOSE_TRADE', { offerPayload: { give: a.give, want: a.want } }];
    case 'MOVE_ROBBER': return ['INTENT_MOVE_ROBBER', { targetHexId: a.hexId }];
    default: { const { type, ...rest } = a; return [`INTENT_${type}`, rest]; }
  }
}

type Raw = Record<string, unknown>;
const bad = (what: string): never => { throw new RuleError('BAD_PAYLOAD', `Malformed ${what}.`); };
const str = (v: unknown, what: string): string => (typeof v === 'string' && v.length <= 160 ? v : bad(what));
const int = (v: unknown, lo: number, hi: number, what: string): number =>
  (Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi ? (v as number) : bad(what));
const oneOf = <T>(v: unknown, list: readonly T[], what: string): T => (list.includes(v as T) ? (v as T) : bad(what));
const res = (v: unknown): Resource => oneOf(v, RESOURCES, 'resource');
const obj = (v: unknown, what: string): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : bad(what));
function cards(v: unknown): Partial<Hand> {
  const o = obj(v, 'cards');
  const out: Partial<Hand> = {};
  for (const k of Object.keys(o)) { const n = int(o[k], 0, 200, 'card count'); if (n) out[res(k)] = n; }
  return out;
}

export const INTENTS = [
  'INTENT_PLACE_SETUP_SETTLEMENT', 'INTENT_PLACE_SETUP_ROAD', 'INTENT_ROLL_DICE', 'INTENT_SUBMIT_DISCARD',
  'INTENT_MOVE_ROBBER', 'INTENT_BUILD_STRUCTURE', 'INTENT_BUY_DEV_CARD', 'INTENT_PLAY_DEV_CARD',
  'INTENT_DISCARD_KNIGHT', 'INTENT_PLACE_FREE_ROAD', 'INTENT_SELECT_RESOURCES', 'INTENT_SELECT_RESOURCE_TYPE',
  'INTENT_PLACE_NEUTRAL_PIECE', 'INTENT_TRADE_BANK', 'INTENT_PROPOSE_TRADE', 'INTENT_RESPOND_TRADE',
  'INTENT_COUNTER_TRADE', 'INTENT_CANCEL_TRADE', 'INTENT_SPEND_TRADE_TOKEN', 'INTENT_END_TURN',
] as const;
export type Intent = (typeof INTENTS)[number];

/** Server side: rebuild a well-formed action from untrusted input, field by field. */
export function parseIntent(event: Intent, p: Raw): Action {
  switch (event) {
    case 'INTENT_PLACE_SETUP_SETTLEMENT': return { type: 'PLACE_SETUP_SETTLEMENT', vertexId: str(p.vertexId, 'vertex') };
    case 'INTENT_PLACE_SETUP_ROAD': return { type: 'PLACE_SETUP_ROAD', edgeId: str(p.edgeId, 'edge') };
    case 'INTENT_ROLL_DICE': return { type: 'ROLL_DICE' };
    case 'INTENT_SUBMIT_DISCARD': return { type: 'SUBMIT_DISCARD', cards: cards(p.cards) };
    case 'INTENT_MOVE_ROBBER': return { type: 'MOVE_ROBBER', hexId: str(p.targetHexId, 'hex') };
    case 'INTENT_BUILD_STRUCTURE': {
      const id = str(p.targetId, 'target');
      const kind = oneOf(p.structureType, ['ROAD', 'SETTLEMENT', 'CITY'] as const, 'structure');
      return kind === 'ROAD' ? { type: 'BUILD_ROAD', edgeId: id }
        : { type: kind === 'CITY' ? 'BUILD_CITY' : 'BUILD_SETTLEMENT', vertexId: id };
    }
    case 'INTENT_BUY_DEV_CARD': return { type: 'BUY_DEV_CARD' };
    case 'INTENT_PLAY_DEV_CARD':
      return { type: 'PLAY_DEV_CARD', card: oneOf(p.card, ['KNIGHT', 'ROAD_BUILDING', 'YEAR_OF_PLENTY', 'MONOPOLY'] as const, 'card') };
    case 'INTENT_DISCARD_KNIGHT': return { type: 'DISCARD_KNIGHT' };
    case 'INTENT_PLACE_FREE_ROAD': return { type: 'PLACE_FREE_ROAD', edgeId: str(p.edgeId, 'edge') };
    case 'INTENT_SELECT_RESOURCES': {
      const r = p.resources;
      if (!Array.isArray(r) || r.length !== 2) return bad('resources');
      return { type: 'SELECT_RESOURCES', resources: [res(r[0]), res(r[1])] };
    }
    case 'INTENT_SELECT_RESOURCE_TYPE': return { type: 'SELECT_RESOURCE_TYPE', resource: res(p.resource) };
    case 'INTENT_PLACE_NEUTRAL_PIECE':
      return { type: 'PLACE_NEUTRAL_PIECE', faction: oneOf(p.faction, FACTIONS, 'faction'), targetId: str(p.targetId, 'target') };
    case 'INTENT_TRADE_BANK':
      return { type: 'BANK_TRADE', give: res(p.giveResource), want: res(p.wantResource), count: int(p.count, 1, 50, 'count') };
    case 'INTENT_PROPOSE_TRADE': {
      const o = obj(p.offerPayload, 'offer');
      return { type: 'PROPOSE_TRADE', give: cards(o.give), want: cards(o.want) };
    }
    case 'INTENT_RESPOND_TRADE':
      return { type: 'RESPOND_TRADE', offerId: int(p.offerId, 1, 1e9, 'offer'), response: oneOf(p.response, ['ACCEPT', 'REJECT'] as const, 'response') };
    case 'INTENT_COUNTER_TRADE':
      return { type: 'COUNTER_TRADE', offerId: int(p.offerId, 1, 1e9, 'offer'), give: cards(p.give), want: cards(p.want) };
    case 'INTENT_CANCEL_TRADE': return { type: 'CANCEL_TRADE' };
    case 'INTENT_SPEND_TRADE_TOKEN':
      return oneOf(p.use, ['BARTER', 'BANISH_ROBBER'] as const, 'token use') === 'BARTER'
        ? { type: 'SPEND_TRADE_TOKEN', use: 'BARTER', cards: cards(p.cards) }
        : { type: 'SPEND_TRADE_TOKEN', use: 'BANISH_ROBBER' };
    case 'INTENT_END_TURN': return { type: 'END_TURN' };
  }
}

export const parseLevel = (v: unknown): AiLevel => oneOf(v, AI_LEVELS, 'difficulty');

export function parseSettings(v: unknown): Settings {
  const o = obj(v, 'settings');
  return {
    mode: oneOf(o.mode, ['STANDARD', 'COMPACT'] as const, 'map'),
    dice: oneOf(o.dice, ['CLASSIC', 'BALANCED'] as const, 'dice'),
    friendlyRobber: oneOf(o.friendlyRobber, [true, false] as const, 'robber rule'),
    targetVp: oneOf(o.targetVp, [10, 12] as const, 'target'),
    turnTimer: oneOf(o.turnTimer, [0, 90, 120] as const, 'timer'),
  };
}

export function parseName(v: unknown): string {
  const s = typeof v === 'string' ? v.replace(/[\p{C}]/gu, '').replace(/\s+/g, ' ').trim() : '';
  return Array.from(s).slice(0, NAME_MAX).join('') || 'Guest';
}
