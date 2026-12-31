import { createGame, reduce, reduceSystem, totalVp } from '../src/shared/engine';
import { chooseAction, enumerateActions } from '../src/shared/bot';
import { geometry } from '../src/shared/hex';
import { randInt } from '../src/shared/rng';
import { RESOURCES, type Action, type MasterGameState, type Seat, type Settings, type SystemAction } from '../src/shared/types';

export type Logged = { seat: Seat; action: Action } | { seat: null; action: SystemAction };

export function checkInvariants(s: MasterGameState) {
  const bad = (m: string) => { throw new Error(`invariant: ${m} (phase ${s.phase}, turn ${s.turnNumber})`); };
  const g = geometry(s.board.mode);
  ([0, 1] as Seat[]).forEach((seat) => {
    const p = s.players[seat];
    if (RESOURCES.some((r) => p.resources[r] < 0 || !Number.isInteger(p.resources[r]))) bad('hand');
    const mine = Object.values(s.buildings).filter((b) => b.owner === seat);
    if (p.settlementsLeft !== 5 - mine.filter((b) => b.type === 'SETTLEMENT').length || p.settlementsLeft < 0) bad('settlement supply');
    if (p.citiesLeft !== 4 - mine.filter((b) => b.type === 'CITY').length || p.citiesLeft < 0) bad('city supply');
    if (p.roadsLeft !== 15 - Object.values(s.roads).filter((o) => o === seat).length || p.roadsLeft < 0) bad('road supply');
    if (p.tokens < 0) bad('tokens');
  });
  for (const v of Object.keys(s.buildings)) if (g.vertices[v].neighborVertexIds.some((n) => s.buildings[n])) bad('distance rule');
  if (s.phase !== 'GAME_OVER' && s.phase !== 'SETUP_DRAFT' && totalVp(s, s.turn) >= s.settings.targetVp) bad('unclaimed win');
}

export function runMatch(settings: Settings, seed: string, opts: { cap?: number; timeouts?: number } = {}) {
  let s = createGame(settings, seed);
  // The bots' own dice are separate, so that replaying the log needs only the match seed.
  const rng = { seed: seed.split('').reverse().join(''), counter: 0 };
  const log: Logged[] = [];
  const phases = new Set<string>();
  while (s.phase !== 'GAME_OVER' && log.length < (opts.cap ?? 20000)) {
    phases.add(s.phase);
    if (opts.timeouts && randInt(rng, 1000) < opts.timeouts * 1000) {
      s = reduceSystem(s, { type: 'TIMEOUT' });
      log.push({ seat: null, action: { type: 'TIMEOUT' } });
    } else {
      const seats = ([0, 1] as Seat[]).filter((x) => enumerateActions(s, x, { ...rng }).length);
      if (!seats.length) throw new Error(`deadlock in ${s.phase}`);
      // An open offer is answered before the active player moves on.
      const seat = s.offer && seats.includes(s.offer.to) ? s.offer.to : seats[randInt(rng, seats.length)];
      const action = chooseAction(s, seat, rng)!;
      s = reduce(s, seat, action);
      log.push({ seat, action });
    }
    checkInvariants(s);
  }
  return { state: s, log, phases };
}
