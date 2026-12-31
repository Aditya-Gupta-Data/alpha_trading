import { createHash, timingSafeEqual } from 'node:crypto';
import { decide, type AiLevel } from '../shared/ai';
import { createGame, reduce, reduceSystem } from '../shared/engine';
import { randomHex256 } from '../shared/rng';
import { sanitizeStateForPlayer } from '../shared/view';
import { isAwaited, other } from '../shared/rules';
import { CLAIM_AFTER_SECONDS, type RoomCommand, type RoomView, type SeatView } from '../shared/protocol';
import {
  RuleError, type Action, type MasterGameState, type Seat, type Settings, type SystemAction,
} from '../shared/types';
import type { Store } from './store';

interface SeatRecord { tokenHash: string; name: string; ready: boolean; bot?: AiLevel }
export interface RoomSnapshot {
  code: string; version: number; matchNo: number; settings: Settings;
  seats: [SeatRecord | null, SeatRecord | null];
  game: MasterGameState | null;
  rematch: [boolean, boolean];
  deadline: number | null;
  recentActionIds: string[];
}

const RECENT_IDS = 200;
/** After a restart, a turn that ran out while the server was down gets this long to resume. */
const RESUME_GRACE_MS = 30_000;
const NUDGE_EVERY_MS = 5_000;
/** The computer pauses before each move, so its turn can be followed. */
const BOT_PAUSE_MS = 900;
const BOT_NAME = 'Captain Marlow';

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const sameHash = (a: string, b: string) => timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));

export interface RoomHooks {
  /** Called after every committed change. */
  changed(room: Room): void;
}

/**
 * One private table for two. All methods are synchronous, and Node runs them one at a
 * time, so that alone is the per-room execution queue: intents can never interleave.
 */
export class Room {
  /** Live connection ids per seat. A phone switching networks briefly holds two. */
  readonly sockets: [Set<string>, Set<string>] = [new Set(), new Set()];
  private awaySince: [number, number] = [Date.now(), Date.now()];
  private timer: NodeJS.Timeout | null = null;
  private botTimer: NodeJS.Timeout | null = null;
  private lastNudge = 0;
  lastUsed = Date.now();

  private constructor(private s: RoomSnapshot, private store: Store, private hooks: RoomHooks) {}

  static create(code: string, settings: Settings, store: Store, hooks: RoomHooks): Room {
    return new Room({
      code, version: 1, matchNo: 0, settings, seats: [null, null], game: null,
      rematch: [false, false], deadline: null, recentActionIds: [],
    }, store, hooks);
  }

  static hydrate(snap: RoomSnapshot, store: Store, hooks: RoomHooks): Room {
    const room = new Room(snap, store, hooks);
    if (snap.deadline !== null) snap.deadline = Math.max(snap.deadline, Date.now() + RESUME_GRACE_MS);
    room.armTimer();
    room.armBot();
    return room;
  }

  get code() { return this.s.code; }
  get version() { return this.s.version; }
  get offer() { return this.s.game?.offer ?? null; }
  get empty() { return !this.sockets[0].size && !this.sockets[1].size; }
  get abandoned() { return !this.s.seats[0] && !this.s.seats[1]; }

  // ------------------------------------------------------------ seats

  seatOf(token: string): Seat | null {
    const h = hash(token);
    const i = this.s.seats.findIndex((x) => x && sameHash(x.tokenHash, h));
    return i < 0 ? null : (i as Seat);
  }

  /** Re-attach to an existing seat, or claim a free one. */
  join(token: string, name: string): Seat {
    const mine = this.seatOf(token);
    if (mine !== null) {
      if (this.s.seats[mine]!.name !== name) { this.s.seats[mine]!.name = name; this.commit(); }
      return mine;
    }
    const free = this.s.seats.findIndex((x) => !x);
    if (free < 0) throw new RuleError('ROOM_LOCKED', 'This room already has two players.');
    this.s.seats[free] = { tokenHash: hash(token), name, ready: false };
    this.commit();
    return free as Seat;
  }

  attach(seat: Seat, socketId: string): boolean {
    const wasAway = !this.sockets[seat].size;
    this.sockets[seat].add(socketId);
    this.lastUsed = Date.now();
    return wasAway;
  }

  detach(seat: Seat, socketId: string): boolean {
    if (!this.sockets[seat].delete(socketId) || this.sockets[seat].size) return false;
    this.awaySince[seat] = Date.now();
    this.lastUsed = Date.now();
    return true;
  }

  // ------------------------------------------------------------ intents

  isDuplicate(actionId: string) { return this.s.recentActionIds.includes(actionId); }

  act(seat: Seat, action: Action, actionId: string, stateVersion: number) {
    const g = this.s.game;
    if (!g) throw new RuleError('WRONG_PHASE', 'The match has not started.');
    // Both players may discard at the same moment. The second would always arrive with a
    // stale version, so discards rely on pendingDiscards for their exactly-once guarantee.
    if (action.type !== 'SUBMIT_DISCARD' && stateVersion !== this.s.version) {
      throw new RuleError('STALE_STATE', 'The board changed. Please try again.');
    }
    const next = reduce(g, seat, action);
    this.s.recentActionIds = [...this.s.recentActionIds, actionId].slice(-RECENT_IDS);
    this.advance(next, { seat, action, at: Date.now() });
  }

  private system(action: SystemAction) {
    this.advance(reduceSystem(this.s.game!, action), { seat: null, action, at: Date.now() });
  }

  private advance(next: MasterGameState, entry: { seat: Seat | null; action: Action | SystemAction; at: number }) {
    const before = turnKey(this.s.game!);
    this.s.game = next;
    if (next.phase === 'GAME_OVER') this.s.deadline = null;
    else if (turnKey(next) !== before) this.startClock();
    this.commit(entry);
    this.armTimer();
  }

  command(seat: Seat, c: RoomCommand): 'NUDGE' | 'LEFT' | null {
    const s = this.s;
    const me = s.seats[seat]!;
    const inLobby = !s.game;
    const wrong = () => { throw new RuleError('WRONG_PHASE', 'You cannot do that right now.'); };
    switch (c.type) {
      case 'TOGGLE_READY':
        if (!inLobby) wrong();
        me.ready = !me.ready;
        if (s.seats[0]?.ready && s.seats[1]?.ready) {
          // Heads or tails for the opening; rematches then alternate.
          this.startMatch((parseInt(randomHex256()[0], 16) % 2) as Seat);
        }
        break;
      case 'UPDATE_SETTINGS':
        if (!inLobby) wrong();
        if (seat !== 0) throw new RuleError('HOST_ONLY', 'Only the host can change the rules.');
        s.settings = c.settings;
        this.unready();
        break;
      case 'ADD_BOT':
        if (!inLobby || seat !== 0 || (s.seats[1] && !s.seats[1].bot)) wrong();
        // An unguessable hash with no known token: nobody can ever sit down in this seat.
        s.seats[1] = { tokenHash: randomHex256(), name: BOT_NAME, ready: true, bot: c.level };
        me.ready = false;
        break;
      case 'REMOVE_BOT':
        if (!inLobby || seat !== 0 || !s.seats[1]?.bot) wrong();
        s.seats[1] = null;
        me.ready = false;
        break;
      case 'LEAVE_ROOM':
        if (!inLobby) wrong();
        s.seats[seat] = null;
        if (s.seats[1]?.bot) s.seats[1] = null;
        if (seat === 0 && s.seats[1]) {
          // The guest inherits the host seat, together with their connections.
          s.seats = [s.seats[1], null];
          this.sockets[0].clear();
          this.sockets[1].forEach((id) => this.sockets[0].add(id));
          this.sockets[1].clear();
          this.awaySince = [this.awaySince[1], Date.now()];
        } else this.sockets[seat].clear();
        if (s.seats[0]) s.seats[0].ready = false;
        if (this.abandoned) { this.dispose(); this.store.remove(s.code); return 'LEFT'; }
        this.commit();
        return 'LEFT';
      case 'REQUEST_REMATCH':
        if (s.game?.phase !== 'GAME_OVER') wrong();
        s.rematch[seat] = true;
        if (s.seats[other(seat)]?.bot) s.rematch[other(seat)] = true;
        if (s.rematch[0] && s.rematch[1]) this.startMatch(other(s.game!.firstSeat));
        break;
      case 'EXIT_TO_LOBBY':
        if (s.game?.phase !== 'GAME_OVER') wrong();
        s.game = null;
        s.rematch = [false, false];
        this.unready();
        break;
      case 'CLAIM_VICTORY': {
        if (!s.game || s.game.phase === 'GAME_OVER') wrong();
        const away = this.awayMs(other(seat));
        if (away < CLAIM_AFTER_SECONDS * 1000) {
          throw new RuleError('TOO_EARLY', 'Your opponent still has time to reconnect.');
        }
        this.system({ type: 'FORFEIT', winner: seat });
        return null;
      }
      case 'NUDGE':
        if (!s.game || s.seats[other(seat)]?.bot || Date.now() - this.lastNudge < NUDGE_EVERY_MS) throw new RuleError('TOO_SOON', 'Give them a moment.');
        this.lastNudge = Date.now();
        return 'NUDGE';
    }
    this.commit();
    return null;
  }

  private startMatch(firstSeat: Seat) {
    const s = this.s;
    const seed = randomHex256();
    s.matchNo++;
    s.game = createGame(s.settings, seed, firstSeat);
    s.rematch = [false, false];
    this.store.startMatch(s.code, s.matchNo, seed, s.settings, firstSeat);
    this.startClock();
    this.armTimer();
  }

  private unready() { for (const x of this.s.seats) if (x) x.ready = !!x.bot; }

  // ------------------------------------------------------------ computer player

  private armBot() {
    if (this.botTimer) clearTimeout(this.botTimer);
    this.botTimer = null;
    const { game, seats } = this.s;
    const seat = seats.findIndex((x) => x?.bot) as Seat | -1;
    if (!game || seat < 0 || !isAwaited(game, seat as Seat)) return;
    this.botTimer = setTimeout(() => this.playBot(seat as Seat), BOT_PAUSE_MS);
  }

  private playBot(seat: Seat) {
    const { game, seats } = this.s;
    if (!game || !seats[seat]?.bot || !isAwaited(game, seat)) return;
    try {
      // The computer decides from the same sanitized view a person would get.
      const action = decide(sanitizeStateForPlayer(game, seat), seats[seat]!.bot!, { seed: randomHex256(), counter: 0 });
      this.advance(reduce(game, seat, action), { seat, action, at: Date.now() });
    } catch (e) {
      // Should never happen; if it does, the match must still go on.
      console.error('[bot]', e);
      if (game.turn === seat) this.system({ type: 'TIMEOUT' });
    }
  }

  // ------------------------------------------------------------ clock

  private startClock() {
    this.s.deadline = this.s.settings.turnTimer ? Date.now() + this.s.settings.turnTimer * 1000 : null;
  }

  private armTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.s.deadline === null) return;
    this.timer = setTimeout(() => this.system({ type: 'TIMEOUT' }), Math.max(0, this.s.deadline - Date.now()));
  }

  dispose() {
    for (const t of [this.timer, this.botTimer]) if (t) clearTimeout(t);
    this.timer = this.botTimer = null;
  }

  // ------------------------------------------------------------ output

  private commit(entry?: { seat: Seat | null; action: unknown; at: number }) {
    this.s.version++;
    this.lastUsed = Date.now();
    this.store.save(this.s, entry);
    this.hooks.changed(this);
    this.armBot();
  }

  private awayMs(seat: Seat) { return this.sockets[seat].size || this.s.seats[seat]?.bot ? 0 : Date.now() - this.awaySince[seat]; }

  viewFor(you: Seat): RoomView {
    const s = this.s;
    const seat = (i: Seat): SeatView => {
      const x = s.seats[i];
      return x && {
        name: x.name, ready: x.ready, connected: !!x.bot || this.sockets[i].size > 0,
        disconnectedForMs: this.awayMs(i), wantsRematch: s.rematch[i], bot: x.bot ?? null,
      };
    };
    return {
      code: s.code, you, seats: [seat(0), seat(1)], settings: s.settings,
      turnMsLeft: s.deadline === null ? null : Math.max(0, s.deadline - Date.now()),
      game: s.game && sanitizeStateForPlayer(s.game, you),
    };
  }
}

/** Changes exactly when the clock should restart: a new turn, or the next draft of the setup. */
function turnKey(g: MasterGameState): string {
  const draft = Math.floor((g.setupIndex * 4) / g.setupSteps.length);
  return `${g.turnNumber}:${draft}`;
}
