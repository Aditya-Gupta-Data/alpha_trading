import { mkdtempSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { io, type Socket } from 'socket.io-client';
import { startServer } from '../src/server/server';
import { Store } from '../src/server/store';
import { Room } from '../src/server/room';
import { toIntent, type JoinReply, type RoomView, type StateSync } from '../src/shared/protocol';
import { createGame, reduce, reduceSystem } from '../src/shared/engine';
import { legalSetupTargets } from '../src/shared/rules';
import { randomHex256 } from '../src/shared/rng';
import type { Action } from '../src/shared/types';
import { settings } from './util';

let dir: string; let server: Awaited<ReturnType<typeof startServer>>; const open: Socket[] = [];
const boot = async (port = 0) => { server = await startServer({ port, host: '127.0.0.1', dbPath: join(dir, 'db.sqlite') }); };
beforeEach(async () => { dir = mkdtempSync(join(tmpdir(), 'isle-')); await boot(); });
afterEach(async () => { open.splice(0).forEach((s) => s.disconnect()); await server.close(); rmSync(dir, { recursive: true, force: true }); });

class Player {
  sock!: Socket; view!: RoomView; version = 0; rejected: string[] = []; events: string[] = []; frames: string[] = [];
  constructor(readonly token = randomHex256(), private transports = ['websocket']) {}
  connect() {
    this.sock = io(`http://127.0.0.1:${server.port}`, { transports: this.transports, reconnection: false, forceNew: true });
    open.push(this.sock);
    this.sock.on('STATE_SYNC', (p: StateSync) => { this.view = p.sanitizedState; this.version = p.stateVersion; this.frames.push(JSON.stringify(p)); });
    this.sock.on('ACTION_REJECTED', (p) => this.rejected.push(p.rejectionCode));
    for (const e of ['NUDGE', 'TRADE_OFFER_DISPATCH']) this.sock.on(e, () => this.events.push(e));
    this.sock.on('PEER_CONNECTION_UPDATE', (p) => this.events.push(p.status));
    return this;
  }
  call(event: string, p: object): Promise<JoinReply> { return this.sock.timeout(2000).emitWithAck(event, { sessionToken: this.token, displayName: 'P', ...p }); }
  cmd(type: string, p = {}) { this.sock.emit(type, { roomCode: this.view.code, ...p }); }
  act(a: Action, o: { id?: string; version?: number } = {}) {
    const [event, p] = toIntent(a);
    this.sock.emit(event, { ...p, roomCode: this.view.code, actionId: o.id ?? crypto.randomUUID(), stateVersion: o.version ?? this.version });
  }
}
const until = (fn: () => unknown) => vi.waitFor(() => { if (!fn()) throw new Error(`not yet: ${fn}`); }, { timeout: 3000, interval: 5 });

async function table(o = {}) {
  const a = new Player().connect(); const b = new Player().connect();
  const made = await a.call('CREATE_ROOM', { settings: settings(o) });
  if (!made.ok) throw new Error(made.message);
  await b.call('JOIN_ROOM', { roomCode: made.roomCode });
  return { a, b, code: made.roomCode };
}
async function started(o = {}) {
  const t = await table(o);
  t.a.cmd('TOGGLE_READY'); t.b.cmd('TOGGLE_READY');
  await until(() => t.a.view.game && t.b.view.game);
  const active = () => (t.a.view.game!.turn === t.a.view.you ? t.a : t.b);
  return { ...t, active, waiting: () => (active() === t.a ? t.b : t.a) };
}

describe('rooms', () => {
  it('seats two and locks out a third, who learns nothing', async () => {
    const { a, code } = await table();
    expect(code).toMatch(/^[A-HJKMNP-Z2-9]{6}$/);
    const c = new Player().connect();
    expect(await c.call('JOIN_ROOM', { roomCode: code })).toMatchObject({ ok: false, code: 'ROOM_LOCKED' });
    c.sock.emit('INTENT_ROLL_DICE', { roomCode: code, actionId: 'abcdefgh1', stateVersion: a.version });
    await until(() => c.rejected.length);
    expect(c.rejected).toEqual(['NOT_SEATED']);
    expect(c.view).toBeUndefined();
  });
  it('rejects malformed sessions, codes and settings', async () => {
    const p = new Player().connect();
    expect(await p.call('CREATE_ROOM', { sessionToken: 'x', settings: settings() })).toMatchObject({ code: 'BAD_SESSION' });
    expect(await p.call('CREATE_ROOM', { settings: { mode: 'HUGE' } })).toMatchObject({ code: 'BAD_PAYLOAD' });
    expect(await p.call('JOIN_ROOM', { roomCode: 'AAAAAA' })).toMatchObject({ code: 'NO_SUCH_ROOM' });
  });
  it('only the host edits rules, which clears readiness; leaving passes the host seat on', async () => {
    const { a, b } = await table();
    b.cmd('TOGGLE_READY'); await until(() => a.view.seats[1]!.ready);
    b.cmd('UPDATE_SETTINGS', { settings: settings({ targetVp: 12 }) });
    await until(() => b.rejected.includes('HOST_ONLY'));
    a.cmd('UPDATE_SETTINGS', { settings: settings({ targetVp: 12 }) });
    await until(() => b.view.settings.targetVp === 12 && !b.view.seats[1]!.ready);
    a.cmd('LEAVE_ROOM');
    await until(() => b.view.you === 0 && b.view.seats[1] === null);
    b.cmd('TOGGLE_READY'); await until(() => b.view.seats[0]!.ready);
  });
  it('works over HTTP long-polling when WebSockets are blocked', async () => {
    const p = new Player(undefined, ['polling']).connect();
    expect(await p.call('CREATE_ROOM', { settings: settings() })).toMatchObject({ ok: true });
  });
});

describe('play', () => {
  it('ignores a repeated action id and refuses a stale version', async () => {
    const t = await started(); const p = t.active(); const v0 = p.version;
    const [x, y] = legalSetupTargets(p.view.game!);
    const act: Action = { type: 'PLACE_SETUP_SETTLEMENT', vertexId: x };
    p.act(act, { id: 'same-action-1' }); p.act(act, { id: 'same-action-1' });
    await until(() => p.version > v0);
    p.act({ type: 'PLACE_SETUP_SETTLEMENT', vertexId: y }, { version: v0 });
    await until(() => p.rejected.length);
    expect(p.rejected).toEqual(['STALE_STATE']);
    expect(Object.keys(p.view.game!.buildings)).toEqual([x]);
    t.waiting().act({ type: 'PLACE_SETUP_ROAD', edgeId: 'e' });
    await until(() => t.waiting().rejected.length);
    expect(t.waiting().rejected).toEqual(['NOT_YOUR_TURN']);
  });

  it('keeps the seat through a drop, and a different token cannot take it', async () => {
    const t = await started(); const id = t.b.view.you;
    t.b.sock.disconnect();
    await until(() => t.a.events.includes('DISCONNECTED'));
    expect(await new Player().connect().call('JOIN_ROOM', { roomCode: t.code })).toMatchObject({ code: 'ROOM_LOCKED' });
    const back = new Player(t.b.token).connect();
    await back.call('JOIN_ROOM', { roomCode: t.code });
    expect(back.view.you).toBe(id);
    expect(back.view.game).toMatchObject({ phase: 'SETUP_DRAFT' });
    await until(() => t.a.events.includes('CONNECTED'));
    t.a.cmd('CLAIM_VICTORY'); await until(() => t.a.rejected.includes('TOO_EARLY'));
  });

  it('survives a full server restart mid-match', async () => {
    const t = await started(); const p = t.active();
    p.act({ type: 'PLACE_SETUP_SETTLEMENT', vertexId: legalSetupTargets(p.view.game!)[0] });
    await until(() => Object.keys(t.waiting().view.game!.buildings).length === 1);
    const before = structuredClone(p.view.game); const you = p.view.you;
    await server.close(); await boot();
    const back = new Player(p.token).connect();
    await back.call('JOIN_ROOM', { roomCode: t.code });
    expect(back.view.game).toEqual(before);
    back.act({ type: 'PLACE_SETUP_ROAD', edgeId: legalSetupTargets(back.view.game!)[0] });
    await until(() => Object.keys(back.view.game!.roads).length === 1);
    expect(back.view.you).toBe(you);
  });

  it('sends no secrets over the wire, and nudges the other player', async () => {
    const t = await started();
    t.a.cmd('NUDGE'); await until(() => t.b.events.includes('NUDGE'));
    for (const f of [...t.a.frames, ...t.b.frames]) {
      for (const word of ['"seed"', '"rng"', '"devDeck"', '"eventDeck"', 'tokenHash', t.a.token, t.b.token]) expect(f).not.toContain(word);
    }
  });
});

describe('room clock (simulated time)', () => {
  afterEach(() => { vi.useRealTimers(); });
  const seatTwo = (o = {}) => {
    const store = new Store(':memory:');
    const r = Room.create('ABCDEF', settings(o), store, { changed: () => {} });
    const [t0, t1] = [randomHex256(), randomHex256()];
    r.join(t0, 'A'); r.join(t1, 'B'); r.attach(0, 's0'); r.attach(1, 's1');
    r.command(0, { type: 'TOGGLE_READY' }); r.command(1, { type: 'TOGGLE_READY' });
    return { r, store };
  };
  it('plays on for an idle table, and the stored log replays to the same state', () => {
    vi.useFakeTimers();
    const { r, store } = seatTwo({ turnTimer: 90 });
    vi.advanceTimersByTime(90_000 * 30);
    const g = r.viewFor(0).game!;
    expect(g.turnNumber).toBe(27); // four setup drafts, then 26 passed turns
    const m = store.match('ABCDEF', 1)!;
    let s = createGame(m.settings, m.seed, m.firstSeat);
    for (const e of m.actionLog) s = e.seat === null ? reduceSystem(s, e.action) : reduce(s, e.seat as 0 | 1, e.action);
    expect(s.players).toEqual(store.load('ABCDEF')!.game!.players);
    r.dispose();
  });
  it('allows a victory claim after three minutes away, then a rematch with the start swapped', () => {
    vi.useFakeTimers();
    const { r } = seatTwo();
    const first = r.viewFor(0).game!.firstSeat;
    r.detach(1, 's1');
    vi.advanceTimersByTime(179_000);
    expect(() => r.command(0, { type: 'CLAIM_VICTORY' })).toThrow('time to reconnect');
    vi.advanceTimersByTime(1_000);
    r.command(0, { type: 'CLAIM_VICTORY' });
    expect(r.viewFor(0).game).toMatchObject({ winner: 0, winReason: 'FORFEIT' });
    r.command(0, { type: 'REQUEST_REMATCH' }); r.command(1, { type: 'REQUEST_REMATCH' });
    expect(r.viewFor(0).game).toMatchObject({ phase: 'SETUP_DRAFT', firstSeat: 1 - first });
  });
});

describe('computer seat', () => {
  afterEach(() => { vi.useRealTimers(); });
  it('is added by the host, plays its turns, and accepts a rematch', () => {
    vi.useFakeTimers();
    const r = Room.create('BCDEFG', settings({ turnTimer: 90 }), new Store(':memory:'), { changed: () => {} });
    r.join(randomHex256(), 'A'); r.attach(0, 's0');
    r.command(0, { type: 'ADD_BOT', level: 'EASY' }); r.command(0, { type: 'ADD_BOT', level: 'HARD' });
    expect(() => r.join(randomHex256(), 'late')).toThrow('two players');
    r.command(0, { type: 'UPDATE_SETTINGS', settings: settings({ turnTimer: 90 }) });
    r.command(0, { type: 'TOGGLE_READY' });
    expect(() => r.command(0, { type: 'NUDGE' })).toThrow();
    // The human never moves, so the clock plays for them; the computer should win easily.
    for (let i = 0; i < 400 && r.viewFor(0).game!.phase !== 'GAME_OVER'; i++) vi.advanceTimersByTime(30_000);
    expect(r.viewFor(0).game).toMatchObject({ phase: 'GAME_OVER', winner: 1, winReason: 'POINTS' });
    r.command(0, { type: 'REQUEST_REMATCH' });
    expect(r.viewFor(0).game!.phase).toBe('SETUP_DRAFT');
    r.dispose();
  });
  it('is not left alone as host when the human leaves', () => {
    const r = Room.create('CDEFGH', settings(), new Store(':memory:'), { changed: () => {} });
    r.join(randomHex256(), 'A'); r.command(0, { type: 'ADD_BOT', level: 'EASY' });
    expect(r.command(0, { type: 'LEAVE_ROOM' })).toBe('LEFT');
    expect(r.abandoned).toBe(true);
  });
});

describe('shutdown', () => {
  it('does not wait for a connection that went silent', async () => {
    const silent = connect(server.port, '127.0.0.1'); silent.on('error', () => {});
    silent.write('POST / HTTP/1.1\r\nHost: a\r\nContent-Length: 50\r\n\r\nhalf');
    await new Promise((r) => setTimeout(r, 100));
    const t = Date.now(); await server.close();
    expect(Date.now() - t).toBeLessThan(1000);
    await boot();
  });
});
