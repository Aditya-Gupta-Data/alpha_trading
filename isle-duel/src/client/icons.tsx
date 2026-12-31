/** Original line-and-shape artwork, drawn in a 24×24 box so it works in the board and in the UI. */
import type { DevCardType, PortType, Resource } from '../shared/types';

export const TERRAIN: Record<Resource | 'desert', string> = {
  wood: '#5B8C55', brick: '#BC6248', sheep: '#A9C872', wheat: '#E8C04F', ore: '#98A2B1', desert: '#E9D8AC',
};

export function Glyph({ kind }: { kind: Resource | 'desert' }) {
  const line = { stroke: '#17303A', strokeWidth: 1.4, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };
  switch (kind) {
    case 'wood': return <g {...line} fill="#2F5D3A">
      <path d="M8 19v3M17 19v3" /><path d="M8 2 3 11h2.500L2 19h12l-3.500-8H13z" /><path d="m17 7-3.600 6.500h1.700L13 19h9l-2.200-5.500h1.500z" />
    </g>;
    case 'brick': return <g {...line} fill="#E08A6D">
      <path d="M2 15h9v6H2zM13 15h9v6h-9zM7.500 8h9v6h-9z" /><path d="M10 3h9v4h-9z" />
    </g>;
    case 'sheep': return <g {...line} fill="#FFFDF5">
      <path d="M8 17v4M15 17v4" /><path d="M6 17a4 4 0 0 1-1.500-7A4 4 0 0 1 11 7a4.500 4.500 0 0 1 7 3.500A3.600 3.600 0 0 1 17 17z" />
      <path d="M17 8.500c2.500-1 5 .5 5 2.500s-1.500 3.500-3.500 3S16 9 17 8.500z" fill="#17303A" />
    </g>;
    case 'wheat': return <g {...line} fill="#F7DE8B">
      <path d="M12 22V9M12 22C10 18 8 17 5 16M12 22c2-4 4-5 7-6" fill="none" />
      <path d="M12 2c2 2 2 4 0 6-2-2-2-4 0-6zM12 9c0-2.500 2-3.500 4.500-3.500C16.500 8 15 9.500 12 9zM12 9c0-2.500-2-3.500-4.500-3.500C7.500 8 9 9.500 12 9zM12 14c0-2.500 2-3.500 4.500-3.500C16.500 13 15 14.500 12 14zM12 14c0-2.500-2-3.500-4.500-3.500C7.500 13 9 14.500 12 14z" />
    </g>;
    case 'ore': return <g {...line} fill="#D5DBE4">
      <path d="M1.500 21 9 6l4.500 8L16 10l6.500 11z" /><path d="m9 6-2.500 5 2.500 1.500 2-2.200z" fill="#fff" /><path d="M9 12.500 8 17M16 10l-.5 6" fill="none" />
    </g>;
    case 'desert': return <g {...line} fill="none">
      <circle cx="17" cy="7" r="3" fill="#F3B95F" /><path d="M2 14c4-4 7-3 10 0s6 3 10 0M2 19c4-3 7-2 10 0s6 2 10 0" />
    </g>;
  }
}

export const ResIcon = ({ kind, size = 24 }: { kind: Resource; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden><Glyph kind={kind} /></svg>
);

const CARD_PATH: Record<DevCardType, string> = {
  KNIGHT: 'M12 2 4 5v6c0 5 3.500 9 8 11 4.500-2 8-6 8-11V5zM12 6v11M8 10h8',
  VP: 'm12 3 2.700 5.800 6.300.8-4.600 4.300 1.200 6.300L12 17.100 6.400 20.200l1.200-6.300L3 9.600l6.300-.8z',
  ROAD_BUILDING: 'M5 21 9 3h6l4 18M12 6v3M12 12v3M12 18v3',
  YEAR_OF_PLENTY: 'M5 10h14l-2 11H7zM8 10c0-5 8-5 8 0M12 13v5M9.500 15.500h5',
  MONOPOLY: 'M3 18h18v3H3zM4 15 3 6l5 4 4-7 4 7 5-4-1 9z',
};
export const CardIcon = ({ kind, size = 24 }: { kind: DevCardType; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinejoin="round" strokeLinecap="round" aria-hidden><path d={CARD_PATH[kind]} /></svg>
);

export const portLabel = (t: PortType) => (t === 'any' ? '3:1' : '2:1');

const PIPS: Record<number, [number, number][]> = {
  1: [[12, 12]], 2: [[7, 7], [17, 17]], 3: [[7, 7], [12, 12], [17, 17]], 4: [[7, 7], [17, 7], [7, 17], [17, 17]],
  5: [[7, 7], [17, 7], [12, 12], [7, 17], [17, 17]], 6: [[7, 6], [7, 12], [7, 18], [17, 6], [17, 12], [17, 18]],
};
export const Die = ({ n, size = 30 }: { n: number; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
    <rect x="1" y="1" width="22" height="22" rx="5" fill="#fff" stroke="#17303A" strokeWidth="1.500" />
    {PIPS[n].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="2.200" fill="#17303A" />)}
  </svg>
);
