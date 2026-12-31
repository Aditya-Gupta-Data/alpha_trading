import { createGame, reduce } from '../shared/engine';
import { randomHex256 } from '../shared/rng';
import { other } from '../shared/rules';
import { sanitizeStateForPlayer } from '../shared/view';
import type { RoomCommand } from '../shared/protocol';
import { RuleError, type Action, type MasterGameState, type Seat, type Settings } from '../shared/types';
import { store } from './identity';
import { Emitter, toast, type Table } from './table';

const KEY = 'isle_hotseat';
interface HotseatState { game: MasterGameState | null; viewer: Seat; curtain: boolean }

/** Whose hands the device should be in. */
function actor(g: MasterGameState, viewer: Seat): Seat {
  if (g.phase === 'DISCARD_PENDING') return g.pendingDiscards.includes(viewer) ? viewer : g.pendingDiscards[0];
  if (g.phase === 'GAME_OVER') return viewer;
  return g.offer ? g.offer.to : g.turn;
}

/** Two players sharing one screen: the same engine and the same sanitized views, no server. */
class Hotseat extends Emitter<HotseatState> {
  constructor() {
    let game: MasterGameState | null = null;
    try { game = JSON.parse(store.get(KEY) ?? 'null'); } catch { /* start fresh */ }
    super({ game, viewer: game ? actor(game, 0) : 0, curtain: !!game && game.phase !== 'GAME_OVER' });
  }
  private update(game: MasterGameState) {
    const { viewer } = this.get();
    const next = actor(game, viewer);
    store.set(KEY, JSON.stringify(game));
    // Nothing is secret during the setup, so the device can pass without a cover.
    this.set({ game, viewer: next, curtain: next !== viewer && game.phase !== 'SETUP_DRAFT' });
  }
  start(settings: Settings, first: Seat = 0) {
    this.set({ game: null, viewer: first, curtain: false });
    this.update(createGame({ ...settings, turnTimer: 0 }, randomHex256(), first));
  }
  quit() { store.del(KEY); this.set({ game: null, viewer: 0, curtain: false }); }
  reveal = () => this.set({ ...this.get(), curtain: false });

  act = (a: Action) => {
    const { game, viewer } = this.get();
    if (!game) return;
    try { this.update(reduce(game, viewer, a)); } catch (e) {
      if (!(e instanceof RuleError)) throw e;
      toast(e.message);
    }
  };
  command = (c: RoomCommand) => {
    const { game } = this.get();
    if (c.type === 'REQUEST_REMATCH' && game) this.start(game.settings, other(game.firstSeat));
    if (c.type === 'EXIT_TO_LOBBY') this.quit();
  };

  table({ game, viewer }: HotseatState): Table {
    const seat = (name: string) => ({ name, ready: true, connected: true, disconnectedForMs: 0, wantsRematch: false, bot: null });
    return {
      room: {
        code: '', you: viewer, seats: [seat('Blue'), seat('Amber')], settings: game!.settings, turnMsLeft: null,
        game: sanitizeStateForPlayer(game!, viewer),
      },
      busy: false, online: true, local: true, turnEndsAt: null, awaySince: [null, null],
      act: this.act, command: this.command,
    };
  }
}
export const hotseat = new Hotseat();
