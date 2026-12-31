import { describe, expect, it } from 'vitest';
import { geometry, generateBoard, hasRedCluster, TOPOLOGY } from '../src/shared/hex';
import { chachaBlock } from '../src/shared/rng';
import { RESOURCES, type Mode } from '../src/shared/types';
import { seedOf } from './util';

describe.each(['STANDARD', 'COMPACT'] as Mode[])('%s board', (mode) => {
  const g = geometry(mode);
  it('has the expected topology and no duplicated corners', () => {
    const [h, v, e] = [g.hexes, g.vertices, g.edges].map((o) => Object.keys(o).length);
    expect([h, v, e]).toEqual(TOPOLOGY[mode]);
    expect(v - e + h).toBe(1); // Euler: one connected island without holes
    const at = Object.values(g.vertices).map((x) => `${x.pos.x},${x.pos.y}`);
    expect(new Set(at).size).toBe(v);
  });
  it('uses whole-number coordinates and cube coordinates that sum to zero', () => {
    for (const v of Object.values(g.vertices)) expect(Number.isInteger(v.pos.x) && Number.isInteger(v.pos.y)).toBe(true);
    for (const h of generateBoard({ seed: seedOf('c'), counter: 0 }, mode).hexes) expect(h.q + h.r + h.s).toBe(0);
  });
  it('generates fair boards: one desert, no touching 6s and 8s, harbours never share a corner', () => {
    for (let i = 0; i < 150; i++) {
      const b = generateBoard({ seed: seedOf(`${mode}${i}`), counter: 0 }, mode);
      expect(b.hexes.filter((h) => h.resource === 'desert')).toHaveLength(1);
      expect(b.hexes.filter((h) => h.roll === null)).toHaveLength(1);
      expect(hasRedCluster(b.hexes)).toBe(false);
      for (const r of RESOURCES) expect(b.ports.filter((p) => p.type === r)).toHaveLength(1);
      const corners = b.ports.flatMap((p) => g.edges[p.edgeId].vertexIds);
      expect(new Set(corners).size).toBe(corners.length);
      expect(b.ports.every((p) => g.edges[p.edgeId].hexIds.length === 1)).toBe(true);
    }
  });
});

it('ChaCha20 matches the RFC 8439 key-stream block', () => {
  // Published vector: all-zero key and nonce, block counter 0.
  const block = chachaBlock(new Uint32Array(8), 0);
  const hex = Buffer.from(block.buffer).toString('hex');
  expect(hex.startsWith('76b8e0ada0f13d90405d6ae55386bd28bdd219b8a08ded1aa836efcc8b770dc7')).toBe(true);
});
