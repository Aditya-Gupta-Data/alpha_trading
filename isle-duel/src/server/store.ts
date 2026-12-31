import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { RoomSnapshot } from './room';

/** One replayable entry: a validated intent, or an event raised by the server. */
export interface LoggedAction { seat: number | null; action: unknown; at: number }

/**
 * Write-through persistence. The snapshot and its log entry commit together, before the
 * result is broadcast, so a restart can never lose a move that a player has already seen.
 */
export class Store {
  private db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS rooms (code TEXT PRIMARY KEY, snapshot TEXT NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS matches (
        code TEXT, match_no INTEGER, seed TEXT NOT NULL, settings TEXT NOT NULL, first_seat INTEGER NOT NULL,
        started_at INTEGER NOT NULL, PRIMARY KEY (code, match_no));
      CREATE TABLE IF NOT EXISTS action_log (
        id INTEGER PRIMARY KEY, code TEXT NOT NULL, match_no INTEGER NOT NULL, seat INTEGER, action TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS action_log_match ON action_log (code, match_no, id);
    `);
  }

  load(code: string): RoomSnapshot | null {
    const row = this.db.prepare('SELECT snapshot FROM rooms WHERE code = ?').get(code);
    return row ? JSON.parse(row.snapshot as string) : null;
  }

  save(snap: RoomSnapshot, entry?: LoggedAction) {
    this.db.exec('BEGIN');
    try {
      this.db.prepare('INSERT INTO rooms VALUES (?, ?, ?) ON CONFLICT (code) DO UPDATE SET snapshot = excluded.snapshot, updated_at = excluded.updated_at')
        .run(snap.code, JSON.stringify(snap), Date.now());
      if (entry) {
        this.db.prepare('INSERT INTO action_log (code, match_no, seat, action, at) VALUES (?, ?, ?, ?, ?)')
          .run(snap.code, snap.matchNo, entry.seat, JSON.stringify(entry.action), entry.at);
      }
      this.db.exec('COMMIT');
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }

  startMatch(code: string, matchNo: number, seed: string, settings: unknown, firstSeat: number) {
    this.db.prepare('INSERT INTO matches VALUES (?, ?, ?, ?, ?, ?)')
      .run(code, matchNo, seed, JSON.stringify(settings), firstSeat, Date.now());
  }

  match(code: string, matchNo: number) {
    const m = this.db.prepare('SELECT * FROM matches WHERE code = ? AND match_no = ?').get(code, matchNo);
    if (!m) return null;
    const actionLog = this.db.prepare('SELECT seat, action, at FROM action_log WHERE code = ? AND match_no = ? ORDER BY id')
      .all(code, matchNo).map((r) => ({ seat: r.seat as number | null, action: JSON.parse(r.action as string), at: r.at as number }));
    return { seed: m.seed as string, settings: JSON.parse(m.settings as string), firstSeat: m.first_seat as 0 | 1, actionLog };
  }

  remove(code: string) {
    for (const t of ['rooms', 'matches', 'action_log']) this.db.prepare(`DELETE FROM ${t} WHERE code = ?`).run(code);
  }

  prune(olderThanMs: number) {
    for (const r of this.db.prepare('SELECT code FROM rooms WHERE updated_at < ?').all(Date.now() - olderThanMs)) {
      this.remove(r.code as string);
    }
  }

  close() { this.db.close(); }
}
