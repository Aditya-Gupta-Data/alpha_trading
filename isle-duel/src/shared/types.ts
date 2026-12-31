export const RESOURCES = ['wood', 'brick', 'sheep', 'wheat', 'ore'] as const;
export type Resource = (typeof RESOURCES)[number];
export type Hand = Record<Resource, number>;

export type Seat = 0 | 1;
export type Faction = 'NA' | 'NB';
export type Owner = Seat | Faction;
export const FACTIONS: Faction[] = ['NA', 'NB'];

export type DevCardType = 'KNIGHT' | 'VP' | 'ROAD_BUILDING' | 'YEAR_OF_PLENTY' | 'MONOPOLY';
export interface DevCard { type: DevCardType; boughtOnTurn: number }

export type Mode = 'STANDARD' | 'COMPACT';
export interface Settings {
  mode: Mode;
  dice: 'CLASSIC' | 'BALANCED';
  friendlyRobber: boolean;
  targetVp: 10 | 12;
  /** Seconds per turn; 0 = casual, no timer. */
  turnTimer: 0 | 90 | 120;
  /** Old rule with two extra blocking colours. New matches never use it; matches saved with it still finish. */
  neutrals?: boolean;
}
export const DEFAULT_SETTINGS: Settings = {
  mode: 'STANDARD', dice: 'CLASSIC', friendlyRobber: false, targetVp: 10, turnTimer: 0,
};

export interface HexTile {
  id: string; q: number; r: number; s: number;
  resource: Resource | 'desert';
  roll: number | null;
}
export type PortType = Resource | 'any';
export interface Port { edgeId: string; type: PortType }
export interface Board { mode: Mode; hexes: HexTile[]; ports: Port[] }

export interface Building { type: 'SETTLEMENT' | 'CITY'; owner: Owner }

export type Phase =
  | 'SETUP_DRAFT' | 'PRE_ROLL' | 'DISCARD_PENDING' | 'ROBBER_PLACEMENT' | 'MAIN_TURN'
  | 'ROAD_BUILDING_FREE' | 'YEAR_OF_PLENTY_PICK' | 'MONOPOLY_PICK' | 'NEUTRAL_PLACEMENT' | 'GAME_OVER';

export interface SetupStep { seat: Seat; kind: 'SETTLEMENT' | 'ROAD'; owner: Owner; round: 1 | 2 }

export interface TradeOffer {
  id: number; from: Seat; to: Seat;
  give: Partial<Hand>; want: Partial<Hand>;
}

export interface LogEntry {
  id: number; turn: number; seat: Seat | null; text: string;
  /** Extra detail that only one seat may read. Resolved by the sanitizer. */
  secret?: { seat: Seat; text: string };
}

export interface PlayerStats {
  produced: number; blocked: number; discarded: number; stolen: number;
  bankTrades: number; playerTrades: number; tokensSpent: number;
}

export interface PlayerState {
  resources: Hand;
  devCards: DevCard[];
  tokens: number;
  knightsPlayed: number;
  roadsLeft: number; settlementsLeft: number; citiesLeft: number;
  roadLength: number;
  stats: PlayerStats;
}

/** Everything about the match that both players may see. */
export interface PublicState {
  settings: Settings;
  board: Board;
  buildings: Record<string, Building>;
  roads: Record<string, Owner>;
  robber: string;
  phase: Phase;
  turn: Seat;
  turnNumber: number;
  firstSeat: Seat;
  setupSteps: SetupStep[];
  setupIndex: number;
  lastSetupVertex: string | null;
  pendingDiscards: Seat[];
  turnDevCardPlayed: boolean;
  tokenSpentThisTurn: boolean;
  freeRoads: number;
  neutralNeed: 'SETTLEMENT' | 'ROAD' | null;
  offer: TradeOffer | null;
  longestRoad: Seat | null;
  largestArmy: Seat | null;
  lastRoll: { dice: [number, number]; sum: number; turn: number } | null;
  diceCounts: number[];
  winner: Seat | null;
  winReason: 'POINTS' | 'FORFEIT' | null;
}

export interface MasterGameState extends PublicState {
  players: [PlayerState, PlayerState];
  devDeck: DevCardType[];
  eventDeck: number[] | null;
  rng: { seed: string; counter: number };
  returnPhase: Phase;
  offerSeq: number;
  log: LogEntry[];
  logSeq: number;
}

export interface PlayerView {
  resourceCount: number; devCardCount: number;
  tokens: number; knightsPlayed: number;
  roadsLeft: number; settlementsLeft: number; citiesLeft: number;
  roadLength: number; visibleVp: number;
  stats: PlayerStats;
  /** Present only for the viewer, or for both once the match has ended. */
  resources?: Hand; devCards?: DevCard[]; totalVp?: number;
}

export interface GameView extends PublicState {
  you: Seat;
  players: [PlayerView, PlayerView];
  devDeckRemaining: number;
  eventDeckRemaining: number | null;
  log: { id: number; turn: number; seat: Seat | null; text: string }[];
}

export type Action =
  | { type: 'PLACE_SETUP_SETTLEMENT'; vertexId: string }
  | { type: 'PLACE_SETUP_ROAD'; edgeId: string }
  | { type: 'ROLL_DICE' }
  | { type: 'SUBMIT_DISCARD'; cards: Partial<Hand> }
  | { type: 'MOVE_ROBBER'; hexId: string }
  | { type: 'BUILD_ROAD'; edgeId: string }
  | { type: 'BUILD_SETTLEMENT'; vertexId: string }
  | { type: 'BUILD_CITY'; vertexId: string }
  | { type: 'BUY_DEV_CARD' }
  | { type: 'PLAY_DEV_CARD'; card: Exclude<DevCardType, 'VP'> }
  | { type: 'DISCARD_KNIGHT' }
  | { type: 'PLACE_FREE_ROAD'; edgeId: string }
  | { type: 'SELECT_RESOURCES'; resources: [Resource, Resource] }
  | { type: 'SELECT_RESOURCE_TYPE'; resource: Resource }
  | { type: 'PLACE_NEUTRAL_PIECE'; faction: Faction; targetId: string }
  | { type: 'BANK_TRADE'; give: Resource; want: Resource; count: number }
  | { type: 'PROPOSE_TRADE'; give: Partial<Hand>; want: Partial<Hand> }
  | { type: 'RESPOND_TRADE'; offerId: number; response: 'ACCEPT' | 'REJECT' }
  | { type: 'COUNTER_TRADE'; offerId: number; give: Partial<Hand>; want: Partial<Hand> }
  | { type: 'CANCEL_TRADE' }
  | { type: 'SPEND_TRADE_TOKEN'; use: 'BARTER'; cards: Partial<Hand> }
  | { type: 'SPEND_TRADE_TOKEN'; use: 'BANISH_ROBBER' }
  | { type: 'END_TURN' };

/** Raised by the server itself, never accepted from a client. */
export type SystemAction = { type: 'TIMEOUT' } | { type: 'FORFEIT'; winner: Seat };

export class RuleError extends Error {
  constructor(public code: string, message: string) { super(message); }
}
