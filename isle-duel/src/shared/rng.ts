/**
 * Deterministic but cryptographically strong randomness.
 *
 * The seed is 256 random bits; numbers come from the ChaCha20 block function in counter
 * mode. Dice cannot be predicted from earlier dice, yet (seed, counter) replays exactly.
 * The seed therefore must never leave the server while a match is running.
 */
const rotl = (x: number, n: number) => (x << n) | (x >>> (32 - n));

export function chachaBlock(key: Uint32Array, counter: number): Uint32Array {
  const init = new Uint32Array(16);
  init.set([0x61707865, 0x3320646e, 0x79622d32, 0x6b206574]);
  init.set(key, 4);
  init[12] = counter;
  const x = new Uint32Array(init);
  const qr = (a: number, b: number, c: number, d: number) => {
    x[a] += x[b]; x[d] = rotl(x[d] ^ x[a], 16);
    x[c] += x[d]; x[b] = rotl(x[b] ^ x[c], 12);
    x[a] += x[b]; x[d] = rotl(x[d] ^ x[a], 8);
    x[c] += x[d]; x[b] = rotl(x[b] ^ x[c], 7);
  };
  for (let i = 0; i < 10; i++) {
    qr(0, 4, 8, 12); qr(1, 5, 9, 13); qr(2, 6, 10, 14); qr(3, 7, 11, 15);
    qr(0, 5, 10, 15); qr(1, 6, 11, 12); qr(2, 7, 8, 13); qr(3, 4, 9, 14);
  }
  for (let i = 0; i < 16; i++) x[i] += init[i];
  return x;
}

export interface RngState { seed: string; counter: number }

function keyOf(seed: string): Uint32Array {
  if (!/^[0-9a-f]{64}$/.test(seed)) throw new Error('seed must be 64 hex characters');
  // Little-endian words, as in RFC 8439.
  return Uint32Array.from({ length: 8 }, (_, i) => {
    const b = [0, 1, 2, 3].map((j) => parseInt(seed.slice(i * 8 + j * 2, i * 8 + j * 2 + 2), 16));
    return b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24);
  });
}

function nextU32(rng: RngState): number {
  const n = rng.counter++;
  return chachaBlock(keyOf(rng.seed), Math.floor(n / 16))[n % 16];
}

/** Uniform integer in [0, n), free of modulo bias. */
export function randInt(rng: RngState, n: number): number {
  const limit = 2 ** 32 - (2 ** 32 % n);
  for (;;) {
    const v = nextU32(rng);
    if (v < limit) return v % n;
  }
}

export const pick = <T>(rng: RngState, list: readonly T[]): T => list[randInt(rng, list.length)];

/** Fisher-Yates; returns a new array. */
export function shuffle<T>(rng: RngState, list: readonly T[]): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randInt(rng, i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** 256 random bits as hex. Used for match seeds and for guest session tokens. */
export function randomHex256(): string {
  const b = new Uint8Array(32);
  globalThis.crypto.getRandomValues(b);
  return Array.from(b, (v) => v.toString(16).padStart(2, '0')).join('');
}
