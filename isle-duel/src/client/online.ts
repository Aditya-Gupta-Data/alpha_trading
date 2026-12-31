import { io, type Socket } from 'socket.io-client';
import {
  toIntent, type ActionRejected, type JoinReply, type PeerConnectionUpdate, type RoomCommand,
  type RoomView, type StateSync,
} from '../shared/protocol';
import type { Action, Settings } from '../shared/types';
import { displayName, newActionId, sessionToken } from './identity';
import { chime } from './sound';
import { Emitter, toast } from './table';

interface OnlineState {
  online: boolean; room: RoomView | null; version: number; busy: boolean;
  /** Set when the room cannot be entered at all. */
  refused: string | null;
  turnEndsAt: number | null; awaySince: [number | null, number | null];
}
const EMPTY: OnlineState = {
  online: false, room: null, version: 0, busy: false, refused: null, turnEndsAt: null, awaySince: [null, null],
};
const REPLY_TIMEOUT = 8_000;

class Online extends Emitter<OnlineState> {
  private sock: Socket | null = null;
  private code: string | null = null;
  private pending: ReturnType<typeof setTimeout> | null = null;

  private patch(p: Partial<OnlineState>) { this.set({ ...this.get(), ...p }); }

  private socket(): Socket {
    if (this.sock) return this.sock;
    const s = io({
      // WebSocket first; if a firewall blocks the upgrade, fall back to plain HTTPS polling.
      transports: ['websocket', 'polling'], tryAllTransports: true,
      reconnectionDelay: 400, reconnectionDelayMax: 5_000, timeout: 8_000,
    });
    this.sock = s;
    s.on('connect', () => { this.patch({ online: true }); if (this.code) void this.join(); });
    s.on('disconnect', (reason) => {
      this.settle();
      this.patch({ online: false });
      // The client does not retry by itself when the server closed the connection.
      if (reason === 'io server disconnect') setTimeout(() => s.connect(), 1_000);
    });
    s.on('STATE_SYNC', (p: StateSync) => {
      const room = p.sanitizedState;
      if (this.code !== null && room.code !== this.code) return;
      this.settle();
      const now = Date.now();
      this.patch({
        room, version: p.stateVersion, refused: null,
        turnEndsAt: room.turnMsLeft === null ? null : now + room.turnMsLeft,
        awaySince: room.seats.map((x) => (x && !x.connected ? now - x.disconnectedForMs : null)) as OnlineState['awaySince'],
      });
    });
    s.on('ACTION_REJECTED', (p: ActionRejected) => { this.settle(); toast(p.message); });
    s.on('PEER_CONNECTION_UPDATE', (p: PeerConnectionUpdate) => {
      const awaySince = [...this.get().awaySince] as OnlineState['awaySince'];
      awaySince[p.peerId] = p.status === 'CONNECTED' ? null : Date.now();
      this.patch({ awaySince });
    });
    s.on('NUDGE', () => { chime('nudge'); toast('Your opponent is waiting for you.'); });

    // Phones freeze background tabs and kill their sockets, often without telling the page.
    const wake = () => {
      if (document.visibilityState !== 'visible' || !this.sock) return;
      if (!s.connected) { s.connect(); return; }
      if (this.code) void this.join(2_500).then((ok) => { if (ok === null) s.disconnect().connect(); });
    };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    window.addEventListener('pageshow', wake);
    return s;
  }

  private settle() {
    if (this.pending) clearTimeout(this.pending);
    this.pending = null;
    if (this.get().busy) this.patch({ busy: false });
  }

  private async call(event: string, p: object, timeout = REPLY_TIMEOUT): Promise<JoinReply | null> {
    try {
      return await this.socket().timeout(timeout).emitWithAck(event, { sessionToken, displayName: displayName(), ...p });
    } catch { return null; }
  }

  async create(settings: Settings): Promise<string | null> {
    this.code = null;
    const r = await this.call('CREATE_ROOM', { settings });
    if (r?.ok) { this.code = r.roomCode; return r.roomCode; }
    toast(r ? r.message : 'The server did not answer. Check your connection.');
    return null;
  }

  enter(code: string) {
    if (this.code === code && this.get().room?.code === code) return;
    this.code = code;
    this.set({ ...EMPTY, online: this.get().online });
    if (this.socket().connected) void this.join();
  }

  /** Prove the session and fetch the full state. Null means no answer came back. */
  private async join(timeout?: number): Promise<boolean | null> {
    const code = this.code;
    const r = await this.call('JOIN_ROOM', { roomCode: code }, timeout);
    if (!r || code !== this.code) return r ? r.ok : null;
    if (!r.ok) this.patch({ refused: r.message, room: null });
    return r.ok;
  }
  rename() { void this.join(); }

  act = (a: Action) => {
    const { room, version, busy, online } = this.get();
    if (!room || busy) return;
    if (!online || !this.sock?.connected) { toast('Reconnecting. Try again in a moment.'); return; }
    const [event, payload] = toIntent(a);
    this.sock.emit(event, { ...payload, roomCode: room.code, actionId: newActionId(), stateVersion: version });
    this.patch({ busy: true });
    // No reply at all: ask the server where things stand rather than guess or resend.
    this.pending = setTimeout(() => { this.settle(); void this.join(); }, REPLY_TIMEOUT);
  };

  command = (c: RoomCommand) => {
    const { room } = this.get();
    if (!room || !this.sock?.connected) { toast('Reconnecting. Try again in a moment.'); return; }
    const { type, ...rest } = c;
    this.sock.emit(type, { roomCode: room.code, ...rest });
  };

  /** Drop the connection on the way out, so the opponent sees it at once. */
  leave() {
    const { room } = this.get();
    if (room && !room.game) this.command({ type: 'LEAVE_ROOM' });
    this.code = null;
    this.set({ ...EMPTY, online: this.get().online });
    this.sock?.disconnect().connect();
  }
}
export const online = new Online(EMPTY);
