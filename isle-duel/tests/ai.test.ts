import { describe, expect, it } from 'vitest';
import { decide, type AiLevel } from '../src/shared/ai';
import { createGame, reduce } from '../src/shared/engine';
import { isAwaited } from '../src/shared/rules';
import { sanitizeStateForPlayer } from '../src/shared/view';
import type { Mode, Seat } from '../src/shared/types';
import { checkInvariants } from './harness';
import { seedOf, settings } from './util';

export function duel(levels: [AiLevel, AiLevel], mode: Mode, seed: string) {
  let s = createGame(settings({ mode }), seedOf(seed), (seed.length % 2) as Seat);
  const rng = { seed: seedOf(`${seed}-ai`), counter: 0 };
  for (let n = 0; s.phase !== 'GAME_OVER'; n++) {
    if (n > 6000) throw new Error(`no end in sight: turn ${s.turnNumber}, ${s.phase}`);
    const seat = ([0, 1] as Seat[]).find((x) => isAwaited(s, x))!;
    // `reduce` throws on any illegal choice, so finishing at all proves every move was legal.
    s = reduce(s, seat, decide(sanitizeStateForPlayer(s, seat), levels[seat], rng));
    checkInvariants(s);
  }
  return s;
}
/** Wins of the first level over the second, changing seats and maps evenly. */
export function series(a: AiLevel, b: AiLevel, games: number) {
  let wins = 0; let turns = 0;
  for (let i = 0; i < games; i++) {
    const swap = i % 2 === 1;
    const s = duel(swap ? [b, a] : [a, b], i % 4 < 2 ? 'STANDARD' : 'COMPACT', `${a}${b}${i}${'x'.repeat(i % 3)}`);
    if (s.winner === (swap ? 1 : 0)) wins++;
    turns += s.turnNumber;
  }
  return { wins, turns: Math.round(turns / games) };
}

describe('computer player', () => {
  it('each level clearly beats the one below, with only legal moves', () => {
    expect(series('HARD', 'MEDIUM', 40).wins).toBeGreaterThan(24);
    expect(series('MEDIUM', 'EASY', 40).wins).toBeGreaterThan(24);
  }, 90_000);
  it('decides from public knowledge: changing the hidden cards changes nothing', () => {
    let s = createGame(settings({ mode: 'STANDARD' }), seedOf('fair'));
    const rng = { seed: seedOf('fair-ai'), counter: 0 };
    for (let n = 0; n < 250 && s.phase !== 'GAME_OVER'; n++) {
      const seat = ([0, 1] as Seat[]).find((x) => isAwaited(s, x))!;
      const twin = structuredClone(s);
      twin.devDeck.reverse();
      twin.players[1 - seat].devCards.forEach((c) => { c.type = 'KNIGHT'; });
      const h = twin.players[1 - seat].resources;
      [h.wood, h.ore, h.sheep, h.wheat] = [h.ore, h.wood, h.wheat, h.sheep];
      const [r1, r2] = [{ ...rng }, { ...rng }];
      const a = decide(sanitizeStateForPlayer(s, seat), 'HARD', r1);
      expect(decide(sanitizeStateForPlayer(twin, seat), 'HARD', r2)).toEqual(a);
      rng.counter = r1.counter;
      s = reduce(s, seat, a);
    }
  });
});
