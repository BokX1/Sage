// One SQLite file. Most features keep their records in `items`, so undo works the same way for all of them.
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';

const SCHEMA = [
  `CREATE TABLE settings(guild TEXT, key TEXT, value TEXT NOT NULL, PRIMARY KEY(guild, key)) WITHOUT ROWID;
   CREATE TABLE items(guild TEXT, kind TEXT, key TEXT, data TEXT NOT NULL, created INTEGER NOT NULL,
     PRIMARY KEY(guild, kind, key)) WITHOUT ROWID;
   CREATE INDEX items_kind ON items(kind);
   CREATE TABLE counters(guild TEXT, kind TEXT, n INTEGER NOT NULL, PRIMARY KEY(guild, kind)) WITHOUT ROWID;
   CREATE TABLE cases(guild TEXT, id INTEGER, user TEXT NOT NULL, staff TEXT NOT NULL, action TEXT NOT NULL,
     reason TEXT NOT NULL, rule TEXT, source TEXT NOT NULL, evidence TEXT, channel TEXT, ms INTEGER, log INTEGER,
     verdict INTEGER, state TEXT NOT NULL DEFAULT 'active', appeal TEXT, created INTEGER NOT NULL, PRIMARY KEY(guild, id)) WITHOUT ROWID;
   CREATE INDEX cases_user ON cases(guild, user);
   CREATE INDEX cases_age ON cases(created);
   CREATE VIRTUAL TABLE cases_text USING fts5(text, guild UNINDEXED, id UNINDEXED, tokenize='porter unicode61');
   CREATE TABLE log(id INTEGER PRIMARY KEY, guild TEXT NOT NULL, staff TEXT NOT NULL, level INTEGER NOT NULL, action TEXT NOT NULL,
     target TEXT, summary TEXT NOT NULL, undo TEXT, undone TEXT, created INTEGER NOT NULL);
   CREATE INDEX log_guild ON log(guild, id);
   CREATE TABLE messages(id TEXT PRIMARY KEY, guild TEXT NOT NULL, channel TEXT NOT NULL, user TEXT NOT NULL,
     roles TEXT NOT NULL, text TEXT NOT NULL, meta TEXT NOT NULL, created INTEGER NOT NULL) WITHOUT ROWID;
   CREATE INDEX messages_time ON messages(guild, created);
   CREATE INDEX messages_age ON messages(created);
   CREATE TABLE verdicts(id INTEGER PRIMARY KEY, guild TEXT NOT NULL, rule TEXT NOT NULL, version TEXT NOT NULL, message TEXT,
     channel TEXT, user TEXT, text TEXT, why TEXT, sure REAL NOT NULL, acted INTEGER NOT NULL DEFAULT 0, state TEXT, staff TEXT,
     created INTEGER NOT NULL);
   CREATE INDEX verdicts_rule ON verdicts(guild, rule, version);
   CREATE TABLE jobs(id INTEGER PRIMARY KEY, guild TEXT NOT NULL, kind TEXT NOT NULL, key TEXT NOT NULL, due INTEGER NOT NULL,
     data TEXT NOT NULL, UNIQUE(guild, kind, key));
   CREATE INDEX jobs_due ON jobs(due);
   CREATE TABLE xp(guild TEXT, user TEXT, xp INTEGER NOT NULL, last INTEGER NOT NULL, PRIMARY KEY(guild, user)) WITHOUT ROWID;
   CREATE INDEX xp_top ON xp(guild, xp);
   CREATE TABLE spend(day TEXT, guild TEXT, usd REAL NOT NULL, calls INTEGER NOT NULL, PRIMARY KEY(day, guild)) WITHOUT ROWID;`,
];

/** The database version this Sage writes. */
export const VERSION = SCHEMA.length;

export type Row = Record<string, any>;

export class Db {
  readonly raw: DatabaseSync;
  private readonly cache = new Map<string, StatementSync>();

  constructor(file: string) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
    this.raw = new DatabaseSync(file);
    this.raw.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA cache_size = -4000;
      PRAGMA busy_timeout = 5000; PRAGMA journal_size_limit = 8000000;`);
    const version = Number(this.get('PRAGMA user_version')!.user_version);
    if (version > SCHEMA.length) throw new Error('This database was made by a newer Sage. Update Sage or restore a backup.');
    for (let i = version; i < SCHEMA.length; i++) this.tx(() => this.raw.exec(`${SCHEMA[i]!}; PRAGMA user_version = ${i + 1}`));
  }

  private prepare(sql: string) {
    let statement = this.cache.get(sql);
    if (!statement) this.cache.set(sql, (statement = this.raw.prepare(sql)));
    return statement;
  }
  all<T = Row>(sql: string, ...args: SQLInputValue[]): T[] {
    return this.prepare(sql).all(...args) as T[];
  }
  get<T = Row>(sql: string, ...args: SQLInputValue[]): T | undefined {
    return this.prepare(sql).get(...args) as T | undefined;
  }
  run(sql: string, ...args: SQLInputValue[]) {
    const { changes, lastInsertRowid } = this.prepare(sql).run(...args);
    return { changes: Number(changes), id: Number(lastInsertRowid) };
  }
  /** Goes through rows one at a time, so a large table never sits in memory. */
  each(sql: string, ...args: SQLInputValue[]) {
    return this.raw.prepare(sql).iterate(...args) as Iterable<Row>;
  }
  tx<T>(work: () => T): T {
    this.raw.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.raw.exec('COMMIT');
      return result;
    } catch (error) {
      this.raw.exec('ROLLBACK');
      throw error;
    }
  }

  /** The next number in a server's own sequence, such as its case numbers. */
  next(guild: string, kind: string): number {
    return Number(
      this.get('INSERT INTO counters VALUES(?,?,1) ON CONFLICT DO UPDATE SET n = n + 1 RETURNING n', guild, kind)!.n,
    );
  }

  item<T = any>(guild: string, kind: string, key: string): T | undefined {
    const row = this.get('SELECT data FROM items WHERE guild=? AND kind=? AND key=?', guild, kind, key);
    return row && JSON.parse(row.data);
  }
  items<T = any>(guild: string, kind: string): { key: string; data: T; created: number }[] {
    return this.all('SELECT key, data, created FROM items WHERE guild=? AND kind=? ORDER BY created, key', guild, kind).map((r) => ({
      key: r.key,
      data: JSON.parse(r.data),
      created: r.created,
    }));
  }
  put(guild: string, kind: string, key: string, data: unknown) {
    this.run(
      'INSERT INTO items VALUES(?,?,?,?,?) ON CONFLICT DO UPDATE SET data = excluded.data',
      guild, kind, key, JSON.stringify(data), Date.now(),
    );
  }
  drop(guild: string, kind: string, key: string) {
    return this.run('DELETE FROM items WHERE guild=? AND kind=? AND key=?', guild, kind, key).changes > 0;
  }

  /** Schedules work that survives a restart. The same guild, kind and key replaces the earlier job. */
  job(guild: string, kind: string, key: string, due: number, data: unknown = {}) {
    this.run(
      'INSERT INTO jobs(guild,kind,key,due,data) VALUES(?,?,?,?,?) ON CONFLICT DO UPDATE SET due=excluded.due, data=excluded.data',
      guild, kind, key, Math.round(due), JSON.stringify(data),
    );
  }
  unjob(guild: string, kind: string, key: string) {
    return this.run('DELETE FROM jobs WHERE guild=? AND kind=? AND key=?', guild, kind, key).changes > 0;
  }

  close() {
    this.cache.clear();
    this.raw.close();
  }
}
