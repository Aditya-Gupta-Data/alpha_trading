import { randomHex256, randomHex256 as rand } from '../shared/rng';
import { TOKEN_RE } from '../shared/protocol';

/** Storage that shrugs when the browser blocks it (private windows, strict settings). */
export const store = {
  get(k: string) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* session-only play still works */ } },
  del(k: string) { try { localStorage.removeItem(k); } catch { /* nothing to remove */ } },
};

const ADJ = ['Brisk', 'Salty', 'Quiet', 'Bold', 'Sunny', 'Stormy', 'Clever', 'Wandering'];
const NOUN = ['Heron', 'Otter', 'Gull', 'Tern', 'Seal', 'Puffin', 'Crab', 'Osprey'];

function load(key: string, ok: (v: string) => boolean, make: () => string) {
  const old = store.get(key);
  if (old && ok(old)) return old;
  const v = make();
  store.set(key, v);
  return v;
}
export const sessionToken = load('isle_session_token', (v) => TOKEN_RE.test(v), randomHex256);

let name = load('isle_display_name', (v) => v.length > 0, () => {
  const n = parseInt(rand().slice(0, 4), 16);
  return `${ADJ[n % 8]} ${NOUN[(n >> 3) % 8]}`;
});
export const displayName = () => name;
export function setDisplayName(v: string) { name = v.trim() || name; store.set('isle_display_name', name); }

/** crypto.randomUUID needs https; plain-http play on a home network should work too. */
export const newActionId = () => rand().slice(0, 32);
