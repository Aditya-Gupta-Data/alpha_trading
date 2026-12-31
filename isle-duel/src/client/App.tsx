import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { CODE_RE, NAME_MAX } from '../shared/protocol';
import type { AiLevel } from '../shared/ai';
import { DEFAULT_SETTINGS, type Settings } from '../shared/types';
import { Game } from './Game';
import { hotseat } from './hotseat';
import { displayName, setDisplayName } from './identity';
import { NewYearParty, PairBadge } from './newyear';
import { online } from './online';
import { unlockAudio } from './sound';
import { Emitter, toast, toasts, type Table } from './table';
import { Choice, Dialog, Rules, SettingsForm } from './ui';

const useStore = <T,>(e: Emitter<T>) => useSyncExternalStore(e.subscribe, e.get);
const route = new Emitter(location.pathname);
window.addEventListener('popstate', () => route.set(location.pathname));
function go(path: string) { history.pushState(null, '', path); route.set(path); }

export function App() {
  const path = useStore(route);
  const notes = useStore(toasts);
  useEffect(() => {
    window.addEventListener('pointerdown', unlockAudio);
    return () => window.removeEventListener('pointerdown', unlockAudio);
  }, []);
  const code = path.match(/^\/room\/([^/]+)/)?.[1].toUpperCase();
  return <>
    {code ? <RoomPage key={code} code={code} /> : path === '/local' ? <LocalPage /> : <Home />}
    <NewYearParty />
    <div className="pointer-events-none fixed inset-x-0 top-[104px] z-50 flex flex-col items-center gap-1.5 px-3" role="status">
      {notes.map((n) => <div key={n.id} className="rounded-md bg-ink px-3.5 py-2 text-sm font-semibold text-paper shadow-lg">{n.text}</div>)}
    </div>
  </>;
}

const Page = ({ children }: { children: ReactNode }) =>
  <div className="min-h-full bg-sea px-4 py-8"><div className="mx-auto w-full max-w-md">{children}</div></div>;
const Title = () => <div className="mb-6 text-paper">
  <img src="/icon.svg" alt="" className="mb-3 h-14 w-14" />
  <h1 className="text-5xl leading-none">Isle Duel</h1><PairBadge /></div>;

function NameField({ onDone }: { onDone?: () => void }) {
  const [v, set] = useState(displayName);
  return <label className="block"><span className="mb-1 block text-sm font-semibold">Your name</span>
    <input className="field" value={v} maxLength={NAME_MAX} autoComplete="nickname" onChange={(e) => { set(e.target.value); setDisplayName(e.target.value); }}
      onBlur={() => { set(displayName()); onDone?.(); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></label>;
}

function Home() {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [rules, setRules] = useState(false);
  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const create = async (withBot = false) => {
    setBusy(true);
    const c = await online.create(DEFAULT_SETTINGS);
    setBusy(false);
    if (c && withBot) online.command({ type: 'ADD_BOT', level: 'MEDIUM' });
    if (c) go(`/room/${c}`);
  };
  return <Page><Title />
    <p className="mb-5 text-lg leading-snug text-paper">Settle an island against a friend or the computer. Send a link and play from anywhere, with no account.</p>
    <div className="card space-y-4 p-4">
      <NameField />
      <button className="btn btn-main min-h-[52px] w-full text-lg" disabled={busy} onClick={() => void create()}>{busy ? 'Creating…' : 'Play a friend'}</button>
      <button className="btn min-h-[52px] w-full text-lg" disabled={busy} onClick={() => void create(true)}>Play the computer</button>
      <form className="border-t border-ink/15 pt-4" onSubmit={(e) => { e.preventDefault(); if (CODE_RE.test(clean)) go(`/room/${clean}`); else toast('Room codes have 6 letters and digits, never 0, O, 1, I or L.'); }}>
        <label className="mb-1 block text-sm font-semibold" htmlFor="code">Have a room code?</label>
        <div className="flex gap-1.5"><input id="code" className="field font-bold uppercase tracking-[.2em]" value={code} maxLength={8} autoComplete="off" autoCapitalize="characters" spellCheck={false} onChange={(e) => setCode(e.target.value)} />
          <button className="btn" disabled={clean.length !== 6}>Join</button></div>
      </form>
    </div>
    <div className="mt-4 flex gap-1.5">
      <button className="btn flex-1" onClick={() => go('/local')}>Play on one device</button>
      <button className="btn flex-1" onClick={() => setRules(true)}>How to play</button></div>
    {rules && <Dialog title="How to play" onClose={() => setRules(false)}><Rules /></Dialog>}
  </Page>;
}

function RoomPage({ code }: { code: string }) {
  const s = useStore(online);
  useEffect(() => { online.enter(code); }, [code]);
  const quit = () => { online.leave(); go('/'); };
  if (s.refused) return <Page><Title /><div className="card space-y-3 p-4"><h2 className="text-2xl">Cannot join {code}</h2><p>{s.refused}</p>
    <button className="btn btn-main w-full" onClick={quit}>Back to start</button></div></Page>;
  if (!s.room) return <Page><Title /><div className="card p-4" role="status">{s.online ? 'Joining the room…' : 'Connecting…'}</div></Page>;
  const table: Table = { ...s, room: s.room, local: false, act: online.act, command: online.command };
  return s.room.game ? <Game key={s.room.you} t={table} quit={quit} /> : <Lobby t={table} quit={quit} />;
}

function Lobby({ t, quit }: { t: Table; quit(): void }) {
  const { room } = t;
  const link = `${location.origin}/room/${room.code}`;
  const me = room.seats[room.you]!;
  const full = room.seats.every(Boolean);
  const bot = room.seats[1]?.bot ?? null;
  const [copied, setCopied] = useState(false);
  const [rules, setRules] = useState(false);
  const share = async () => {
    try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2500); } catch {
      toast('Copying is blocked here. Select the link and copy it.');
    }
  };
  return <Page>
    <div className="mb-4 flex items-start justify-between text-paper"><div><p className="text-sm">Room</p>
      <h1 className="font-sans text-4xl tracking-[.15em]" data-testid="code">{room.code}</h1><PairBadge /></div>
      <button className="btn" onClick={quit}>Leave</button></div>
    <div className="card space-y-5 p-4">
      {!full && <div><p className="mb-1.5 text-sm font-semibold">Send this link to your opponent</p>
        <div className="flex gap-1.5"><input className="field text-sm" readOnly value={link} aria-label="Invite link" onFocus={(e) => e.target.select()} />
          <button className="btn btn-main whitespace-nowrap" onClick={() => void share()}>{copied ? 'Copied' : 'Copy link'}</button></div>
        {room.you === 0 && <button className="btn mt-1.5 w-full" onClick={() => t.command({ type: 'ADD_BOT', level: 'MEDIUM' })}>Play the computer instead</button>}</div>}
      <ul className="space-y-1.5">{room.seats.map((s, i) => <li key={i} className="flex items-center gap-2 rounded-md border border-l-8 border-ink/20 bg-white px-3 py-2" style={{ borderLeftColor: i ? '#D97706' : '#1D4ED8' }}>
        <span className="min-w-0 flex-1 truncate font-semibold">{s ? s.name : 'Waiting for a player'}{i === room.you && <span className="font-normal text-soft"> (you)</span>}{s?.bot && <span className="font-normal text-soft"> (computer)</span>}</span>
        {s && <span className={`text-sm ${s.ready ? 'font-bold text-[#2F6B3A]' : 'text-soft'}`}>{t.awaySince[i] !== null ? 'Reconnecting' : s.ready ? 'Ready' : 'Not ready'}</span>}</li>)}</ul>
      {bot && <div className="space-y-2">
        <Choice<AiLevel> label="Computer strength" value={bot} onChange={(level) => t.command({ type: 'ADD_BOT', level })} options={[
          ['EASY', 'Easy', 'Makes plenty of mistakes. Good for learning.'],
          ['MEDIUM', 'Medium', 'Builds sensibly but misses chances.'],
          ['HARD', 'Hard', 'Plans ahead, blocks your routes and uses its trade tokens. It never sees your cards.']]} />
        <button className="btn w-full text-sm" onClick={() => t.command({ type: 'REMOVE_BOT' })}>Invite a friend instead</button></div>}
      <NameField onDone={() => online.rename()} />
      <button className={`btn min-h-[52px] w-full text-lg ${me.ready ? '' : 'btn-main'}`} disabled={!full || !t.online} onClick={() => t.command({ type: 'TOGGLE_READY' })}>
        {!full ? 'Waiting for your opponent' : bot ? 'Start match' : me.ready ? 'Not ready after all' : "I'm ready"}</button>
      <div className="border-t border-ink/15 pt-4"><h2 className="mb-2 text-xl">Rules for this match</h2>
        {room.you !== 0 && <p className="mb-2 text-sm text-soft">The host chooses these.</p>}
        <SettingsForm value={room.settings} disabled={room.you !== 0} onChange={(settings) => t.command({ type: 'UPDATE_SETTINGS', settings })} />
        <p className="mt-3 text-sm text-soft">The bank never runs out of cards.</p>
        <button className="btn mt-3 w-full" onClick={() => setRules(true)}>How to play</button></div>
    </div>
    {rules && <Dialog title="How to play" onClose={() => setRules(false)}><Rules /></Dialog>}
  </Page>;
}

function LocalPage() {
  const s = useStore(hotseat);
  const [settings, set] = useState<Settings>(s.game?.settings ?? DEFAULT_SETTINGS);
  if (!s.game) return <Page><Title /><div className="card space-y-4 p-4"><h2 className="text-2xl">Two players, one device</h2>
    <p className="text-soft">Pass the device when asked. Cards stay covered in between.</p>
    <SettingsForm value={settings} onChange={set} noTimer />
    <button className="btn btn-main min-h-[52px] w-full text-lg" onClick={() => hotseat.start(settings)}>Start</button>
    <button className="btn w-full" onClick={() => go('/')}>Back</button></div></Page>;
  if (s.curtain) return <Page><Title /><div className="card space-y-4 p-4 text-center">
    <h2 className="text-3xl">Pass to {s.viewer ? 'Amber' : 'Blue'}</h2>
    <button className="btn btn-main min-h-[56px] w-full text-lg" onClick={hotseat.reveal}>I am {s.viewer ? 'Amber' : 'Blue'}, show my cards</button>
    <button className="btn w-full" onClick={() => { hotseat.quit(); go('/'); }}>Abandon match</button></div></Page>;
  return <Game key={s.viewer} t={hotseat.table(s)} quit={() => { hotseat.quit(); go('/'); }} />;
}
