/** Rebuild a recorded match from its seed and actionLog: npm run replay -- CODE [match] [db] */
import { createGame, reduce, reduceSystem, totalVp } from '../src/shared/engine';
import { Store } from '../src/server/store';
import type { Action, Seat, SystemAction } from '../src/shared/types';

const [code, no = '1', db = 'var/isle-duel.sqlite'] = process.argv.slice(2);
if (!code) { console.error('usage: npm run replay -- ROOMCODE [match number] [database path]'); process.exit(2); }
const m = new Store(db).match(code.toUpperCase(), Number(no));
if (!m) { console.error('No such match.'); process.exit(1); }
let s = createGame(m.settings, m.seed, m.firstSeat);
m.actionLog.forEach((e, i) => {
  console.log(String(i + 1).padStart(4), new Date(e.at).toISOString(), e.seat ?? 'server', JSON.stringify(e.action));
  s = e.seat === null ? reduceSystem(s, e.action as SystemAction) : reduce(s, e.seat as Seat, e.action as Action);
});
console.log(`\nphase ${s.phase}, turn ${s.turnNumber}, points ${totalVp(s, 0)}-${totalVp(s, 1)}, winner ${s.winner ?? 'none yet'}`);
