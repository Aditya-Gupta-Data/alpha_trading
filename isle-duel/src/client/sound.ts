import { store } from './identity';

let ctx: AudioContext | null = null;
let muted = store.get('isle_muted') === '1';
export const isMuted = () => muted;
export function setMuted(v: boolean) { muted = v; store.set('isle_muted', v ? '1' : '0'); }

/** Browsers only allow sound after a touch, so the context is opened on the first one. */
export function unlockAudio() {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
  } catch { /* no audio on this device */ }
}

export function chime(kind: 'turn' | 'nudge') {
  if (!ctx || muted) return;
  const notes = kind === 'turn' ? [660, 880] : [880, 660, 880];
  notes.forEach((hz, i) => {
    const at = ctx!.currentTime + i * 0.13;
    const osc = ctx!.createOscillator(); const gain = ctx!.createGain();
    osc.frequency.value = hz;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(0.18, at + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.22);
    osc.connect(gain).connect(ctx!.destination);
    osc.start(at); osc.stop(at + 0.24);
  });
}
