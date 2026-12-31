import { useState } from 'react';
import { covers, describeHand, desertId, handSize, playableCard, tradeRatios } from '../shared/rules';
import { RESOURCES, type Action, type DevCardType, type GameView, type Hand, type Resource, type Seat, type TradeOffer } from '../shared/types';
import { CardIcon } from './icons';
import type { Table } from './table';
import { CardPicker, Dialog, ResourceButtons } from './ui';

type Props = { t: Table; g: GameView; close(): void };
const foe = (g: GameView) => g.players[g.you === 0 ? 1 : 0];

export function DiscardDialog({ t, g }: Omit<Props, 'close'>) {
  const mine = g.players[g.you].resources!;
  const quota = Math.floor(handSize(mine) / 2);
  const [v, set] = useState<Partial<Hand>>({});
  return <Dialog title={`Discard ${quota} cards`}>
    <p className="mb-3 text-soft">A 7 was rolled and you hold {handSize(mine)} cards. Choose which to give up.</p>
    <CardPicker value={v} onChange={set} max={mine} total={quota} />
    <button className="btn btn-main mt-3 w-full" disabled={t.busy || handSize(v) !== quota} onClick={() => t.act({ type: 'SUBMIT_DISCARD', cards: v })}>
      Discard {handSize(v)} of {quota}</button>
  </Dialog>;
}

export function PlentyDialog({ t }: { t: Table }) {
  const [v, set] = useState<Partial<Hand>>({});
  const chosen = RESOURCES.flatMap((r) => Array<Resource>(v[r] ?? 0).fill(r));
  return <Dialog title="Take any 2 cards">
    <CardPicker value={v} onChange={set} total={2} />
    <button className="btn btn-main mt-3 w-full" disabled={t.busy || chosen.length !== 2}
      onClick={() => t.act({ type: 'SELECT_RESOURCES', resources: [chosen[0], chosen[1]] })}>Take cards</button>
  </Dialog>;
}

export function MonopolyDialog({ t }: { t: Table }) {
  const [r, set] = useState<Resource | null>(null);
  return <Dialog title="Name a resource">
    <p className="mb-3 text-soft">Your opponent hands over every card of that kind.</p>
    <ResourceButtons value={r} onPick={set} />
    <button className="btn btn-main mt-3 w-full" disabled={t.busy || !r} onClick={() => t.act({ type: 'SELECT_RESOURCE_TYPE', resource: r! })}>
      {r ? `Take all ${r}` : 'Take cards'}</button>
  </Dialog>;
}

function OfferForm({ g, submit, busy, onSend, start }: {
  g: GameView; submit: string; busy: boolean; start?: { give: Partial<Hand>; want: Partial<Hand> }; onSend(give: Partial<Hand>, want: Partial<Hand>): void;
}) {
  const mine = g.players[g.you].resources!;
  const [give, setGive] = useState<Partial<Hand>>(start?.give ?? {});
  const [want, setWant] = useState<Partial<Hand>>(start?.want ?? {});
  const clash = RESOURCES.some((r) => give[r] && want[r]);
  return <>
    <h3 className="mb-1">You give</h3><CardPicker value={give} onChange={setGive} max={mine} />
    <h3 className="mb-1 mt-3">You get</h3><CardPicker value={want} onChange={setWant} />
    {clash && <p className="mt-2 text-sm text-alarm">The same resource cannot be on both sides.</p>}
    <button className="btn btn-main mt-3 w-full" disabled={busy || clash || !handSize(give) || !handSize(want) || !covers(mine, give)} onClick={() => onSend(give, want)}>{submit}</button>
  </>;
}

/** `start` opens the right tab with a suggested trade already filled in, ready to check and send. */
export function TradeDialog({ t, g, close, start }: Props & { start: Action | null }) {
  const [tab, setTab] = useState<'bank' | 'player' | 'token'>(start?.type === 'PROPOSE_TRADE' ? 'player' : start?.type === 'SPEND_TRADE_TOKEN' ? 'token' : 'bank');
  return <Dialog title="Trade" onClose={close}>
    <div className="mb-3 flex gap-1.5" role="tablist">
      {([['bank', 'Bank'], ['player', 'Opponent'], ['token', 'Token']] as const).map(([k, label]) =>
        <button key={k} role="tab" aria-selected={tab === k} className={`btn flex-1 ${tab === k ? 'btn-on' : ''}`} onClick={() => setTab(k)}>{label}</button>)}
    </div>
    {tab === 'bank' && <BankTab {...{ t, g, close, start }} />}
    {tab === 'player' && <OfferForm g={g} busy={t.busy} start={start?.type === 'PROPOSE_TRADE' ? start : undefined} submit="Send offer" onSend={(give, want) => { t.act({ type: 'PROPOSE_TRADE', give, want }); close(); }} />}
    {tab === 'token' && <TokenTab {...{ t, g, close, start }} />}
  </Dialog>;
}

function BankTab({ t, g, close, start }: Props & { start: Action | null }) {
  const tip = start?.type === 'BANK_TRADE' ? start : null;
  const mine = g.players[g.you].resources!;
  const ratio = tradeRatios(g, g.you);
  const [give, setGive] = useState<Resource | null>(tip?.give ?? null);
  const [want, setWant] = useState<Resource | null>(tip?.want ?? null);
  const [n, setN] = useState(1);
  const most = give ? Math.floor(mine[give] / ratio[give]) : 0;
  const count = Math.min(n, Math.max(1, most));
  return <>
    <h3 className="mb-1">You give</h3>
    <ResourceButtons value={give} onPick={(r) => { setGive(r); setN(1); if (want === r) setWant(null); }} disabled={(r) => mine[r] < ratio[r]} />
    <div className="mt-1 grid grid-cols-5 gap-1.5 text-center text-xs text-soft">
      {RESOURCES.map((r) => <span key={r}>{ratio[r]}:1, have {mine[r]}</span>)}</div>
    <h3 className="mb-1 mt-3">You get</h3>
    <ResourceButtons value={want} onPick={setWant} disabled={(r) => r === give} />
    {most > 1 && <div className="mt-3 flex items-center justify-center gap-3">
      <button className="btn w-11" disabled={count <= 1} aria-label="Fewer" onClick={() => setN(count - 1)}>−</button>
      <span className="tabular-nums">Trade {count} of {most} times</span>
      <button className="btn w-11" disabled={count >= most} aria-label="More" onClick={() => setN(count + 1)}>+</button></div>}
    <button className="btn btn-main mt-3 w-full" disabled={t.busy || !give || !want || !most}
      onClick={() => { t.act({ type: 'BANK_TRADE', give: give!, want: want!, count }); if (tip) close(); setN(1); }}>
      {give && want ? `Trade ${ratio[give] * count} ${give} for ${count} ${want}` : RESOURCES.some((r) => mine[r] >= ratio[r]) ? 'Choose both sides' : 'Not enough of any one resource'}</button>
  </>;
}

function TokenTab({ t, g, close, start }: Props & { start: Action | null }) {
  const me = g.players[g.you];
  const n = Math.min(2, foe(g).resourceCount);
  const [v, set] = useState<Partial<Hand>>(start?.type === 'SPEND_TRADE_TOKEN' && start.use === 'BARTER' ? start.cards : {});
  const blocked = !me.tokens ? 'You have no trade tokens.' : g.tokenSpentThisTurn ? 'You already spent a token this turn.' : null;
  const home = g.robber === desertId(g);
  return <>
    <p className="text-soft">You have {me.tokens} {me.tokens === 1 ? 'token' : 'tokens'}. {blocked ?? 'One may be spent per turn.'}</p>
    <h3 className="mb-1 mt-3">Forced swap</h3>
    <p className="mb-2 text-sm text-soft">{n ? `Hand over ${n} ${n === 1 ? 'card' : 'cards'} and take ${n} at random from your opponent.` : 'Your opponent has no cards.'}</p>
    <CardPicker value={v} onChange={set} max={me.resources!} total={n} />
    <button className="btn btn-main mt-2 w-full" disabled={t.busy || !!blocked || !n || handSize(v) !== n}
      onClick={() => { t.act({ type: 'SPEND_TRADE_TOKEN', use: 'BARTER', cards: v }); close(); }}>Spend token to swap</button>
    <h3 className="mb-1 mt-4">Banish the robber</h3>
    <button className="btn w-full" disabled={t.busy || !!blocked || home} onClick={() => { t.act({ type: 'SPEND_TRADE_TOKEN', use: 'BANISH_ROBBER' }); close(); }}>
      {home ? 'The robber is already in the desert' : 'Spend token to send it to the desert'}</button>
  </>;
}

export function OfferDialog({ t, g, offer, from }: { t: Table; g: GameView; offer: TradeOffer; from: string }) {
  const [counter, setCounter] = useState(false);
  const mine = g.players[g.you].resources!;
  if (counter) return <Dialog title="Change the offer" onClose={() => setCounter(false)}>
    <OfferForm g={g} busy={t.busy} submit="Send counter-offer" start={{ give: covers(mine, offer.want) ? offer.want : {}, want: offer.give }}
      onSend={(give, want) => t.act({ type: 'COUNTER_TRADE', offerId: offer.id, give, want })} /></Dialog>;
  const can = covers(mine, offer.want);
  return <Dialog title={`${from} offers a trade`}>
    <dl className="mb-4 grid grid-cols-2 gap-3 text-center">
      <div className="rounded-md bg-sand p-3"><dt className="text-sm text-soft">You get</dt><dd className="text-lg font-bold">{describeHand(offer.give)}</dd></div>
      <div className="rounded-md bg-sand p-3"><dt className="text-sm text-soft">You give</dt><dd className="text-lg font-bold">{describeHand(offer.want)}</dd></div>
    </dl>
    {!can && <p className="mb-2 text-sm text-soft">You do not have the cards they want.</p>}
    <div className="flex gap-1.5">
      <button className="btn btn-main flex-1" disabled={t.busy || !can} onClick={() => t.act({ type: 'RESPOND_TRADE', offerId: offer.id, response: 'ACCEPT' })}>Accept</button>
      <button className="btn flex-1" disabled={t.busy} onClick={() => setCounter(true)}>Change</button>
      <button className="btn flex-1" disabled={t.busy} onClick={() => t.act({ type: 'RESPOND_TRADE', offerId: offer.id, response: 'REJECT' })}>Decline</button>
    </div>
  </Dialog>;
}

const CARD_INFO: Record<DevCardType, [string, string]> = {
  KNIGHT: ['Knight', 'Move the robber and steal a card. Three played earn the Largest Army.'],
  ROAD_BUILDING: ['Road Building', 'Place up to 2 roads for free.'],
  YEAR_OF_PLENTY: ['Year of Plenty', 'Take any 2 cards from the bank.'],
  MONOPOLY: ['Monopoly', 'Name a resource and take all your opponent has of it.'],
  VP: ['Victory Point', 'Worth 1 point. Counts by itself and stays hidden.'],
};
export function CardsDialog({ t, g, close }: Props) {
  const cards = g.players[g.you].devCards!;
  const mine = g.turn === g.you;
  const kinds = (Object.keys(CARD_INFO) as DevCardType[]).filter((k) => cards.some((c) => c.type === k));
  return <Dialog title="Your cards" onClose={close}>
    {!kinds.length && <p className="text-soft">You have no development cards. Buy one for 1 sheep, 1 wheat and 1 ore.</p>}
    <ul className="space-y-2">{kinds.map((k) => {
      const held = cards.filter((c) => c.type === k);
      const ready = mine && held.some((c) => playableCard(g, c));
      const why = !mine ? 'Wait for your turn.' : g.turnDevCardPlayed ? 'You already played a card this turn.'
        : held.every((c) => c.boughtOnTurn >= g.turnNumber) ? 'Bought this turn. Playable from your next turn.'
          : g.phase === 'PRE_ROLL' ? 'Roll the dice first.' : null;
      return <li key={k} className="rounded-md border border-ink/20 bg-white p-3">
        <div className="flex gap-3"><CardIcon kind={k} size={32} /><div className="min-w-0">
          <h3>{CARD_INFO[k][0]}{held.length > 1 && ` ×${held.length}`}</h3><p className="text-sm text-soft">{CARD_INFO[k][1]}</p></div></div>
        {k !== 'VP' && <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <button className="btn btn-main" disabled={!ready || t.busy} onClick={() => { t.act({ type: 'PLAY_DEV_CARD', card: k }); close(); }}>Play</button>
          {k === 'KNIGHT' && <button className="btn" disabled={!mine || g.phase !== 'MAIN_TURN' || t.busy} onClick={() => t.act({ type: 'DISCARD_KNIGHT' })}>Trade in for 1 token</button>}
          {!ready && why && <span className="text-sm text-soft">{why}</span>}
        </div>}
      </li>;
    })}</ul>
  </Dialog>;
}

export function GameOverDialog({ t, g, names, close, quit }: Props & { names: [string, string]; quit(): void }) {
  const w = g.winner!;
  const rolls = g.diceCounts.reduce((a, b) => a + b, 0);
  const top = Math.max(1, ...g.diceCounts, (rolls * 6) / 36);
  const rows: [string, (s: Seat) => number][] = [
    ['Points', (s) => g.players[s].totalVp!],
    ['Settlements and cities', (s) => Object.values(g.buildings).filter((b) => b.owner === s).reduce((n, b) => n + (b.type === 'CITY' ? 2 : 1), 0)],
    ['Longest Road', (s) => (g.longestRoad === s ? 2 : 0)], ['Largest Army', (s) => (g.largestArmy === s ? 2 : 0)],
    ['Point cards', (s) => g.players[s].devCards!.filter((c) => c.type === 'VP').length],
    ['Cards produced', (s) => g.players[s].stats.produced], ['Lost to the robber', (s) => g.players[s].stats.blocked],
    ['Cards discarded', (s) => g.players[s].stats.discarded], ['Cards stolen', (s) => g.players[s].stats.stolen],
    ['Bank trades', (s) => g.players[s].stats.bankTrades], ['Tokens spent', (s) => g.players[s].stats.tokensSpent],
  ];
  const [me, them] = [t.room.seats[g.you], t.room.seats[g.you === 0 ? 1 : 0]];
  return <Dialog title={t.local ? `${names[w]} wins` : w === g.you ? 'You win' : `${names[w]} wins`} onClose={close} wide>
    <p className="mb-3 text-soft">{g.winReason === 'FORFEIT' ? 'The opponent left the match.' : `${g.players[w].totalVp} points after ${g.turnNumber} turns.`}</p>
    <div className="grid gap-5 sm:grid-cols-2">
      <table className="w-full self-start text-[15px]"><thead><tr><th className="sr-only">Statistic</th>
        {([0, 1] as Seat[]).map((s) => <th key={s} className={`max-w-[90px] truncate pb-1 text-right ${s ? 'text-[#9A5304]' : 'text-seat0'}`}>{names[s]}</th>)}</tr></thead>
        <tbody>{rows.map(([label, f], i) => <tr key={label} className={i === 5 ? 'border-t-2 border-ink/40' : 'border-t border-ink/10'}>
          <th scope="row" className={`py-1 text-left font-normal ${i ? '' : 'font-bold'}`}>{label}</th>
          {([0, 1] as Seat[]).map((s) => <td key={s} className={`text-right tabular-nums ${i ? '' : 'font-bold'}`}>{f(s)}</td>)}</tr>)}</tbody></table>
      <figure><figcaption className="mb-2 text-sm"><b>Dice rolls</b> <span className="text-soft">({rolls} in total; the line marks the expected share)</span></figcaption>
        <div className="flex h-36 items-end gap-1 border-b border-ink">
          {Array.from({ length: 11 }, (_, i) => i + 2).map((n) => {
            const c = g.diceCounts[n]; const want = (rolls * (6 - Math.abs(7 - n))) / 36;
            return <div key={n} className="relative h-full flex-1" title={`${n}: rolled ${c}, expected ${want.toFixed(1)}`}>
              <div className="absolute inset-x-0 bottom-0 bg-sea" style={{ height: `${(c / top) * 86}%` }} />
              <span className="absolute inset-x-0 text-center text-xs tabular-nums" style={{ bottom: `${(Math.max(c, want) / top) * 86 + 1}%` }}>{c}</span>
              <div className="absolute -inset-x-0.5 border-t-2 border-[#D97706]" style={{ bottom: `${(want / top) * 86}%` }} />
            </div>;
          })}</div>
        <div className="flex gap-1 text-center text-xs">{Array.from({ length: 11 }, (_, i) => <span key={i} className="flex-1">{i + 2}</span>)}</div></figure>
    </div>
    <div className="mt-4 flex flex-wrap gap-1.5">
      <button className="btn btn-main flex-1 whitespace-nowrap" disabled={!t.local && me?.wantsRematch} onClick={() => t.command({ type: 'REQUEST_REMATCH' })}>
        {!t.local && me?.wantsRematch ? 'Waiting for opponent' : them?.wantsRematch ? 'Accept rematch' : 'Rematch'}</button>
      <button className="btn flex-1 whitespace-nowrap" onClick={() => t.command({ type: 'EXIT_TO_LOBBY' })}>Change rules</button>
      <button className="btn flex-1" onClick={quit}>Leave</button>
    </div>
    <p className="mt-2 text-sm text-soft">{names[g.firstSeat === 0 ? 1 : 0]} starts the rematch.</p>
  </Dialog>;
}
