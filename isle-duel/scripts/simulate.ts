/** Headless soak: bot-vs-bot matches with invariants checked after every single action. */
import { createHash } from 'node:crypto';
import { runMatch } from '../tests/harness';
import type { Settings } from '../src/shared/types';

const games = Number(process.argv[2] ?? 1000);
const started = Date.now();
const turns: number[] = [];
let actions = 0; let stalled = 0;
const phases = new Set<string>();
for (let i = 0; i < games; i++) {
  const settings: Settings = {
    mode: i % 2 ? 'COMPACT' : 'STANDARD', dice: i % 4 < 2 ? 'CLASSIC' : 'BALANCED',
    friendlyRobber: i % 8 < 4, targetVp: i % 16 < 12 ? 10 : 12, turnTimer: 0,
  };
  const seed = createHash('sha256').update(`isle-${process.argv[3] ?? ''}${i}`).digest('hex');
  const r = runMatch(settings, seed);
  r.phases.forEach((p) => phases.add(p));
  actions += r.log.length;
  if (r.state.winner === null) { stalled++; console.log('no winner', i, settings, r.state.turnNumber, r.state.players.map((p) => p.stats)); }
  else turns.push(r.state.turnNumber);
}
turns.sort((a, b) => a - b);
console.log(`${games} matches, ${actions} actions, ${stalled} without a winner, ${((Date.now() - started) / 1000).toFixed(1)}s`);
console.log(`turns: median ${turns[turns.length >> 1]}, p95 ${turns[Math.floor(turns.length * 0.95)]}, max ${turns.at(-1)}`);
console.log('phases visited:', [...phases].join(' '));
process.exit(stalled ? 1 : 0);
