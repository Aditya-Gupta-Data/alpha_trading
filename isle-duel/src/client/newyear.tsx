import { useEffect, useState } from 'react';
import { store } from './identity';
import { chime } from './sound';
import { useNow } from './ui';

/** Who this copy of the game is for. */
export const PAIR = 'Adi & Mac';
/** One shared moment, India time, so both screens reach zero together. */
const MIDNIGHT = Date.parse('2027-01-01T00:00:00+05:30');
const PARTY_ENDS = MIDNIGHT + 48 * 3600_000;

const two = (n: number) => String(n).padStart(2, '0');
function left(now: number) {
  const s = Math.max(0, Math.ceil((MIDNIGHT - now) / 1000));
  return `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}

/** The names, with the countdown while it is running and the greeting just after. */
export function PairBadge({ small }: { small?: boolean }) {
  const now = useNow(Date.now() < PARTY_ENDS);
  const line = now < MIDNIGHT ? <>2027 in <span className="font-bold tabular-nums" data-testid="countdown">{left(now)}</span></>
    : now < PARTY_ENDS ? 'Happy New Year' : null;
  if (small) {
    return <div className="pointer-events-none absolute bottom-2 left-3 text-xs leading-snug text-paper/90" data-testid="pair">
      <p className="font-display text-sm font-bold">{PAIR}</p>{line && <p>{line}</p>}</div>;
  }
  return <div className="mt-3 flex flex-wrap items-baseline gap-x-3 text-paper" data-testid="pair">
    <p className="font-display text-2xl font-bold text-[#F2C14E]">{PAIR}</p>{line && <p className="text-lg">{line}</p>}</div>;
}

const COLOURS = ['#F2C14E', '#FBF7EC', '#D97706', '#5B8FF9', '#7FB069', '#E4572E'];
const SEEN = 'isle_newyear_2027';

/** Plays once per device, at midnight or on the first visit after it. Never takes a tap away from the game. */
export function NewYearParty() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (store.get(SEEN) || Date.now() >= PARTY_ENDS) return;
    let stop = 0;
    const tick = setInterval(() => {
      if (Date.now() < MIDNIGHT) return;
      clearInterval(tick); store.set(SEEN, '1'); setOn(true); chime('turn');
      stop = window.setTimeout(() => setOn(false), 9000);
    }, 250);
    return () => { clearInterval(tick); clearTimeout(stop); };
  }, []);
  if (!on) return null;
  return <div className="pointer-events-none fixed inset-0 z-[60] overflow-hidden" role="status" data-testid="party">
    {Array.from({ length: 70 }, (_, i) => <span key={i} className="confetti" aria-hidden="true" style={{
      left: `${(i * 61.8) % 100}%`, background: COLOURS[i % COLOURS.length], width: 7 + (i % 3) * 3, height: 12 + (i % 4) * 3,
      animationDelay: `${(i * 0.37) % 4}s`, animationDuration: `${3.2 + (i % 5) * 0.5}s` }} />)}
    <div className="absolute inset-x-4 top-[24%] text-center"><div className="greeting inline-block rounded-lg bg-ink px-6 py-4 text-paper shadow-lg shadow-black/40">
      <p className="font-display text-3xl font-bold text-[#F2C14E]">Happy New Year</p><p className="mt-1 text-xl font-semibold">{PAIR}, 2027</p></div></div>
  </div>;
}
