import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { geometry, type Point } from '../shared/hex';
import type { Board as BoardData, GameView, Owner } from '../shared/types';
import { Glyph, TERRAIN, portLabel } from './icons';

export interface Targets { kind: 'vertex' | 'edge' | 'hex'; ids: string[]; piece: 'ROAD' | 'SETTLEMENT' | 'CITY' | 'ROBBER'; owner: Owner; label: string }
export const OWNER_COLOR: Record<Owner, string> = { 0: '#1D4ED8', 1: '#D97706', NA: '#64748B', NB: '#F8FAFC' };

const INK = '#17303A';
const hexPoints = (c: Point, r = 60) =>
  [[0, -60], [52, -30], [52, 30], [0, 60], [-52, 30], [-52, -30]].map(([x, y]) => `${c.x + (x * r) / 60},${c.y + (y * r) / 60}`).join(' ');

// ------------------------------------------------------------ pieces

function Road({ a, b, owner, fresh }: { a: Point; b: Point; owner: Owner; fresh?: boolean }) {
  // Stop short of the corners, so buildings and junctions stay readable.
  const [dx, dy] = [(b.x - a.x) * 0.17, (b.y - a.y) * 0.17];
  const p = { x1: a.x + dx, y1: a.y + dy, x2: b.x - dx, y2: b.y - dy, strokeLinecap: 'round' as const };
  return <g className={fresh ? 'fresh' : undefined}><line {...p} stroke={INK} strokeWidth="17" /><line {...p} stroke="#fff" strokeWidth="14" />
    <line {...p} stroke={OWNER_COLOR[owner]} strokeWidth="10" /></g>;
}
function Building({ at, type, owner, fresh }: { at: Point; type: 'SETTLEMENT' | 'CITY'; owner: Owner; fresh?: boolean }) {
  const d = type === 'CITY' ? 'M-20 17V-6l10-10L0-6v-1h20v24z' : 'M-13 14V-3L0-16 13-3v17z';
  return <g transform={`translate(${at.x} ${at.y})`} strokeLinejoin="round">
    <g className={fresh ? 'fresh' : undefined}><path d={d} fill="none" stroke={INK} strokeWidth="9" /><path d={d} fill={OWNER_COLOR[owner]} stroke="#fff" strokeWidth="4.5" />
    {type === 'CITY' && <path d="M-14 5h8M5 3h9M5 10h9" stroke={owner === 'NB' ? INK : '#fff'} strokeWidth="2.5" />}</g>
  </g>;
}
function Robber({ at }: { at: Point }) {
  return <g transform={`translate(${at.x - 31} ${at.y + 16})`}>
    <path d="M-13 17c0-13 5-17 5-22a8 8 0 1 1 16 0c0 5 5 9 5 22z" fill="#111C22" stroke="#fff" strokeWidth="3" strokeLinejoin="round" />
    <path d="M-7-8h14" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
  </g>;
}

// ------------------------------------------------------------ static map

const Terrain = memo(function Terrain({ board }: { board: BoardData }) {
  const g = geometry(board.mode);
  return <>
    {Object.values(g.hexes).map((h) => <polygon key={h.id} points={hexPoints(h.center, 80)} fill="#3B8391" />)}
    {Object.values(g.hexes).map((h) => <polygon key={h.id} points={hexPoints(h.center, 69)} fill="#F4E9C8" />)}
    {board.ports.map((p) => {
      const e = g.edges[p.edgeId]; const c = g.hexes[e.hexIds[0]].center;
      const at = { x: e.mid.x + (e.mid.x - c.x) * 0.82, y: e.mid.y + (e.mid.y - c.y) * 0.82 };
      return <g key={p.edgeId}>
        <title>{p.type === 'any' ? 'Harbour: any resource 3 to 1' : `Harbour: ${p.type} 2 to 1`}</title>
        {e.vertexIds.map((v) => <line key={v} x1={at.x} y1={at.y} x2={g.vertices[v].pos.x} y2={g.vertices[v].pos.y}
          stroke="#F4E9C8" strokeWidth="5" strokeDasharray="7 5" />)}
        <circle cx={at.x} cy={at.y} r="25" fill="#FBF7EC" stroke={INK} strokeWidth="2.5" />
        {p.type === 'any'
          ? <text x={at.x} y={at.y + 6} textAnchor="middle" fontSize="18" fontWeight="700" fill={INK}>3:1</text>
          : <><g transform={`translate(${at.x - 12} ${at.y - 21})`}><Glyph kind={p.type} /></g>
            <text x={at.x} y={at.y + 18} textAnchor="middle" fontSize="15" fontWeight="700" fill={INK}>{portLabel(p.type)}</text></>}
      </g>;
    })}
    {board.hexes.map((h) => {
      const c = g.hexes[h.id].center;
      const red = h.roll === 6 || h.roll === 8;
      const pips = h.roll ? 6 - Math.abs(7 - h.roll) : 0;
      return <g key={h.id}>
        <title>{h.roll ? `${h.resource}, produces on ${h.roll}` : 'desert'}</title>
        <polygon points={hexPoints(c)} fill={TERRAIN[h.resource]} stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
        <g transform={`translate(${c.x - 17} ${c.y - 47}) scale(1.42)`}><Glyph kind={h.resource} /></g>
        {h.roll && <>
          <circle cx={c.x} cy={c.y + 17} r="20" fill="#FBF7EC" stroke={INK} strokeWidth="1.5" />
          <text x={c.x} y={c.y + 22} textAnchor="middle" fontSize="21" fontWeight="800" fill={red ? '#B42318' : INK}>{h.roll}</text>
          {Array.from({ length: pips }, (_, i) => <circle key={i} cx={c.x + (i - (pips - 1) / 2) * 5.5} cy={c.y + 29} r="1.900" fill={red ? '#B42318' : INK} />)}
        </>}
      </g>;
    })}
  </>;
});

// ------------------------------------------------------------ interactive board

const TAP_SLOP = 9;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function Board({ game, targets, selected, onSelect, onConfirm, onDenied, busy, hint, children }: {
  game: GameView; targets: Targets | null; selected: string | null;
  onSelect(id: string | null): void; onConfirm(id: string): void; onDenied(id: string): void; busy: boolean; hint?: string | null; children?: ReactNode;
}) {
  const geo = geometry(game.board.mode);
  const box = useMemo(() => {
    const pts = Object.values(geo.vertices).map((v) => v.pos);
    const [x0, x1] = [Math.min(...pts.map((p) => p.x)) - 72, Math.max(...pts.map((p) => p.x)) + 72];
    const [y0, y1] = [Math.min(...pts.map((p) => p.y)) - 66, Math.max(...pts.map((p) => p.y)) + 66];
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
  }, [geo]);

  // Pieces already standing when the map opens should not make an entrance.
  const initial = useRef(new Set([...Object.keys(game.roads), ...Object.entries(game.buildings).map(([id, b]) => `${id}${b.type}`)]));
  const wrap = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const world = useRef<SVGGElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const cam = useRef({ x: 0, y: 0, k: 1 });
  const frame = useRef(0);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef({ moved: false, multi: false });
  const [pxPerUnit, setPxPerUnit] = useState(1);
  const [denied, setDenied] = useState<{ id: string; n: number } | null>(null);

  const posOf = useCallback((id: string): Point =>
    geo.vertices[id]?.pos ?? geo.edges[id]?.mid ?? geo.hexes[id].center, [geo]);

  /** Write the camera straight to the DOM: panning never re-renders React. */
  const paint = useCallback(() => {
    const { x, y, k } = cam.current;
    world.current?.setAttribute('transform', `translate(${box.cx + x} ${box.cy + y}) scale(${k}) translate(${-box.cx} ${-box.cy})`);
    const el = pop.current; const m = world.current?.getScreenCTM(); const r = wrap.current?.getBoundingClientRect();
    if (el && m && r && selected && targets) {
      const p = posOf(selected);
      const [sx, sy] = [m.a * p.x + m.e - r.left, m.d * p.y + m.f - r.top];
      const gap = targets.kind === 'hex' ? 60 * m.a : 26;
      const above = sy - gap - el.offsetHeight > 6;
      el.style.left = `${clamp(sx - el.offsetWidth / 2, 6, r.width - el.offsetWidth - 6)}px`;
      el.style.top = `${clamp(above ? sy - gap - el.offsetHeight : sy + gap, 6, r.height - el.offsetHeight - 6)}px`;
    }
  }, [box, posOf, selected, targets]);
  useLayoutEffect(paint);

  const measure = useCallback(() => { const m = world.current?.getScreenCTM(); if (m) setPxPerUnit(m.a); }, []);
  useLayoutEffect(() => {
    measure();
    if (typeof ResizeObserver === 'undefined' || !wrap.current) return;
    const ro = new ResizeObserver(() => { measure(); paint(); });
    ro.observe(wrap.current);
    return () => ro.disconnect();
  }, [measure, paint]);

  const move = (x: number, y: number, k: number) => {
    // The middle of the island always stays inside the frame.
    cam.current = { k, x: clamp(x, -box.w * 0.45 * k, box.w * 0.45 * k), y: clamp(y, -box.h * 0.45 * k, box.h * 0.45 * k) };
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(paint);
  };
  /** Zoom by a factor while keeping the given screen point still. */
  const zoomAt = (f: number, clientX: number, clientY: number) => {
    const m = svg.current!.getScreenCTM()!;
    const { x, y, k } = cam.current;
    const k2 = clamp(k * f, 0.8, 4);
    const [px, py] = [(clientX - m.e) / m.a - box.cx, (clientY - m.f) / m.d - box.cy];
    move(px - ((px - x) * k2) / k, py - ((py - y) * k2) / k, k2);
  };
  const zoomBy = (f: number) => {
    const r = wrap.current!.getBoundingClientRect();
    zoomAt(f, r.left + r.width / 2, r.top + r.height / 2);
    requestAnimationFrame(measure);
  };

  // React attaches wheel listeners passively, which would let the page zoom as well.
  const zoomRef = useRef(zoomAt); zoomRef.current = zoomAt;
  useEffect(() => {
    const el = svg.current!;
    let t: ReturnType<typeof setTimeout>;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomRef.current(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX, e.clientY);
      clearTimeout(t); t = setTimeout(measure, 120);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => { clearTimeout(t); el.removeEventListener('wheel', wheel); };
  }, [measure]);

  const choose = (id: string) => { if (!busy) { if (id === selected) onConfirm(id); else onSelect(id); } };

  /** Pick the legal target closest to the finger, so overlapping touch areas never misfire. */
  const tap = (clientX: number, clientY: number) => {
    if (!targets) return;
    const m = world.current!.getScreenCTM()!;
    const p = { x: (clientX - m.e) / m.a, y: (clientY - m.f) / m.d };
    const reach = targets.kind === 'hex' ? 52 : Math.max(24 / m.a, 18);
    const away = (id: string) => {
      let q = posOf(id);
      if (targets.kind === 'edge') {
        const [a, b] = geo.edges[id].vertexIds.map((v) => geo.vertices[v].pos);
        const t = clamp(((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / ((b.x - a.x) ** 2 + (b.y - a.y) ** 2), 0.2, 0.8);
        q = { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
      }
      return Math.hypot(p.x - q.x, p.y - q.y);
    };
    const nearest = (ids: string[]) => {
      let best: string | null = null; let d = reach;
      for (const id of ids) { const x = away(id); if (x <= d) { best = id; d = x; } }
      return { id: best, d };
    };
    const good = nearest(targets.ids);
    const all = Object.keys(targets.kind === 'edge' ? geo.edges : targets.kind === 'vertex' ? geo.vertices : geo.hexes);
    const bad = nearest(all.filter((id) => !targets.ids.includes(id)));
    // Legal spots get the benefit of the doubt, unless the finger is squarely on a closed one.
    if (good.id && !(bad.id && bad.d * m.a < 6 && good.d * m.a > 11)) { setDenied(null); choose(good.id); return; }
    onSelect(null);
    if (bad.id) { setDenied((x) => ({ id: bad.id!, n: (x?.n ?? 0) + 1 })); onDenied(bad.id); }
  };

  const down = (e: PointerEvent) => {
    if (e.button > 0) return;
    if (!pointers.current.size) gesture.current = { moved: false, multi: false };
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size > 1) gesture.current.multi = true;
    svg.current!.setPointerCapture(e.pointerId);
  };
  const drag = (e: PointerEvent) => {
    const from = pointers.current.get(e.pointerId);
    if (!from) return;
    const to = { x: e.clientX, y: e.clientY };
    const all = [...pointers.current.entries()];
    const scale = svg.current!.getScreenCTM()!.a;
    if (all.length === 1) {
      if (!gesture.current.moved && Math.hypot(to.x - from.x, to.y - from.y) < TAP_SLOP) return;
      gesture.current.moved = true;
      const c = cam.current;
      move(c.x + (to.x - from.x) / scale, c.y + (to.y - from.y) / scale, c.k);
    } else if (all.length === 2) {
      const still = all.find(([id]) => id !== e.pointerId)![1];
      const [d0, d1] = [from, to].map((p) => Math.hypot(p.x - still.x, p.y - still.y));
      const mid = { x: (to.x + still.x) / 2, y: (to.y + still.y) / 2 };
      const c = cam.current;
      cam.current = { ...c, x: c.x + (to.x - from.x) / 2 / scale, y: c.y + (to.y - from.y) / 2 / scale };
      zoomAt(d0 > 0 ? d1 / d0 : 1, mid.x, mid.y);
    }
    pointers.current.set(e.pointerId, to);
  };
  const up = (e: PointerEvent) => {
    if (!pointers.current.delete(e.pointerId)) return;
    if (pointers.current.size) return;
    const { moved, multi } = gesture.current;
    if (e.type === 'pointerup' && !moved && !multi) tap(e.clientX, e.clientY);
    else measure();
  };

  const rolled = game.lastRoll?.turn === game.turnNumber ? game.lastRoll.sum : null;
  const producing = game.board.hexes.filter((h) => h.roll === rolled && h.roll !== null && h.id !== game.robber);

  const describe = (id: string) => {
    const spot = geo.vertices[id] ?? geo.edges[id];
    const near = (spot ? spot.hexIds : [id]).map((h) => game.board.hexes.find((x) => x.id === h)!);
    return `${{ vertex: 'Corner', edge: 'Edge', hex: 'Hex' }[targets!.kind]}: ${near.map((h) => (h.roll ? `${h.resource} ${h.roll}` : 'desert')).join(', ')}`;
  };

  const ghost = selected && targets?.ids.includes(selected) ? selected : null;
  const piece = (id: string) => {
    if (!targets) return null;
    if (targets.piece === 'ROBBER') return <Robber at={posOf(id)} />;
    if (targets.piece === 'ROAD') {
      const [a, b] = geo.edges[id].vertexIds.map((v) => geo.vertices[v].pos);
      return <Road a={a} b={b} owner={targets.owner} />;
    }
    return <Building at={posOf(id)} type={targets.piece} owner={targets.owner} />;
  };

  return <div ref={wrap} className="relative h-full w-full overflow-hidden bg-sea">
    <svg ref={svg} className="board h-full w-full" viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`} role="group" aria-label="Island map"
      onPointerDown={down} onPointerMove={drag} onPointerUp={up} onPointerCancel={up}>
      <g ref={world}>
        <g opacity={targets && targets.kind !== 'hex' ? 0.62 : 1}><Terrain board={game.board} /></g>
        {producing.map((h) => <polygon key={`${h.id}:${game.turnNumber}`} className="paid" points={hexPoints(geo.hexes[h.id].center, 54)} fill="none" stroke="#fff" strokeWidth="7" strokeLinejoin="round" />)}
        {Object.entries(game.roads).map(([id, owner]) => {
          const [a, b] = geo.edges[id].vertexIds.map((v) => geo.vertices[v].pos);
          return <Road key={id} a={a} b={b} owner={owner} fresh={!initial.current.has(id)} />;
        })}
        {!(ghost && targets?.piece === 'ROBBER') && <Robber at={geo.hexes[game.robber].center} />}
        {Object.entries(game.buildings).map(([id, b]) => <Building key={`${id}${b.type}`} at={geo.vertices[id].pos} type={b.type} owner={b.owner} fresh={!initial.current.has(`${id}${b.type}`)} />)}
        {targets && targets.ids.map((id) => {
          const p = posOf(id);
          const [a, b] = targets.kind === 'edge' ? geo.edges[id].vertexIds.map((v) => geo.vertices[v].pos) : [p, p];
          const line = { x1: a.x * 0.78 + b.x * 0.22, y1: a.y * 0.78 + b.y * 0.22, x2: a.x * 0.22 + b.x * 0.78, y2: a.y * 0.22 + b.y * 0.78, strokeLinecap: 'round' as const };
          return <g key={id} className="target" data-target={id} role="button" tabIndex={0} aria-label={describe(id)} opacity={id === ghost ? 0 : 1}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(id); } }}>
            {targets.kind === 'vertex' && <><circle className="halo" cx={p.x} cy={p.y} r={id === hint ? 21 : 13} fill={id === hint ? '#FFC629' : '#fff'} fillOpacity={id === hint ? 1 : 0.85} stroke={INK} strokeWidth="3" />
              <circle cx={p.x} cy={p.y} r={24 / pxPerUnit} fill="transparent" /></>}
            {targets.kind === 'edge' && <><line {...line} stroke={INK} strokeWidth={id === hint ? 21 : 13} /><line className="halo" {...line} stroke={id === hint ? '#FFC629' : '#fff'} strokeWidth={id === hint ? 15 : 8} />
              <line {...line} stroke="transparent" strokeWidth={20 / pxPerUnit} /></>}
            {targets.kind === 'hex' && <polygon className="halo" points={hexPoints(p, 50)} fill="transparent" stroke={id === hint ? '#FFC629' : '#fff'} strokeWidth={id === hint ? 11 : 4} />}
          </g>;
        })}
        {denied && targets && !ghost && <g key={denied.n} className="denied" transform={`translate(${posOf(denied.id).x} ${posOf(denied.id).y})`}>
          <circle r="17" fill="#B42318" stroke="#fff" strokeWidth="3" /><path d="M-7 -7L7 7M7 -7L-7 7" stroke="#fff" strokeWidth="4.500" strokeLinecap="round" /></g>}
        {ghost && <g opacity=".9">{piece(ghost)}</g>}
      </g>
    </svg>
    {ghost && targets && <div ref={pop} className="card absolute z-10 flex gap-1.5 p-1.5" role="dialog" aria-label="Confirm placement">
      <button className="btn btn-on whitespace-nowrap px-4 text-base" disabled={busy} onClick={() => onConfirm(ghost)}>{targets.label}</button>
      <button className="btn px-3.5" aria-label="Cancel" onClick={() => onSelect(null)}>✕</button>
    </div>}
    <div className="absolute bottom-2 right-2 flex flex-col gap-1">
      {([['+', 'Zoom in', () => zoomBy(1.35)], ['−', 'Zoom out', () => zoomBy(1 / 1.35)],
        ['⤢', 'Show the whole island', () => { move(0, 0, 1); requestAnimationFrame(() => requestAnimationFrame(measure)); }]] as const)
        .map(([t, label, fn]) => <button key={t} className={`btn w-11 bg-paper/90 px-0 text-lg ${t === '⤢' ? '' : 'zoom'}`} aria-label={label} onClick={fn}>{t}</button>)}
    </div>
    {children}
  </div>;
}
