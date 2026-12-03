/**
 * Minimal D1Database implementation on top of better-sqlite3 for unit/integration
 * tests. Applies the real migrations so tests exercise the production schema.
 */
import Database from 'better-sqlite3';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

type Params = unknown[];

const norm = (v: unknown) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v);

class Stmt {
  params: Params = [];
  constructor(
    private db: Database.Database,
    public sql: string,
  ) {}
  bind(...p: Params) {
    const s = new Stmt(this.db, this.sql);
    s.params = p.map(norm);
    return s;
  }
  private args() {
    if (/\?\d/.test(this.sql)) return [Object.fromEntries(this.params.map((v, i) => [i + 1, v]))];
    return this.params;
  }
  private prep() {
    return this.db.prepare(this.sql);
  }
  async first<T>(col?: string): Promise<T | null> {
    const st = this.prep();
    const row = (st.reader ? st.get(...this.args()) : (st.run(...this.args()), undefined)) as Record<string, unknown> | undefined;
    if (!row) return null;
    return (col ? row[col] : row) as T;
  }
  async all<T>() {
    const st = this.prep();
    const results = st.reader ? (st.all(...this.args()) as T[]) : (st.run(...this.args()), [] as T[]);
    return { results, success: true, meta: {} };
  }
  async run() {
    const st = this.prep();
    if (st.reader) {
      const results = st.all(...this.args());
      return { results, success: true, meta: { changes: 0 } };
    }
    const r = st.run(...this.args());
    return { results: [], success: true, meta: { changes: r.changes, last_row_id: Number(r.lastInsertRowid) } };
  }
}

export class TestD1 {
  db: Database.Database;
  constructor() {
    this.db = new Database(':memory:');
    this.db.pragma('foreign_keys = ON');
    const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) this.db.exec(readFileSync(join(dir, f), 'utf8'));
  }
  prepare(sql: string) {
    return new Stmt(this.db, sql);
  }
  async batch(stmts: Stmt[]) {
    const out: Array<{ results: unknown[]; success: boolean; meta: unknown }> = [];
    const tx = this.db.transaction(() => {
      for (const s of stmts) {
        const st = this.db.prepare(s.sql);
        const args = /\?\d/.test(s.sql) ? [Object.fromEntries(s.params.map((v, i) => [i + 1, v]))] : s.params;
        if (st.reader) out.push({ results: st.all(...args), success: true, meta: {} });
        else {
          st.run(...args);
          out.push({ results: [], success: true, meta: {} });
        }
      }
    });
    tx();
    return out;
  }
  async exec(sql: string) {
    this.db.exec(sql);
    return { count: 0, duration: 0 };
  }
}

export class TestR2 {
  store = new Map<string, string>();
  async put(key: string, value: string) {
    this.store.set(key, value);
    return {};
  }
  async get(key: string) {
    const v = this.store.get(key);
    return v === undefined ? null : { text: async () => v };
  }
}

export class TestQueue {
  sent: unknown[] = [];
  async send(body: unknown) {
    this.sent.push(body);
  }
  async sendBatch(msgs: Array<{ body: unknown }>) {
    this.sent.push(...msgs.map((m) => m.body));
  }
}

export function makeEnv(overrides: Record<string, unknown> = {}) {
  return {
    DB: new TestD1() as unknown as D1Database,
    BUCKET: new TestR2() as unknown as R2Bucket,
    JOBS: new TestQueue() as unknown as Queue,
    SEC_USER_AGENT: 'EquityRadarTest test@example.com',
    APP_PASSWORD: 'correct horse',
    SESSION_SECRET: 'test-secret-test-secret-test-secret',
    ...overrides,
  } as unknown as import('../src/env').Env & { JOBS: TestQueue & Queue; BUCKET: TestR2 & R2Bucket };
}
