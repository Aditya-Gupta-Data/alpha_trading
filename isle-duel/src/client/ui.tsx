import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { RESOURCE_LABEL } from '../shared/rules';
import { RESOURCES, type Hand, type Resource, type Settings } from '../shared/types';
import { ResIcon, TERRAIN } from './icons';

/** Modal sheet. Without `onClose` it is compulsory and can only be tucked away to see the map. */
export function Dialog({ title, onClose, children, wide }: { title: string; onClose?: () => void; children: ReactNode; wide?: boolean }) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [tucked, setTucked] = useState(false);
  useEffect(() => { if (!tucked) box.current?.focus(); }, [tucked]);
  if (tucked) {
    return <button className="btn btn-on fixed bottom-4 left-1/2 z-40 -translate-x-1/2 shadow-lg" onClick={() => setTucked(false)}>Back to: {title}</button>;
  }
  const close = onClose ?? (() => setTucked(true));
  return <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/45 sm:items-center sm:p-4" onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
    <div ref={box} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} onKeyDown={(e) => { if (e.key === 'Escape') close(); }}
      className={`card max-h-[88vh] w-full overflow-y-auto rounded-b-none p-4 outline-none sm:rounded-b-lg ${wide ? 'sm:max-w-2xl' : 'sm:max-w-md'}`}
      style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}>
      <div className="mb-3 flex items-start justify-between gap-3">
        <h2 id={id} className="text-2xl leading-tight">{title}</h2>
        <button className="btn shrink-0 px-3 text-sm" onClick={close}>{onClose ? 'Close' : 'See map'}</button>
      </div>
      {children}
    </div>
  </div>;
}

/** Five rows of steppers for choosing cards. */
export function CardPicker({ value, onChange, max, total }: {
  value: Partial<Hand>; onChange(v: Partial<Hand>): void; max?: Partial<Hand>; total?: number;
}) {
  const sum = RESOURCES.reduce((n, r) => n + (value[r] ?? 0), 0);
  return <div className="grid grid-cols-5 gap-1.5">
    {RESOURCES.map((r) => {
      const n = value[r] ?? 0;
      const cap = max ? max[r] ?? 0 : 19;
      const full = n >= cap || (total !== undefined && sum >= total);
      const step = (d: number) => onChange({ ...value, [r]: n + d });
      return <div key={r} className="overflow-hidden rounded-md border border-ink/25 bg-white text-center">
        <div className="flex flex-col items-center pb-1 pt-1.5 text-xs" style={{ background: TERRAIN[r] }}><ResIcon kind={r} />{RESOURCE_LABEL[r]}</div>
        <div className="py-1 text-lg font-bold tabular-nums" aria-live="polite">{n}{max && <span className="text-xs font-normal text-soft">/{cap}</span>}</div>
        <div className="flex border-t border-ink/15">
          <button className="h-11 flex-1 text-xl disabled:opacity-25" disabled={!n} aria-label={`One ${r} fewer`} onClick={() => step(-1)}>−</button>
          <button className="h-11 flex-1 border-l border-ink/15 text-xl disabled:opacity-25" disabled={full} aria-label={`One ${r} more`} onClick={() => step(1)}>+</button>
        </div>
      </div>;
    })}
  </div>;
}

export function ResourceButtons({ value, onPick, disabled }: { value?: Resource | null; onPick(r: Resource): void; disabled?: (r: Resource) => boolean }) {
  return <div className="grid grid-cols-5 gap-1.5">
    {RESOURCES.map((r) => <button key={r} disabled={disabled?.(r)} aria-pressed={value === r} onClick={() => onPick(r)}
      className={`flex min-h-[60px] flex-col items-center justify-center rounded-md border-2 text-xs disabled:opacity-30 ${value === r ? 'border-ink ring-2 ring-[#F2C14E]' : 'border-transparent'}`}
      style={{ background: TERRAIN[r] }}><ResIcon kind={r} />{RESOURCE_LABEL[r]}</button>)}
  </div>;
}

export function Choice<T extends string | number | boolean>({ label, value, options, onChange, disabled }: {
  label: string; value: T; options: [T, string, string?][]; onChange(v: T): void; disabled?: boolean;
}) {
  const hint = options.find(([v]) => v === value)?.[2];
  return <fieldset disabled={disabled}>
    <legend className="mb-1 text-sm font-semibold">{label}</legend>
    <div className="flex gap-1.5">
      {options.map(([v, text]) => <button key={String(v)} type="button" aria-pressed={v === value}
        className={`btn flex-1 px-2 text-sm leading-tight ${v === value ? 'btn-on disabled:opacity-100 disabled:hover:bg-[#F2C14E]' : ''}`} onClick={() => onChange(v)}>{text}</button>)}
    </div>
    {hint && <p className="mt-1 text-[13px] leading-snug text-soft">{hint}</p>}
  </fieldset>;
}

export function SettingsForm({ value, onChange, disabled, noTimer }: { value: Settings; onChange(s: Settings): void; disabled?: boolean; noTimer?: boolean }) {
  const set = (p: Partial<Settings>) => onChange({ ...value, ...p });
  return <div className="space-y-3">
    <Choice label="Island" disabled={disabled} value={value.mode} onChange={(mode) => set({ mode })} options={[
      ['STANDARD', '19 hexes', 'Each road or settlement you build also places a piece for a neutral faction, so the island fills up.'],
      ['COMPACT', '12 hexes', 'A small island with no neutral factions. You meet within a few turns.']]} />
    <Choice label="Dice" disabled={disabled} value={value.dice} onChange={(dice) => set({ dice })} options={[
      ['CLASSIC', 'Classic', 'Two fair dice. Streaks happen.'],
      ['BALANCED', 'Balanced', 'Rolls come from a shuffled deck with the exact spread of two dice, so dry spells are short.']]} />
    <Choice label="Robber" disabled={disabled} value={value.friendlyRobber} onChange={(friendlyRobber) => set({ friendlyRobber })} options={[
      [false, 'Anywhere'], [true, 'Friendly', 'The robber stays away from anyone with 2 visible points or fewer.']]} />
    <Choice label="Points to win" disabled={disabled} value={value.targetVp} onChange={(targetVp) => set({ targetVp })} options={[[10, '10'], [12, '12']]} />
    {!noTimer && <Choice label="Turn timer" disabled={disabled} value={value.turnTimer} onChange={(turnTimer) => set({ turnTimer })} options={[
      [0, 'None', 'Take your time. You can nudge a slow opponent.'],
      [90, '90 s', 'When time runs out the dice are rolled for you and the turn passes.'],
      [120, '120 s', 'When time runs out the dice are rolled for you and the turn passes.']]} />}
  </div>;
}

export function Rules() {
  const H = ({ children }: { children: ReactNode }) => <h3 className="mb-1 mt-4 text-lg">{children}</h3>;
  return <div className="text-[15px] leading-relaxed">
    <p>Be the first to reach the target score on your own turn.</p>
    <H>A turn</H>
    <p>Roll the dice. Every hex with that number pays 1 card to each settlement on its corners and 2 to each city. Then build and trade in any order, and end your turn. The bank never runs out.</p>
    <H>Costs</H>
    <ul className="list-disc pl-5">
      <li>Road: wood, brick</li><li>Settlement: wood, brick, sheep, wheat</li>
      <li>City, replacing a settlement: 2 wheat, 3 ore</li><li>Development card: sheep, wheat, ore</li>
    </ul>
    <H>Where you can build</H>
    <ul className="list-disc pl-5">
      <li>A road needs an empty edge touching your own road or building. Your opponent's roads do not stop you: where both roads meet, whoever builds first gets the next edge.</li>
      <li>A road cannot pass through a corner where someone else has a settlement or city.</li>
      <li>A settlement needs a corner your road reaches, at least 2 edges from every other building. Neutral buildings count too.</li>
      <li>Tap a closed spot while building and the game says why.</li>
    </ul>
    <H>Points</H>
    <p>Settlement 1, city 2, point card 1. Longest Road (at least 5 in a row) and Largest Army (at least 3 Knights played) are worth 2 each. Another building in the middle of a road breaks it.</p>
    <H>Rolling a 7</H>
    <p>Anyone holding more than 7 cards discards half, rounded down. The roller then moves the robber, which stops that hex from paying, and steals a card if the opponent has a building there.</p>
    <H>Trade tokens</H>
    <p>You start with 5. A settlement on the coast earns one, and so does one beside the desert. Trading in a Knight card earns one too. Spend at most one per turn, to swap 2 of your cards for 2 random cards from your opponent, or to send the robber back to the desert.</p>
    <H>Neutral factions (19-hex island)</H>
    <p>After each road or settlement you build, place a matching piece for one of the two neutral factions. They score nothing and only get in the way. If no neutral settlement fits, place a neutral road instead.</p>
    <H>Development cards</H>
    <p>Play at most one per turn, never on the turn you bought it. Only a Knight may be played before rolling. Point cards count by themselves and stay hidden until they win you the game.</p>
  </div>;
}

export const useNow = (active: boolean) => {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [active]);
  return now;
};
