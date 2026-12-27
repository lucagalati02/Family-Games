import { DatabaseSync } from 'node:sqlite';
import type { State } from '../game/engine.ts';

/** How old a saved game may be and still be brought back. */
const FRESH_MS = 6 * 60 * 60 * 1000;

export class Store {
  private db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, type TEXT NOT NULL, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS snapshot (id INTEGER PRIMARY KEY CHECK (id = 1), at INTEGER NOT NULL, state TEXT NOT NULL, undo TEXT);
    `);
  }

  save(at: number, type: string, data: unknown, state: State, undo: State | null): void {
    this.db.prepare('INSERT INTO events (at, type, data) VALUES (?, ?, ?)').run(at, type, JSON.stringify(data ?? null));
    this.db.prepare('INSERT OR REPLACE INTO snapshot (id, at, state, undo) VALUES (1, ?, ?, ?)')
      .run(at, JSON.stringify(state), undo ? JSON.stringify(undo) : null);
  }

  load(now: number): { state: State; undo: State | null } | null {
    const row = this.db.prepare('SELECT at, state, undo FROM snapshot WHERE id = 1').get() as
      { at: number; state: string; undo: string | null } | undefined;
    if (!row || now - row.at > FRESH_MS) return null;
    return { state: JSON.parse(row.state), undo: row.undo ? JSON.parse(row.undo) : null };
  }

  close(): void { this.db.close(); }
}
