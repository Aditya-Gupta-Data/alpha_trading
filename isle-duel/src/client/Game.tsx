import { useEffect, useMemo, useRef, useState } from 'react';
import { CLAIM_AFTER_SECONDS, GRACE_SECONDS } from '../shared/protocol';
import {
  COSTS, RESOURCE_LABEL, covers, currentSetupStep, isAwaited, legalCities, legalRoads, legalRobberHexes,
  legalSettlements, legalSetupTargets, neutralTargets, other,
} from '../shared/rules';
import { FACTIONS, RESOURCES, type Action, type Faction, type GameView, type Hand, type Seat } from '../shared/types';
import { Board, OWNER_COLOR, type Targets } from './Board';
import { CardsDialog, DiscardDialog, GameOverDialog, MonopolyDialog, OfferDialog, PlentyDialog, TradeDialog } from './dialogs';
import { Die, ResIcon, TERRAIN } from './icons';
import { chime, isMuted, setMuted } from './sound';
import type { Table } from './table';
import { Dialog, Rules, useNow } from './ui';

type Build = 'ROAD' | 'SETTLEMENT' | 'CITY';
const FACTION_LABEL: Record<Faction, string> = { NA: 'Alpha (slate)', NB: 'Beta (white)' };

export function Game({ t, quit }: { t: Table; quit(): void }) {
  const g = t.room.game!;
  const you = g.you;
  const me = g.players[you];
  const names = t.room.seats.map((s, i) => s?.name ?? `Player ${i + 1}`) as [string, string];
  const mine = g.turn === you;
  const [build, setBuild] = useState<Build | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [faction, setFaction] = useState<Faction>('NA');
  const [panel, setPanel] = useState<'trade' | 'cards' | 'log' | 'rules' | null>(null);
  const [statsOpen, setStatsOpen] = useState(true);
  const [muted, mute] = useState(isMuted);

  // A new phase or turn makes any half-finished choice meaningless.
  const moment = `${g.phase}:${g.turnNumber}:${g.setupIndex}:${you}:${g.freeRoads}`;
  useEffect(() => { setBuild(null); setSelected(null); setPanel(null); }, [moment]);
  useEffect(() => { setSelected(null); }, [build, faction]);
  useEffect(() => { if (g.phase === 'GAME_OVER') setStatsOpen(true); }, [g.phase]);

  // Neutral factions: default to one that can actually move.
  const usable = g.phase === 'NEUTRAL_PLACEMENT' && mine ? FACTIONS.filter((f) => neutralTargets(g, g.neutralNeed!, f).length) : [];
  const nf = usable.includes(faction) ? faction : usable[0] ?? faction;

  const [targets, toAction] = useMemo((): [Targets | null, (id: string) => Action] => {
    const none: [null, () => Action] = [null, () => ({ type: 'END_TURN' })];
    if (!mine) return none;
    switch (g.phase) {
      case 'SETUP_DRAFT': {
        const step = currentSetupStep(g); const road = step.kind === 'ROAD';
        return [{ kind: road ? 'edge' : 'vertex', ids: legalSetupTargets(g), piece: step.kind, owner: step.owner, label: road ? 'Place road' : 'Place settlement' },
          (id) => (road ? { type: 'PLACE_SETUP_ROAD', edgeId: id } : { type: 'PLACE_SETUP_SETTLEMENT', vertexId: id })];
      }
      case 'ROBBER_PLACEMENT':
        return [{ kind: 'hex', ids: legalRobberHexes(g), piece: 'ROBBER', owner: you, label: 'Move robber here' }, (id) => ({ type: 'MOVE_ROBBER', hexId: id })];
      case 'ROAD_BUILDING_FREE':
        return [{ kind: 'edge', ids: legalRoads(g, you), piece: 'ROAD', owner: you, label: 'Place free road' }, (id) => ({ type: 'PLACE_FREE_ROAD', edgeId: id })];
      case 'NEUTRAL_PLACEMENT': {
        const kind = g.neutralNeed!;
        return [{ kind: kind === 'ROAD' ? 'edge' : 'vertex', ids: neutralTargets(g, kind, nf), piece: kind, owner: nf, label: `Place neutral ${kind.toLowerCase()}` },
          (id) => ({ type: 'PLACE_NEUTRAL_PIECE', faction: nf, targetId: id })];
      }
      case 'MAIN_TURN':
        if (build === 'ROAD') return [{ kind: 'edge', ids: legalRoads(g, you), piece: 'ROAD', owner: you, label: 'Confirm build' }, (id) => ({ type: 'BUILD_ROAD', edgeId: id })];
        if (build === 'SETTLEMENT') return [{ kind: 'vertex', ids: legalSettlements(g, you), piece: 'SETTLEMENT', owner: you, label: 'Confirm build' }, (id) => ({ type: 'BUILD_SETTLEMENT', vertexId: id })];
        if (build === 'CITY') return [{ kind: 'vertex', ids: legalCities(g, you), piece: 'CITY', owner: you, label: 'Confirm build' }, (id) => ({ type: 'BUILD_CITY', vertexId: id })];
        return none;
      default: return none;
    }
  }, [g, mine, you, build, nf]);

  const confirm = (id: string) => { t.act(toAction(id)); setSelected(null); setBuild(null); };

  // Sound and title: tell a player whose tab is in the background that it is their move.
  const awaited = isAwaited(g, you);
  const was = useRef(awaited);
  useEffect(() => { if (awaited && !was.current && !t.local) chime('turn'); was.current = awaited; }, [awaited, t.local]);
  useEffect(() => {
    if (!awaited || t.local) { document.title = 'Isle Duel'; return; }
    let on = true;
    const tick = () => { document.title = on && document.hidden ? '[YOUR TURN] Isle Duel' : 'Isle Duel'; on = !on; };
    tick();
    const id = setInterval(tick, 1000);
    return () => { clearInterval(id); document.title = 'Isle Duel'; };
  }, [awaited, t.local]);

  // Float the change over each resource whenever the hand moves.
  const [gain, setGain] = useState<{ key: number; by: Partial<Hand> }>({ key: 0, by: {} });
  const had = useRef(me.resources!);
  useEffect(() => {
    const by = Object.fromEntries(RESOURCES.map((r) => [r, me.resources![r] - had.current[r]]));
    had.current = me.resources!;
    if (Object.values(by).some(Boolean)) setGain((x) => ({ key: x.key + 1, by }));
  }, [me.resources]);

  const main = mine && g.phase === 'MAIN_TURN';
  const buildButton = (kind: Build, label: string, left: number, spots: () => string[]) => {
    const why = !main ? '' : !left ? 'None left' : !covers(me.resources!, COSTS[kind]) ? 'Need cards' : !spots().length ? 'No spot' : null;
    return <button key={kind} className={`btn flex-col gap-0 px-1 ${build === kind ? 'btn-on' : ''}`} aria-pressed={build === kind}
      disabled={why !== null || t.busy} onClick={() => setBuild(build === kind ? null : kind)}>
      <span>{label}</span>{why && <span className="text-[11px] font-normal leading-none">{why}</span>}</button>;
  };
  const canBuy = covers(me.resources!, COSTS.DEV_CARD) && g.devDeckRemaining > 0;
  const log = <ol className="space-y-1 text-sm">
    {[...g.log].reverse().map((e) => <li key={e.id} className="leading-snug">
      {e.seat !== null && <b className={e.seat ? 'text-[#9A5304]' : 'text-seat0'}>{names[e.seat]} </b>}{e.text}</li>)}</ol>;
  const last = g.log.at(-1);

  return <div className="table-grid">
    <header style={{ gridArea: 'players' }} className="bg-deep px-2 pb-1.5" >
      <div style={{ height: 'max(6px, env(safe-area-inset-top))' }} />
      <div className="grid grid-cols-2 gap-1.5">{([0, 1] as Seat[]).map((s) => <PlayerCard key={s} g={g} seat={s} name={names[s]} you={s === you && !t.local} />)}</div>
    </header>

    <main style={{ gridArea: 'board' }} className="relative min-h-0">
      <Board game={g} targets={targets} selected={selected} onSelect={setSelected} onConfirm={confirm} busy={t.busy}>
        <Banner t={t} opponent={other(you)} name={names[other(you)]} />
      </Board>
    </main>

    <section style={{ gridArea: 'dock', paddingBottom: 'max(8px, env(safe-area-inset-bottom))' }} aria-label="Your controls"
      className="flex min-h-0 flex-col gap-2 overflow-y-auto bg-paper px-2 pt-2 min-[960px]:px-3">
      <Prompt t={t} g={g} names={names} build={build} />


      <div className="grid shrink-0 grid-cols-5 gap-1.5" aria-label="Your resources">
        {RESOURCES.map((r) => <div key={r} className={`relative flex items-center justify-center gap-1 rounded-md border border-ink/30 py-1 ${me.resources![r] ? '' : 'opacity-45'}`} style={{ background: TERRAIN[r] }}
          aria-label={`${RESOURCE_LABEL[r]}: ${me.resources![r]}`} data-res={r}><ResIcon kind={r} size={26} /><b className="text-lg tabular-nums">{me.resources![r]}</b>
          {!!gain.by[r] && <span key={gain.key} aria-hidden className={`gain pointer-events-none absolute -top-2 right-0 rounded-full px-1.5 text-xs font-bold text-white ${gain.by[r]! > 0 ? 'bg-[#2F6B3A]' : 'bg-alarm'}`}>{gain.by[r]! > 0 ? '+' : '−'}{Math.abs(gain.by[r]!)}</span>}</div>)}
      </div>

      {/* Every variant of this block is equally tall, so the map never shifts under a finger. */}
      {usable.length > 0 ? <div className="flex h-[94px] shrink-0 gap-1.5">{FACTIONS.map((f) =>
        <button key={f} className={`btn flex-1 text-base ${nf === f ? 'btn-on' : ''}`} aria-pressed={nf === f} disabled={!usable.includes(f)} onClick={() => setFaction(f)}>
          <span className="inline-block h-5 w-5 rounded-sm border-2 border-ink" style={{ background: OWNER_COLOR[f] }} />{FACTION_LABEL[f]}</button>)}</div>
        : mine && g.phase === 'PRE_ROLL'
        ? <div className="flex h-[94px] shrink-0 gap-1.5">
          <button className="btn btn-main flex-1 text-xl" disabled={t.busy} onClick={() => t.act({ type: 'ROLL_DICE' })}>Roll dice</button>
          <button className="btn" onClick={() => setPanel('cards')}>Cards ({me.devCardCount})</button></div>
        : <div className="tight grid h-[94px] shrink-0 grid-cols-4 grid-rows-2 gap-1.5">
          {buildButton('ROAD', 'Road', me.roadsLeft, () => legalRoads(g, you))}
          {buildButton('SETTLEMENT', 'Settle', me.settlementsLeft, () => legalSettlements(g, you))}
          {buildButton('CITY', 'City', me.citiesLeft, () => legalCities(g, you))}
          <button className="btn flex-col gap-0 px-1" disabled={!main || !canBuy || t.busy} onClick={() => t.act({ type: 'BUY_DEV_CARD' })}><span>Buy card</span>
            {main && !canBuy && <span className="text-[11px] font-normal leading-none">{g.devDeckRemaining ? 'Need cards' : 'None left'}</span>}</button>
          <button className="btn px-1" disabled={!main || !!g.offer} onClick={() => setPanel('trade')}>Trade</button>
          <button className="btn px-1" onClick={() => setPanel('cards')}>Cards ({me.devCardCount})</button>
          <button className="btn btn-main col-span-2" disabled={!main || t.busy} onClick={() => t.act({ type: 'END_TURN' })}>End turn</button>
        </div>}

      <div className="flex items-center gap-3 text-sm">
        <button className="min-h-[32px] min-w-0 flex-1 truncate text-left text-soft underline decoration-dotted underline-offset-2 min-[960px]:invisible" onClick={() => setPanel('log')}>
          {last && last.seat !== null && names[last.seat]} {last?.text}</button>
        <button className="min-h-[32px] font-semibold underline underline-offset-2" onClick={() => setPanel('rules')}>Rules</button>
        <button className="min-h-[32px] font-semibold underline underline-offset-2" onClick={() => { setMuted(!muted); mute(!muted); }}>{muted ? 'Sound off' : 'Sound on'}</button>
      </div>
      <div className="hidden min-h-0 flex-1 overflow-y-auto border-t border-ink/15 pt-2 min-[960px]:block"><h2 className="mb-1 text-lg">Log</h2>{log}</div>
    </section>

    {panel === 'trade' && main && <TradeDialog t={t} g={g} close={() => setPanel(null)} />}
    {panel === 'cards' && <CardsDialog t={t} g={g} close={() => setPanel(null)} />}
    {panel === 'log' && <Dialog title="Log" onClose={() => setPanel(null)}>{log}</Dialog>}
    {panel === 'rules' && <Dialog title="How to play" onClose={() => setPanel(null)}><Rules /></Dialog>}
    {g.phase === 'DISCARD_PENDING' && g.pendingDiscards.includes(you) && <DiscardDialog key={you} t={t} g={g} />}
    {mine && g.phase === 'YEAR_OF_PLENTY_PICK' && <PlentyDialog t={t} />}
    {mine && g.phase === 'MONOPOLY_PICK' && <MonopolyDialog t={t} />}
    {g.offer?.to === you && <OfferDialog key={g.offer.id} t={t} g={g} offer={g.offer} from={names[g.offer.from]} />}
    {g.phase === 'GAME_OVER' && (statsOpen
      ? <GameOverDialog t={t} g={g} names={names} close={() => setStatsOpen(false)} quit={quit} />
      : <button className="btn btn-on fixed bottom-4 left-1/2 z-30 -translate-x-1/2 shadow-lg" onClick={() => setStatsOpen(true)}>Show results</button>)}
  </div>;
}

function PlayerCard({ g, seat, name, you }: { g: GameView; seat: Seat; name: string; you: boolean }) {
  const p = g.players[seat];
  const hidden = p.totalVp !== undefined ? p.totalVp - p.visibleVp : 0;
  const stat = (label: string, v: number, star = false) => <span className="whitespace-nowrap">
    {label} <b className="tabular-nums">{v}</b>{star && <span aria-label="holds the bonus" title="Worth 2 points"> ★</span>}</span>;
  return <section className="card min-w-0 overflow-hidden border-l-8 px-2 py-1" style={{ borderColor: OWNER_COLOR[seat], opacity: g.turn === seat ? 1 : 0.86 }} aria-label={name}>
    <div className="flex items-baseline justify-between gap-1">
      <h2 className="truncate text-base leading-tight">{name}{you && <span className="font-body text-xs font-normal text-soft"> (you)</span>}</h2>
      <span className="whitespace-nowrap font-display text-xl font-bold tabular-nums leading-tight" title={hidden ? `Includes ${hidden} hidden` : undefined}>
        {p.visibleVp + hidden}<span className="text-xs font-normal text-soft">/{g.settings.targetVp}</span></span>
    </div>
    <div className="flex flex-wrap gap-x-2 text-[12.5px] leading-snug text-soft">
      {stat('Cards', p.resourceCount)}{stat('Dev', p.devCardCount)}{stat('Tokens', p.tokens)}
      {stat('Road', p.roadLength, g.longestRoad === seat)}{stat('Army', p.knightsPlayed, g.largestArmy === seat)}
    </div>
  </section>;
}

function Prompt({ t, g, names, build }: { t: Table; g: GameView; names: [string, string]; build: Build | null }) {
  const now = useNow(t.turnEndsAt !== null);
  const mine = g.turn === g.you;
  const them = names[other(g.you)];
  const roll = g.lastRoll && g.lastRoll.turn === g.turnNumber ? g.lastRoll : null;
  const text = (() => {
    if (g.phase === 'GAME_OVER') return `${names[g.winner!]} won the match.`;
    if (g.phase === 'DISCARD_PENDING') return g.pendingDiscards.includes(g.you) ? 'Choose cards to discard.' : `${them} is discarding.`;
    if (g.offer) return g.offer.to === g.you ? 'Answer the trade offer.' : `Waiting for ${them} to answer your offer.`;
    if (!mine) return g.phase === 'SETUP_DRAFT' ? `${them} is placing pieces.` : `${them} is playing.`;
    switch (g.phase) {
      case 'SETUP_DRAFT': {
        const s = currentSetupStep(g); const what = s.kind.toLowerCase();
        if (s.owner !== g.you) return `Now place a ${what} for neutral ${s.owner === 'NA' ? 'Alpha' : 'Beta'}.`;
        return s.kind === 'ROAD' ? 'Place a road beside it.' : s.round === 1 ? 'Place your first settlement.' : 'Place your second settlement. It pays starting cards.';
      }
      case 'PRE_ROLL': return 'Your turn. Roll the dice.';
      case 'ROBBER_PLACEMENT': return 'Move the robber to a new hex.';
      case 'ROAD_BUILDING_FREE': return `Place ${g.freeRoads === 1 ? '1 free road' : `${g.freeRoads} free roads`}.`;
      case 'NEUTRAL_PLACEMENT': return `Place a ${g.neutralNeed!.toLowerCase()} for a neutral faction.`;
      default: return build ? `Tap a highlighted spot for your ${build.toLowerCase()}.` : 'Build, trade, or end your turn.';
    }
  })();
  const left = t.turnEndsAt === null || g.phase === 'GAME_OVER' ? null : Math.max(0, Math.ceil((t.turnEndsAt - now) / 1000));
  return <div className="flex h-[46px] shrink-0 items-center gap-2">
    {roll && <span className="flex shrink-0 gap-1" role="img" aria-label={`Rolled ${roll.sum}`}><Die n={roll.dice[0]} /><Die n={roll.dice[1]} /></span>}
    <p className="min-w-0 flex-1 font-semibold leading-snug" aria-live="polite" data-testid="prompt">{text}</p>
    {left !== null && <span className={`shrink-0 font-bold tabular-nums ${left <= 15 ? 'text-alarm' : 'text-soft'}`}>{left}s</span>}
    {g.offer?.from === g.you && <button className="btn text-sm" onClick={() => t.act({ type: 'CANCEL_TRADE' })}>Withdraw</button>}
    {!mine && !t.local && !t.room.seats[other(g.you)]?.bot && !g.offer && g.phase !== 'GAME_OVER' && <button className="btn px-2.5 text-sm" onClick={() => t.command({ type: 'NUDGE' })}>Nudge</button>}
  </div>;
}

function Banner({ t, opponent, name }: { t: Table; opponent: Seat; name: string }) {
  const since = t.awaySince[opponent];
  const now = useNow(since !== null);
  const box = 'card absolute left-1/2 top-14 z-20 flex w-max max-w-[92%] -translate-x-1/2 items-center gap-2 px-3 py-2 text-sm font-semibold';
  if (!t.online) return <div className={box} role="status">Connection lost. Reconnecting…</div>;
  if (since === null || t.room.game?.phase === 'GAME_OVER') return null;
  const away = Math.floor((now - since) / 1000);
  if (away < 2) return null;
  if (away < GRACE_SECONDS) return <div className={box} role="status">Opponent reconnecting… {GRACE_SECONDS - away}s</div>;
  const wait = CLAIM_AFTER_SECONDS - away;
  if (wait > 0) return <div className={box} role="status">{name} is still away. You can claim the win in {Math.floor(wait / 60)}:{String(wait % 60).padStart(2, '0')}.</div>;
  return <div className={box} role="status">{name} has left.<button className="btn btn-main" onClick={() => t.command({ type: 'CLAIM_VICTORY' })}>Claim victory</button></div>;
}
