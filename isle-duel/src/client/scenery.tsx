/** Original artwork for the map: painted tiles, coast, boats and number discs. Plain SVG, no filters, so phones stay fast. */
import { memo, type ReactNode } from 'react';
import { geometry, type Geometry, type Point } from '../shared/hex';
import type { Board as BoardData, Port, Resource } from '../shared/types';
import { Glyph, portLabel } from './icons';

const INK = '#17303A';
export const hexPoints = (c: Point, r = 60) =>
  [[0, -60], [52, -30], [52, 30], [0, 60], [-52, 30], [-52, -30]].map(([x, y]) => `${c.x + (x * r) / 60},${c.y + (y * r) / 60}`).join(' ');

type Kind = Resource | 'desert';
/** Ground colours, lit from above. */
const GROUND: Record<Kind, [string, string]> = {
  wood: ['#5FA052', '#2F6B3A'], brick: ['#DE8A5E', '#A9492F'], sheep: ['#B9DF74', '#77B348'],
  wheat: ['#FBD968', '#DD9F25'], ore: ['#B4BFCC', '#6D7B8E'], desert: ['#F6E3AE', '#DDB973'],
};

type Spot = [x: number, y: number, scale?: number];
const scatter = (id: string, spots: Spot[]) => spots.map(([x, y, s = 1], i) => <use key={i} href={`#${id}`} transform={`translate(${x} ${y}) scale(${s})`} />);

/** Everything keeps clear of the number disc, which sits at (0, 12). Listed back to front. */
const SCENE: Record<Kind, ReactNode> = {
  wood: <>
    <path d="M-52-6Q-26-30 0-14T52-8V60H-52z" fill="#3F7F42" />
    {scatter('art-tree', [[-12, -32, 0.9], [11, -34, 0.95], [-29, -20], [27, -20], [0, -17, 1.1], [-41, -4], [41, -3], [-31, 12], [33, 13], [-40, 27, 0.9], [40, 28, 0.9], [-23, 38], [24, 39], [0, 52, 0.95]])}
  </>,
  sheep: <>
    <path d="M-52-10Q-28-38 2-18T52-22V60H-52z" fill="#A3D162" /><path d="M-52 22Q-20 4 10 28T52 20V60H-52z" fill="#8CC455" />
    <g stroke="#8A6239" strokeWidth="2.400" strokeLinecap="round"><path d="M-46-9v-9M-36-14v-9M-26-18v-9M-46-14l20-9M-46-10l20-9" /></g>
    <g stroke="#5F9A3A" strokeWidth="1.800" strokeLinecap="round" fill="none"><path d="M36-2l-2-5M37-2v-6M38-2l2-5M-42 22l-2-5M-41 22v-6M-40 22l2-5M4 50l-2-5M5 50v-6M6 50l2-5M-4-43l-2-5M-3-43v-6M-2-43l2-5" /></g>
    {scatter('art-sheep', [[4, -27, 1.1], [32, -12, 0.95], [-33, 6, 1.05], [33, 24, 1.05], [-17, 41]])}
  </>,
  wheat: <>
    <g fill="none" stroke="#C98B1B" strokeWidth="2" opacity=".55"><path d="M-52-18Q0-40 52-18M-52-4Q0-26 52-4M-52 12Q0-8 52 12M-52 28Q0 10 52 28M-52 44Q0 28 52 44" /></g>
    {scatter('art-wheat', [[-10, -34], [2, -36], [13, -33], [-28, -20], [-16, -21], [-4, -22], [8, -22], [20, -21], [31, -19], [-42, -2], [-31, -4], [32, -4], [43, -2], [-41, 15], [-30, 14], [31, 14], [42, 15], [-39, 31, 0.95], [-27, 33], [28, 33], [39, 31, 0.95], [-14, 45], [-2, 48], [11, 46]])}
  </>,
  brick: <>
    <path d="M-52-2Q-38-40-16-32T10-22Q28-44 52-12V60H-52z" fill="#C4623F" /><path d="M10-22Q28-44 52-12V8Q34-22 10-22z" fill="#DB8156" />
    <path d="M-52 20Q-30-14-8 2T30 0T52 14V60H-52z" fill="#B4532F" />
    <g fill="none" stroke="#8E3A22" strokeWidth="2.200" strokeLinecap="round" opacity=".6"><path d="M-46-6Q-34-30-16-24M-40 2Q-30-16-16-14M20-18Q32-30 46-10M-46 26Q-36 10-26 10M30 10Q42 8 48 20" /></g>
    {scatter('art-brick', [[-13, -19], [1, -19], [-6, -27], [-38, 18, 0.9], [-26, 32], [-12, 41], [-19, 33], [27, 36], [13, 41], [34, 27, 0.9], [20, 32]])}
  </>,
  ore: <>
    <path d="M-52-2L-32-32-16-14 0-54 20-20 34-36 52-8V60H-52z" fill="#7C899B" />
    <path d="M0-54L20-20 34-36 52-8V12L26-6 8-2z" fill="#5C697B" /><path d="M-32-32l8 9-4 24-24-3z" fill="#939FB0" />
    <path d="M0-54L-9-32l5-3 4 6 5-6 6 2z" fill="#fff" /><path d="M-32-32l-7 11 5-2 4 4 5-4z" fill="#fff" /><path d="M34-36l-7 9 5-1 4 4 5-3z" fill="#E8EEF5" />
    <path d="M-52 20l18-16 14 14 20 24 20-24 14-14 18 14V60H-52z" fill="#66738550" />
    {scatter('art-rock', [[-36, 14], [37, 14], [-27, 34, 1.15], [28, 35, 1.1], [0, 48]])}
  </>,
  desert: <>
    <path d="M-52-8Q-22-34 6-14T52-14V60H-52z" fill="#EBCB88" /><path d="M-52 18Q-16-6 16 18T52 14V60H-52z" fill="#E0B970" />
    <path d="M-52 40Q-18 22 10 40T52 36V60H-52z" fill="#D3A75C" />
    <g fill="none" stroke="#C29347" strokeWidth="1.800" strokeLinecap="round" opacity=".7"><path d="M-34-12q10-8 20-3M12 4q12 6 22 1M-20 30q10-5 20 1M8 48q8 4 16 0" /></g>
    {scatter('art-cactus', [[14, -17, 1.15], [35, 20, 0.9], [-8, 43, 0.75]])}
  </>,
};

/** Shapes and gradients reused by every tile. */
export const ArtDefs = memo(function ArtDefs() {
  return <defs>
    <radialGradient id="art-sea" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="620">
      <stop offset="0" stopColor="#2B93A8" /><stop offset=".55" stopColor="#1D7189" /><stop offset="1" stopColor="#0F4659" /></radialGradient>
    <pattern id="art-waves" width="92" height="56" patternUnits="userSpaceOnUse">
      <path d="M6 14q7-7 14 0t14 0M52 40q7-7 14 0t14 0" fill="none" stroke="#BDE9EE" strokeWidth="2.200" strokeLinecap="round" opacity=".3" /></pattern>
    <linearGradient id="art-disc" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#FFFDF3" /><stop offset="1" stopColor="#F0DDB0" /></linearGradient>
    {(Object.keys(GROUND) as Kind[]).map((k) => <linearGradient key={k} id={`art-ground-${k}`} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stopColor={GROUND[k][0]} /><stop offset="1" stopColor={GROUND[k][1]} /></linearGradient>)}
    <clipPath id="art-hex"><polygon points={hexPoints({ x: 0, y: 0 }, 55)} /></clipPath>

    <g id="art-tree"><ellipse cx="2" cy="6" rx="10" ry="3" fill="#173F25" opacity=".45" /><path d="M-1.500 2h3v5h-3z" fill="#4A3120" />
      <path d="M0-21-8-8h3.500L-11 3h22L4.500-8H8z" fill="#2F7A3E" /><path d="M0-21 8-8H4.500L11 3H0z" fill="#1F5A2E" /><path d="M0-21-4-14.500-1-15z" fill="#7CC06A" /></g>
    <g id="art-sheep"><ellipse cx="0" cy="8" rx="11" ry="2.500" fill="#3F6E25" opacity=".4" /><path d="M-5 3v5M5 3v5" stroke="#3A3330" strokeWidth="2.400" strokeLinecap="round" />
      <path d="M-8 5a5 5 0 0 1-1-9A5 5 0 0 1-2-8a5.500 5.500 0 0 1 8 2A5 5 0 0 1 8 5z" fill="#fff" /><path d="M-8 5a5 5 0 0 1-2.500-3C-4 4 4 4 11 1A4.500 4.500 0 0 1 8 5z" fill="#CFD8D3" />
      <ellipse cx="11" cy="-3" rx="4" ry="4.800" fill="#3A3330" /><path d="M7.500-6-.5 0" stroke="none" /><circle cx="12" cy="-4" r=".9" fill="#fff" /></g>
    <g id="art-wheat"><path d="M0 8V-6" stroke="#A56E12" strokeWidth="1.800" strokeLinecap="round" />
      <path d="M0-16c2.500 3 2.500 5 0 8-2.500-3-2.500-5 0-8zM0-5c0-3.500 2-5 5-5.500C5-7 3.500-5 0-5zM0-5c0-3.500-2-5-5-5.500C-5-7-3.500-5 0-5zM0 1c0-3.500 2-5 5-5.500C5-1 3.500 1 0 1zM0 1c0-3.500-2-5-5-5.500C-5-1-3.500 1 0 1z" fill="#FFE98C" stroke="#B87A14" strokeWidth=".9" /></g>
    <g id="art-brick"><path d="M-7-1 -4-5H9L7-1z" fill="#F3AE88" /><path d="M-7-1H7v7H-7z" fill="#D9714A" /><path d="M7-1 9-5V2L7 6z" fill="#8E3A22" /><path d="M-7-1H7v7H-7z" fill="none" stroke="#7C2F1A" strokeWidth=".9" /></g>
    <g id="art-rock"><ellipse cx="1" cy="7" rx="13" ry="3" fill="#2E3947" opacity=".4" /><path d="M-12 7-8-4 0-9 9-3 12 7z" fill="#A3AFBF" /><path d="M0-9 9-3 12 7H2z" fill="#5F6C7F" /><path d="M-8-4 0-9l1 7z" fill="#DCE4EE" />
      <path d="M-4 5l2-5 3 1 1 4z" fill="#7FD3F0" stroke="#2E6E8E" strokeWidth=".8" /></g>
    <g id="art-cactus"><ellipse cx="2" cy="7" rx="10" ry="2.500" fill="#8A6528" opacity=".45" />
      <path d="M0 6V-13M0-1h-7v-6M0-4h7v-5" fill="none" stroke="#3B7A45" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" /><path d="M-1 4V-13" stroke="#7DBB70" strokeWidth="1.400" strokeLinecap="round" /></g>

    {(Object.keys(SCENE) as Kind[]).map((k) => <g key={k} id={`art-tile-${k}`}>
      <polygon points={hexPoints({ x: 0, y: 4 }, 56)} fill={GROUND[k][1]} /><polygon points={hexPoints({ x: 0, y: 4 }, 56)} fill="#000" opacity=".3" />
      <polygon points={hexPoints({ x: 0, y: 0 }, 56)} fill={`url(#art-ground-${k})`} />
      <g clipPath="url(#art-hex)">{SCENE[k]}</g>
      <polygon points={hexPoints({ x: 0, y: 0 }, 54.5)} fill="none" stroke="#fff" strokeWidth="2" opacity=".38" /></g>)}
  </defs>;
});

export const portAt = (g: Geometry, p: Port): Point => {
  const e = g.edges[p.edgeId]; const c = g.hexes[e.hexIds[0]].center;
  return { x: e.mid.x + (e.mid.x - c.x) * 0.64, y: e.mid.y + (e.mid.y - c.y) * 0.64 };
};

function Boat({ at, type }: { at: Point; type: Port['type'] }) {
  return <g transform={`translate(${at.x} ${at.y})`}>
    <ellipse cx="0" cy="19" rx="25" ry="5" fill="#0B3646" opacity=".4" />
    <path d="M-23 9H23Q19 21 9 21H-9Q-19 21-23 9z" fill="#8A5A30" stroke={INK} strokeWidth="2" strokeLinejoin="round" /><path d="M-20 13H20" stroke="#C08A50" strokeWidth="2" />
    <path d="M-18-24Q0-29 18-24Q22-8 18 9Q0 5-18 9Q-22-8-18-24z" fill="#FFF8E3" stroke={INK} strokeWidth="2" strokeLinejoin="round" />
    {type === 'any'
      ? <text y="-2" textAnchor="middle" fontSize="19" fontWeight="800" fill={INK}>3:1</text>
      : <><g transform="translate(-10 -27) scale(.83)"><Glyph kind={type} /></g><text y="4" textAnchor="middle" fontSize="13" fontWeight="800" fill={INK}>{portLabel(type)}</text></>}
  </g>;
}

export const Scenery = memo(function Scenery({ board }: { board: BoardData }) {
  const g = geometry(board.mode);
  const hexes = Object.values(g.hexes);
  const layer = (r: number, color: string, dy = 0, round = 14) => hexes.map((h) =>
    <polygon key={`${r}${dy}${h.id}`} points={hexPoints({ x: h.center.x, y: h.center.y + dy }, r)} fill={color} stroke={color} strokeWidth={round} strokeLinejoin="round" />);
  return <>
    <rect x="-3000" y="-3000" width="6000" height="6000" fill="url(#art-sea)" /><rect x="-3000" y="-3000" width="6000" height="6000" fill="url(#art-waves)" />
    {layer(84, '#3AA3B2', 3)}{layer(72, '#7CCFCC', 3)}{layer(64, '#E9F7F0', 5)}{layer(60, '#A67C48', 8)}{layer(60, '#F2DFAE')}
    {board.ports.map((p) => {
      const at = portAt(g, p);
      return <g key={p.edgeId}>
        <title>{p.type === 'any' ? 'Harbour: any resource 3 to 1' : `Harbour: ${p.type} 2 to 1`}</title>
        {g.edges[p.edgeId].vertexIds.map((v) => {
          const q = g.vertices[v].pos; const line = { x1: at.x, y1: at.y + 6, x2: q.x, y2: q.y };
          return <g key={v}><line {...line} stroke="#5E3D20" strokeWidth="9" /><line {...line} stroke="#C4935A" strokeWidth="6" strokeDasharray="4 2" /></g>;
        })}
        <Boat at={at} type={p.type} />
      </g>;
    })}
    {board.hexes.map((h) => {
      const c = g.hexes[h.id].center;
      const color = h.roll === 6 || h.roll === 8 ? '#C01F1F' : INK;
      const pips = h.roll ? 6 - Math.abs(7 - h.roll) : 0;
      // Mirroring every other tile keeps neighbours of one kind from looking stamped.
      return <g key={h.id} transform={`translate(${c.x} ${c.y})`}>
        <title>{h.roll ? `${h.resource}, produces on ${h.roll}` : 'desert'}</title>
        <use href={`#art-tile-${h.resource}`} transform={(h.q + h.r) % 2 ? 'scale(-1 1)' : undefined} />
        {h.roll && <g transform="translate(0 12)">
          <circle cx="1" cy="4" r="21" fill="#1B2A20" opacity=".35" /><circle cy="2" r="20" fill="#B8935A" /><circle r="20" fill="url(#art-disc)" stroke="#8C6A3A" strokeWidth="1.400" />
          <text y="5" textAnchor="middle" fontSize="23" fontWeight="800" fill={color}>{h.roll}</text>
          {Array.from({ length: pips }, (_, i) => <circle key={i} cx={(i - (pips - 1) / 2) * 5.6} cy="11.500" r="2.100" fill={color} />)}
        </g>}
      </g>;
    })}
  </>;
});
