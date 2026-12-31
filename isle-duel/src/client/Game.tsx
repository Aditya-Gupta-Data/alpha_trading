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
import { advise, spotOf, type Advice } from './advice';
import { store } from './identity';
import { PairBadge } from './newyear';
import { whyNot } from './why';
import { chime, isMuted, setMuted } from './sound';
import { toast, type Table } from './table';
import { Dialog, Rules, useNow } from './ui';

type Build = 'ROAD' | 'SETTLEMENT' | 'CITY';
const NO_SPOT: Record<string, string> = {
  Road: 'Every edge you can reach is taken.',
  Settle: 'No open corner on your roads. Build a road first: settlements must be at least 2 edges apart.',
  City: 'You need a settlement to turn into a city.',
};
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
  const [panel, setPanel] = useState<'trade' | 'cards' | 'log' | 'rules' | 'menu' | null>(null);
  const [statsOpen, setStatsOpen] = useState(true);
  const [muted, mute] = useState(isMuted);
  const [hints, setHints] = useState(() => store.get('isle_hints') !== '0');
  const [tradeStart, setTradeStart] = useState<Action | null>(null);
  /** Spot to select once the map has switched to the matching build mode. */
  const wanted = useRef<string | null>(null);

  // A new phase or turn makes any half-finished choice meaningless.
  const moment = `${g.phase}:${g.turnNumber}:${g.setupIndex}:${you}:${g.freeRoads}`;
  useEffect(() => { setBuild(null); setSelected(null); setPanel(null); }, [moment]);
  useEffect(() => { setSelected(wanted.current); wanted.current = null; }, [build, faction]);
  useEffect(() => { if (g.phase === 'GAME_OVER') setStatsOpen(true); }, [g.phase]);

  const advice = useMemo(() => (hints && mine && !g.offer && g.phase !== 'GAME_OVER' ? advise(g) : null), [g, hints, mine]);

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

  const best = spotOf(advice?.action);
  const hint = best && targets?.ids.includes(best) ? best : null;
  const follow = (a: Action) => {
    const spot = spotOf(a);
    if (a.type === 'BUILD_ROAD' || a.type === 'BUILD_SETTLEMENT' || a.type === 'BUILD_CITY') {
      wanted.current = spot; setSelected(null);
      setBuild(a.type === 'BUILD_ROAD' ? 'ROAD' : a.type === 'BUILD_CITY' ? 'CITY' : 'SETTLEMENT');
    } else if (a.type === 'PLACE_NEUTRAL_PIECE' && a.faction !== nf) { wanted.current = spot; setFaction(a.faction); }
    else if (spot) setSelected(spot);
    else if (a.type === 'PLAY_DEV_CARD') setPanel('cards');
    else if (a.type === 'BANK_TRADE' || a.type === 'PROPOSE_TRADE' || a.type === 'SPEND_TRADE_TOKEN') { setTradeStart(a); setPanel('trade'); }
    else t.act(a);
  };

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

  const { recent, news } = useOpponentMoves(g, t.local);

  const main = mine && g.phase === 'MAIN_TURN';
  const costButton = (label: string, cost: Partial<Hand>, why: string | null, on: boolean, click: () => void) => {
    const icons = RESOURCES.flatMap((r) => Array.from({ length: cost[r] ?? 0 }, (_, i) => ({ r, have: me.resources![r] > i })));
    return <button key={label} className={`btn flex-col gap-0.5 px-0.5 ${on ? 'btn-on' : ''}`} aria-pressed={on} disabled={!main || (why !== null && why !== 'No spot') || t.busy}
      aria-disabled={why === 'No spot' || undefined} onClick={why === 'No spot' ? () => toast(NO_SPOT[label] ?? 'No legal spot right now.', true) : click}
      title={`Costs ${RESOURCES.filter((r) => cost[r]).map((r) => `${cost[r]} ${r}`).join(', ')}`}>
      <span className="leading-none">{label}</span>
      {why && why !== 'cards' ? <span className="text-[11px] font-normal leading-[15px]">{why}</span>
        : <span className="flex">{icons.map(({ r, have }, i) => <span key={i} className={have ? '' : 'opacity-25 grayscale'}><ResIcon kind={r} size={15} /></span>)}</span>}</button>;
  };
  const buildButton = (kind: Build, label: string, left: number, spots: () => string[]) =>
    costButton(label, COSTS[kind], !left ? 'None left' : !covers(me.resources!, COSTS[kind]) ? 'cards' : main && !spots().length ? 'No spot' : null,
      build === kind, () => { wanted.current = null; setBuild(build === kind ? null : kind); });
  const log = <ol className="space-y-1 text-sm">
    {[...g.log].reverse().map((e) => <li key={e.id} className="leading-snug">
      {e.seat !== null && <b className={e.seat ? 'text-[#9A5304]' : 'text-seat0'}>{names[e.seat]} </b>}{e.text}</li>)}</ol>;
  const flipHints = () => { store.set('isle_hints', hints ? '0' : '1'); setHints(!hints); };
  const flipSound = () => { setMuted(!muted); mute(!muted); };

  return <div className="table-grid">
    <header style={{ gridArea: 'players' }} className="bg-deep px-2 pb-1.5" >
      <div style={{ height: 'max(6px, env(safe-area-inset-top))' }} />
      <div className="grid grid-cols-2 gap-1.5">{([0, 1] as Seat[]).map((s) => <PlayerCard key={s} g={g} seat={s} name={names[s]} you={s === you && !t.local} />)}</div>
    </header>

    <main style={{ gridArea: 'board' }} className="relative min-h-0">
      <Board game={g} targets={targets} selected={selected} onSelect={setSelected} onConfirm={confirm} busy={t.busy} hint={hint} recent={recent}
        onDenied={(id) => { if (targets) toast(whyNot(g, targets.piece, targets.owner, id, names), true); }}>
        <Banner t={t} opponent={other(you)} name={names[other(you)]} />
        <PairBadge small />
        <DiceThrow g={g} />
        {news.length > 0 && !selected && <div className="pointer-events-none absolute inset-x-0 top-2 z-10 flex justify-center px-14">
          <p key={news.at(-1)!.id} role="status" data-testid="news" className="news rounded-lg border-l-[10px] bg-ink px-3 py-1.5 text-[16px] font-bold leading-tight text-white shadow-lg shadow-black/40 min-[960px]:text-2xl"
            style={{ borderColor: OWNER_COLOR[other(you)] }}>{names[other(you)]} {news.map((e) => e.text).join(', then ')}</p></div>}
        <button className="btn absolute right-2 top-2 z-10 w-11 bg-paper/90 px-0 text-lg min-[960px]:hidden" aria-label="Menu" onClick={() => setPanel('menu')}>☰</button>
      </Board>
    </main>

    <NextBar {...{ t, g, names, build, advice, hint, selected, awaited }} label={targets?.label ?? ''} onFollow={follow} onSelect={setSelected}
      onConfirm={confirm} onCancel={() => setBuild(null)} />

    <section style={{ gridArea: 'dock', paddingBottom: 'max(8px, env(safe-area-inset-bottom))' }} aria-label="Your controls"
      className="flex min-h-0 flex-col gap-1.5 overflow-y-auto bg-paper px-2 pt-1.5 min-[960px]:gap-2 min-[960px]:px-3 min-[960px]:pt-2">

      <div className="grid shrink-0 grid-cols-5 gap-1.5" aria-label="Your resources">
        {RESOURCES.map((r) => <div key={r} className={`relative flex items-center justify-center gap-1 rounded-md border border-ink/30 py-1 ${me.resources![r] ? '' : 'opacity-45'}`} style={{ background: TERRAIN[r] }}
          aria-label={`${RESOURCE_LABEL[r]}: ${me.resources![r]}`} data-res={r}><ResIcon kind={r} size={26} /><b className="text-lg tabular-nums">{me.resources![r]}</b>
          {!!gain.by[r] && <span key={gain.key} aria-hidden className={`gain pointer-events-none absolute -top-2 right-0 rounded-full px-1.5 text-xs font-bold text-white ${gain.by[r]! > 0 ? 'bg-[#2F6B3A]' : 'bg-alarm'}`}>{gain.by[r]! > 0 ? '+' : '−'}{Math.abs(gain.by[r]!)}</span>}</div>)}
      </div>

      {/* Every variant of this block is equally tall, so the map never shifts under a finger. */}
      {usable.length > 0 ? <div className="flex h-[98px] shrink-0 gap-1.5">{FACTIONS.map((f) =>
        <button key={f} className={`btn flex-1 text-base ${nf === f ? 'btn-on' : ''}`} aria-pressed={nf === f} disabled={!usable.includes(f)} onClick={() => { wanted.current = null; setFaction(f); }}>
          <span className="inline-block h-5 w-5 rounded-sm border-2 border-ink" style={{ background: OWNER_COLOR[f] }} />{FACTION_LABEL[f]}</button>)}</div>
        : <div className="tight grid h-[98px] shrink-0 grid-cols-4 grid-rows-[48px_44px] gap-1.5">
          {buildButton('ROAD', 'Road', me.roadsLeft, () => legalRoads(g, you))}
          {buildButton('SETTLEMENT', 'Settle', me.settlementsLeft, () => legalSettlements(g, you))}
          {buildButton('CITY', 'City', me.citiesLeft, () => legalCities(g, you))}
          {costButton('Buy card', COSTS.DEV_CARD, !g.devDeckRemaining ? 'None left' : covers(me.resources!, COSTS.DEV_CARD) ? null : 'cards', false, () => t.act({ type: 'BUY_DEV_CARD' }))}
          <button className="btn px-1" disabled={!main || !!g.offer} onClick={() => { setTradeStart(null); setPanel('trade'); }}>Trade</button>
          <button className="btn px-1" onClick={() => setPanel('cards')}>Cards ({me.devCardCount})</button>
          <button className="btn col-span-2" disabled={!main || t.busy} onClick={() => t.act({ type: 'END_TURN' })}>End turn</button>
        </div>}

      <div className="hidden items-center justify-end gap-3 text-sm min-[960px]:flex">
        <button className="min-h-[32px] font-semibold underline underline-offset-2" onClick={() => setPanel('rules')}>Rules</button>
        <button className="min-h-[32px] font-semibold underline underline-offset-2" onClick={flipHints}>{hints ? 'Hints on' : 'Hints off'}</button>
        <button className="min-h-[32px] font-semibold underline underline-offset-2" onClick={flipSound}>{muted ? 'Sound off' : 'Sound on'}</button>
      </div>
      <div className="hidden min-h-0 flex-1 overflow-y-auto border-t border-ink/15 pt-2 min-[960px]:block"><h2 className="mb-1 text-lg">Log</h2>{log}</div>
    </section>

    {panel === 'trade' && main && <TradeDialog start={tradeStart} t={t} g={g} close={() => setPanel(null)} />}
    {panel === 'cards' && <CardsDialog t={t} g={g} close={() => setPanel(null)} />}
    {panel === 'menu' && <Dialog title="Menu" onClose={() => setPanel(null)}><div className="grid grid-cols-2 gap-2">
      <button className="btn" onClick={() => setPanel('log')}>What happened (log)</button><button className="btn" onClick={() => setPanel('rules')}>How to play</button>
      <button className="btn" onClick={flipHints}>{hints ? 'Hints on' : 'Hints off'}</button><button className="btn" onClick={flipSound}>{muted ? 'Sound off' : 'Sound on'}</button></div></Dialog>}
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

/** What the opponent has just done: spots to ring on the map until you act, and lines to announce for a few seconds. */
function useOpponentMoves(g: GameView, off: boolean) {
  const prev = useRef(g);
  const [recent, setRecent] = useState<string[]>([]);
  const [news, setNews] = useState<GameView['log']>([]);
  useEffect(() => {
    const p = prev.current; prev.current = g;
    if (off || p === g) return;
    const changed = [...Object.keys(g.roads).filter((id) => !p.roads[id] && g.roads[id] !== g.you), ...Object.keys(g.buildings).filter((id) => g.buildings[id].type !== p.buildings[id]?.type && g.buildings[id].owner !== g.you),
      ...(g.robber !== p.robber ? [g.robber] : [])];
    if (p.turn !== g.you) { if (changed.length) setRecent((r) => [...new Set([...r.filter((id) => !p.board.hexes.some((h) => h.id === id) || g.robber === id), ...changed])]); }
    else if (changed.length || g.phase !== p.phase || g.turnNumber !== p.turnNumber) setRecent([]);
    const from = p.log.at(-1)?.id ?? -1;
    const fresh = g.log.filter((e) => e.id > from && e.seat === other(g.you) && !/^(collected|takes the first|starts with)/.test(e.text));
    if (fresh.length) setNews((n) => [...n, ...fresh].slice(-2));
  }, [g, off]);
  useEffect(() => {
    if (!news.length) return;
    const id = setTimeout(() => setNews([]), 5000);
    return () => clearTimeout(id);
  }, [news]);
  return { recent, news };
}

/** Both dice tumble across the map on every roll. */
function DiceThrow({ g }: { g: GameView }) {
  const turn = g.lastRoll?.turn ?? -1;
  const first = useRef(turn);
  const [show, setShow] = useState(-1);
  useEffect(() => {
    if (turn === first.current) return;
    first.current = turn; setShow(turn);
    const id = setTimeout(() => setShow(-1), 1700);
    return () => clearTimeout(id);
  }, [turn]);
  if (show !== turn || !g.lastRoll) return null;
  return <div key={turn} aria-hidden className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-4">
    {g.lastRoll.dice.map((n, i) => <span key={i} className={`throw throw-${i} drop-shadow-lg`}><Die n={n} size={76} /></span>)}</div>;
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

interface NextProps {
  t: Table; g: GameView; names: [string, string]; build: Build | null; advice: Advice | null; hint: string | null;
  selected: string | null; awaited: boolean; label: string;
  onFollow(a: Action): void; onSelect(id: string): void; onConfirm(id: string): void; onCancel(): void;
}
type Step = 'wait' | 'over' | 'discard' | 'offer' | 'roll' | 'place' | 'main' | 'pick';

/** One bar, always in the same place, holding what to do now and the one button that does it. */
function NextBar({ t, g, names, build, advice, hint, selected, awaited, label, onFollow, onSelect, onConfirm, onCancel }: NextProps) {
  const now = useNow(t.turnEndsAt !== null);
  const them = names[other(g.you)];
  const mine = g.turn === g.you;
  const roll = g.lastRoll && g.lastRoll.turn === g.turnNumber ? g.lastRoll : null;
  type Content = [step: Step, head: string, sub: string, button?: string, press?: () => void];
  const placing = (head: string, sub: string, cancel = false): Content => {
    if (selected) return ['place', head, 'Happy with this spot?', label, () => onConfirm(selected)];
    if (hint) return ['place', head, sub, 'Show best spot', () => onSelect(hint)];
    // The best neutral piece may belong to the faction that is not chosen yet.
    if (advice?.action.type === 'PLACE_NEUTRAL_PIECE') return ['place', head, sub, 'Show best spot', () => onFollow(advice.action)];
    return cancel ? ['place', head, sub, 'Cancel', onCancel] : ['place', head, sub];
  };
  const [step, head, sub, button, press] = ((): Content => {
    if (g.phase === 'GAME_OVER') return ['over', `${names[g.winner!]} won the match`, ''];
    if (g.phase === 'DISCARD_PENDING') return awaited ? ['discard', 'Choose cards to discard', ''] : ['wait', `${them} is discarding`, 'A 7 was rolled.'];
    if (g.offer) return awaited ? ['offer', 'Answer the trade offer', ''] : ['wait', `Waiting for ${them}`, 'They are looking at your offer.', 'Withdraw', () => t.act({ type: 'CANCEL_TRADE' })];
    if (!mine) {
      const canNudge = !t.local && !t.room.seats[other(g.you)]?.bot;
      const doing = g.phase === 'SETUP_DRAFT' ? `${them} is placing pieces` : `${them} is playing`;
      return canNudge ? ['wait', doing, 'Your turn is next.', 'Nudge', () => t.command({ type: 'NUDGE' })] : ['wait', doing, 'Your turn is next.'];
    }
    const tap = 'Tap a glowing spot on the map.';
    switch (g.phase) {
      case 'SETUP_DRAFT': {
        const s = currentSetupStep(g); const what = s.kind.toLowerCase();
        if (s.owner !== g.you) return placing(`Place a ${what} for neutral ${s.owner === 'NA' ? 'Alpha' : 'Beta'}`, 'Use it to block your rival.');
        return s.kind === 'ROAD' ? placing('Place a road beside it', tap)
          : s.round === 1 ? placing('Place your first settlement', 'More dots pay more often.') : placing('Place your second settlement', 'It pays you starting cards.');
      }
      case 'PRE_ROLL': return ['roll', 'Your turn', advice?.action.type === 'PLAY_DEV_CARD' ? 'Tip: play a Knight first.' : 'See what the island pays.', 'Roll dice', () => t.act({ type: 'ROLL_DICE' })];
      case 'ROBBER_PLACEMENT': return placing('Move the robber', 'Block a hex your rival earns from.');
      case 'ROAD_BUILDING_FREE': return placing(g.freeRoads === 1 ? 'Place 1 free road' : `Place ${g.freeRoads} free roads`, tap);
      case 'NEUTRAL_PLACEMENT': return placing(`Place a neutral ${g.neutralNeed!.toLowerCase()}`, 'Use it to block your rival.');
      case 'YEAR_OF_PLENTY_PICK': case 'MONOPOLY_PICK': return ['pick', 'Choose your cards', ''];
      default:
        if (build) return placing(`Where should the ${build.toLowerCase()} go?`, tap, true);
        if (advice) return ['main', advice.head, advice.sub, advice.button, () => onFollow(advice.action)];
        return ['main', 'Build, trade, or end your turn', '', 'End turn', () => t.act({ type: 'END_TURN' })];
    }
  })();

  // The button keeps its place while its meaning changes, so ignore the tail of a double tap.
  const changed = useRef({ key: '', at: 0 });
  const key = `${step}${button}${selected ?? ''}`;
  if (changed.current.key !== key) changed.current = { key, at: Date.now() };
  const go = () => { if (Date.now() - changed.current.at > 350) press?.(); };

  const left = t.turnEndsAt === null || g.phase === 'GAME_OVER' ? null : Math.max(0, Math.ceil((t.turnEndsAt - now) / 1000));
  return <section style={{ gridArea: 'next' }} aria-label="Next step" data-testid="next" data-step={step}
    className={`flex h-[64px] items-center gap-2.5 px-3 transition-colors min-[960px]:h-[84px] min-[960px]:px-5 ${awaited ? 'bg-[#F2C14E] text-ink' : 'bg-deep text-paper'}`}>
    {roll && <span className="flex shrink-0 gap-1" role="img" aria-label={`Rolled ${roll.sum}`}><Die n={roll.dice[0]} /><Die n={roll.dice[1]} /></span>}
    <div className="min-w-0 flex-1" aria-live="polite">
      <p className="line-clamp-2 text-[17px] font-bold leading-tight min-[960px]:text-2xl" data-testid="prompt">{head}</p>
      {sub && <p className="line-clamp-1 text-[13px] leading-snug opacity-90 min-[960px]:text-base">{sub}</p>}
    </div>
    {left !== null && <span className={`shrink-0 text-lg font-bold tabular-nums ${left <= 15 && awaited ? 'text-alarm' : ''}`}>{left}s</span>}
    {button && <button className={awaited ? 'btn-next' : 'btn px-3 text-sm'} disabled={t.busy} onClick={go}>{button}</button>}
  </section>;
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
