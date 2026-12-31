import { createServer, type IncomingMessage } from 'node:http';
import { randomInt } from 'node:crypto';
import { existsSync } from 'node:fs';
import sirv from 'sirv';
import { Server, type Socket } from 'socket.io';
import {
  CODE_ALPHABET, CODE_RE, GRACE_SECONDS, INTENTS, ROOM_COMMANDS, TOKEN_RE,
  parseIntent, parseLevel, parseName, parseSettings, type JoinReply, type RoomCommand, type ServerEvents,
} from '../shared/protocol';
import { RuleError, type Seat } from '../shared/types';
import { other } from '../shared/rules';
import { Room, type RoomHooks } from './room';
import { Store } from './store';

type Payload = Record<string, unknown>;
type ClientEvents = Record<string, (payload: unknown, ack?: unknown) => void>;
type Sock = Socket<ClientEvents, ServerEvents, Record<string, never>, { seat?: Seat; room?: Room; token?: string }>;

const HOUR = 3_600_000;
const EVICT_IDLE_MS = HOUR;
const KEEP_ROOMS_MS = 14 * 24 * HOUR;

/** Allows `max` events per `windowMs` for each key. */
class RateLimit {
  private hits = new Map<string, { n: number; until: number }>();
  constructor(private max: number, private windowMs: number) {}
  allow(key: string): boolean {
    const now = Date.now();
    const h = this.hits.get(key);
    if (!h || h.until < now) { this.hits.set(key, { n: 1, until: now + this.windowMs }); return true; }
    return ++h.n <= this.max;
  }
  sweep() { const now = Date.now(); for (const [k, h] of this.hits) if (h.until < now) this.hits.delete(k); }
}

/** The proxy in front (Tailscale) appends the real caller as the last forwarded address. */
function clientIp(req: IncomingMessage): string {
  const fwd = req.headers['x-forwarded-for'];
  return (Array.isArray(fwd) ? fwd.join() : fwd ?? '').split(',').pop()!.trim() || req.socket.remoteAddress || '?';
}

const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

export function startServer(opts: { port: number; host: string; dbPath: string; clientDir?: string }) {
  const store = new Store(opts.dbPath);
  const rooms = new Map<string, Room>();

  const files = opts.clientDir && existsSync(opts.clientDir)
    ? sirv(opts.clientDir, {
      single: true, etag: true,
      setHeaders: (res, path) => {
        if (path.startsWith('/assets/')) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      },
    }) : null;
  const http = createServer((req, res) => {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
    if (req.url === '/healthz') { res.end('ok'); return; }
    const missing = () => { res.statusCode = 404; res.end('Not found'); };
    if (files) files(req, res, missing); else missing();
  });

  const io = new Server<ClientEvents, ServerEvents, Record<string, never>, { seat?: Seat; room?: Room; token?: string }>(http, {
    pingInterval: 5_000, pingTimeout: 10_000, maxHttpBufferSize: 16_384,
    transports: ['websocket', 'polling'],
  });

  const hooks: RoomHooks = { changed: (room) => broadcast(room) };

  function sync(sock: Sock) {
    const { room, seat } = sock.data;
    if (room && seat !== undefined) sock.emit('STATE_SYNC', { stateVersion: room.version, sanitizedState: room.viewFor(seat) });
  }
  function each(room: Room, seat: Seat, fn: (s: Sock) => void) {
    for (const id of room.sockets[seat]) { const s = io.sockets.sockets.get(id); if (s) fn(s); }
  }
  function broadcast(room: Room) {
    for (const seat of [0, 1] as Seat[]) each(room, seat, (s) => { s.data.seat = seat; sync(s); });
  }

  function findRoom(code: string): Room | null {
    const live = rooms.get(code);
    if (live) return live;
    // Unknown in memory: perhaps the process restarted. Look for a saved snapshot.
    const snap = store.load(code);
    if (!snap) return null;
    const room = Room.hydrate(snap, store, hooks);
    rooms.set(code, room);
    return room;
  }
  function newCode(): string {
    for (;;) {
      const code = Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
      if (!findRoom(code)) return code;
    }
  }

  function leaveSeat(sock: Sock) {
    const { room, seat } = sock.data;
    sock.data.room = undefined; sock.data.seat = undefined;
    if (!room || seat === undefined || !room.detach(seat, sock.id)) return;
    each(room, other(seat), (s) => s.emit('PEER_CONNECTION_UPDATE',
      { peerId: seat, status: 'DISCONNECTED', graceSecondsRemaining: GRACE_SECONDS }));
  }
  function enter(sock: Sock, room: Room, token: string, name: string) {
    const seat = room.join(token, name);
    if (sock.data.room !== room) leaveSeat(sock);
    sock.data = { room, seat, token };
    if (room.attach(seat, sock.id)) {
      each(room, other(seat), (s) => s.emit('PEER_CONNECTION_UPDATE',
        { peerId: seat, status: 'CONNECTED', graceSecondsRemaining: 0 }));
    }
    sync(sock);
  }

  const creates = new RateLimit(30, HOUR);
  const badJoins = new RateLimit(40, 10 * 60_000);
  const messages = new RateLimit(60, 5_000);

  io.on('connection', (sock: Sock) => {
    const ip = clientIp(sock.request);
    // Runs in front of every handler: shape check, flood check, uniform error replies.
    const on = (event: string, fn: (p: Payload, ack: (r: JoinReply) => void) => void) =>
      sock.on(event, (raw: unknown, rawAck?: unknown) => {
        const p = (raw && typeof raw === 'object' ? raw : {}) as Payload;
        const ack = typeof rawAck === 'function' ? (rawAck as (r: JoinReply) => void) : undefined;
        if (!messages.allow(sock.id)) { sock.disconnect(true); return; }
        try { fn(p, ack ?? (() => {})); } catch (e) {
          const known = e instanceof RuleError;
          if (!known) console.error(`[${event}]`, e);
          const code = known ? e.code : 'SERVER_ERROR';
          const message = known ? e.message : 'Something went wrong on the server.';
          if (ack) ack({ ok: false, code, message });
          else {
            sock.emit('ACTION_REJECTED', { actionId: typeof p.actionId === 'string' ? p.actionId : null, rejectionCode: code, message });
            // A client that lost track gets the truth straight away.
            if (code === 'STALE_STATE') sync(sock);
          }
        }
      });
    const token = (p: Payload) => {
      if (typeof p.sessionToken !== 'string' || !TOKEN_RE.test(p.sessionToken)) throw new RuleError('BAD_SESSION', 'Invalid session.');
      return p.sessionToken;
    };
    /** Only a socket that proved its session token holds a seat, and only for that room. */
    const seated = (p: Payload) => {
      const { room, seat } = sock.data;
      if (!room || seat === undefined || p.roomCode !== room.code) throw new RuleError('NOT_SEATED', 'You are not seated in this room.');
      return { room, seat };
    };

    on('CREATE_ROOM', (p, ack) => {
      const t = token(p);
      const settings = parseSettings(p.settings);
      if (!creates.allow(ip)) throw new RuleError('RATE_LIMITED', 'Too many new rooms. Try again later.');
      const room = Room.create(newCode(), settings, store, hooks);
      rooms.set(room.code, room);
      enter(sock, room, t, parseName(p.displayName));
      ack({ ok: true, roomCode: room.code });
    });

    on('JOIN_ROOM', (p, ack) => {
      const t = token(p);
      const code = typeof p.roomCode === 'string' ? p.roomCode.toUpperCase() : '';
      const room = CODE_RE.test(code) ? findRoom(code) : null;
      if (!room) {
        if (!badJoins.allow(ip)) throw new RuleError('RATE_LIMITED', 'Too many attempts. Try again in a few minutes.');
        throw new RuleError('NO_SUCH_ROOM', 'That room does not exist, or has expired.');
      }
      enter(sock, room, t, parseName(p.displayName));
      ack({ ok: true, roomCode: room.code });
    });

    for (const event of INTENTS) {
      on(event, (p) => {
        const { room, seat } = seated(p);
        const actionId = p.actionId;
        if (typeof actionId !== 'string' || !/^[\w-]{8,64}$/.test(actionId)) throw new RuleError('BAD_PAYLOAD', 'Missing action id.');
        // A retry of something already done: confirm the current state and do nothing.
        if (room.isDuplicate(actionId)) { sync(sock); return; }
        room.act(seat, parseIntent(event, p), actionId, Number(p.stateVersion));
        const offer = room.offer;
        if (offer && (event === 'INTENT_PROPOSE_TRADE' || event === 'INTENT_COUNTER_TRADE')) {
          each(room, offer.to, (s) => s.emit('TRADE_OFFER_DISPATCH', offer));
        }
      });
    }

    for (const type of ROOM_COMMANDS) {
      on(type, (p) => {
        const { room, seat } = seated(p);
        const cmd = (type === 'UPDATE_SETTINGS' ? { type, settings: parseSettings(p.settings) }
          : type === 'ADD_BOT' ? { type, level: parseLevel(p.level) } : { type }) as RoomCommand;
        const mine = [...room.sockets[seat]];
        const out = room.command(seat, cmd);
        if (out === 'NUDGE') each(room, other(seat), (s) => s.emit('NUDGE'));
        if (out === 'LEFT') {
          for (const id of mine) { const s = io.sockets.sockets.get(id); if (s) { s.data.room = undefined; s.data.seat = undefined; } }
          if (room.abandoned) rooms.delete(room.code);
        }
      });
    }

    sock.on('disconnect', () => leaveSeat(sock));
  });

  const sweep = setInterval(() => {
    for (const l of [creates, badJoins, messages]) l.sweep();
    for (const [code, room] of rooms) {
      if (room.empty && Date.now() - room.lastUsed > EVICT_IDLE_MS) { room.dispose(); rooms.delete(code); }
    }
    store.prune(KEEP_ROOMS_MS);
  }, 10 * 60_000);
  sweep.unref();

  return new Promise<{ port: number; close(): Promise<void> }>((resolve, reject) => {
    http.once('error', reject);
    http.listen(opts.port, opts.host, () => {
      const addr = http.address();
      resolve({
        port: typeof addr === 'object' && addr ? addr.port : opts.port,
        close: async () => {
          clearInterval(sweep);
          // A phone that dropped off the network leaves its connection half open; do not wait for it.
          const closed = io.close();
          http.closeAllConnections();
          await closed;
          for (const r of rooms.values()) r.dispose();
          store.close();
        },
      });
    });
  });
}
