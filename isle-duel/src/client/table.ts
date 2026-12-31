import type { RoomCommand, RoomView } from '../shared/protocol';
import type { Action } from '../shared/types';

/** What the game screen needs, whether the match runs on the server or on this device. */
export interface Table {
  room: RoomView;
  busy: boolean;
  online: boolean;
  local: boolean;
  /** Local clock times derived from the last sync. */
  turnEndsAt: number | null;
  awaySince: [number | null, number | null];
  act(a: Action): void;
  command(c: RoomCommand): void;
}

export class Emitter<T> {
  private subs = new Set<() => void>();
  constructor(private state: T) {}
  get = () => this.state;
  subscribe = (fn: () => void) => { this.subs.add(fn); return () => { this.subs.delete(fn); }; };
  set(next: T) { this.state = next; this.subs.forEach((f) => f()); }
}

export interface Toast { id: number; text: string }
export const toasts = new Emitter<Toast[]>([]);
let toastId = 0;
/** `alone` replaces what is showing, for answers to a tap. */
export function toast(text: string, alone = false) {
  const id = ++toastId;
  toasts.set([...(alone ? [] : toasts.get().filter((t) => t.text !== text)), { id, text }].slice(-3));
  setTimeout(() => toasts.set(toasts.get().filter((t) => t.id !== id)), 4500);
}
