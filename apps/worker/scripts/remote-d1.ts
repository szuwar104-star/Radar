/**
 * A minimal D1Database implementation over the Cloudflare D1 REST API, so Worker
 * code (handlers, repo, compute) can run outside the Worker, e.g. in GitHub
 * Actions, without the Workers Free CPU limit.
 *
 * Single statements use bound parameters. Batches are sent as one multi-statement
 * request with values inlined as SQL literals (the REST endpoint takes parameters
 * only for a single statement); inlining escapes strings and only allows
 * finite numbers, booleans, null and strings.
 */

type Value = string | number | boolean | null | undefined;

export interface RemoteD1Options {
  accountId: string;
  databaseId: string;
  apiToken: string;
  /** Minimum gap between API calls, to stay under the Cloudflare API rate limit. */
  minIntervalMs?: number;
  fetchImpl?: typeof fetch;
}

interface ApiResult {
  results?: Record<string, unknown>[];
  success: boolean;
  meta?: Record<string, unknown>;
}

export function sqlLiteral(v: Value): string {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'boolean') return v ? '1' : '0';
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return 'NULL';
    return String(v);
  }
  if (typeof v === 'string') return `'${v.replace(/'/g, "''")}'`;
  throw new Error(`Unsupported SQL value: ${typeof v}`);
}

/** Replace ?N and bare ? placeholders outside string literals with SQL literals. */
export function inlineParams(sql: string, params: Value[]): string {
  let out = '';
  let seq = 0;
  let inString = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i]!;
    if (ch === "'") {
      inString = !inString;
      out += ch;
      continue;
    }
    if (ch === '?' && !inString) {
      let j = i + 1;
      while (j < sql.length && /[0-9]/.test(sql[j]!)) j++;
      const idx = j > i + 1 ? Number(sql.slice(i + 1, j)) - 1 : seq++;
      if (idx < 0 || idx >= params.length) throw new Error(`Missing SQL parameter ${idx + 1}`);
      out += sqlLiteral(params[idx]);
      i = j - 1;
      continue;
    }
    out += ch;
  }
  return out;
}

export class RemoteD1 {
  private last = 0;
  calls = 0;
  /** Sum of meta.rows_written reported by D1 (the quantity the Free plan limits to 100k/day). */
  rowsWritten = 0;
  constructor(private o: RemoteD1Options) {}

  private async call(body: unknown): Promise<ApiResult[]> {
    const gap = this.o.minIntervalMs ?? 250;
    const wait = this.last + gap - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    this.last = Date.now();
    this.calls++;
    const url = `https://api.cloudflare.com/client/v4/accounts/${this.o.accountId}/d1/database/${this.o.databaseId}/query`;
    for (let attempt = 0; ; attempt++) {
      const res = await (this.o.fetchImpl ?? fetch)(url, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.o.apiToken}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (res.status === 429 && attempt < 5) {
        await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
        continue;
      }
      const json = (await res.json()) as { success: boolean; errors?: Array<{ message: string }>; result?: ApiResult[] };
      if (!res.ok || !json.success) throw new Error(`D1 API ${res.status}: ${(json.errors ?? []).map((e) => e.message).join('; ') || 'unknown error'}`);
      for (const r of json.result ?? []) this.rowsWritten += Number(r.meta?.rows_written ?? 0);
      return json.result ?? [];
    }
  }

  prepare(sql: string) {
    return new RemoteStatement(this, sql, []);
  }

  /** @internal */
  async exec1(sql: string, params: Value[]): Promise<ApiResult> {
    const r = await this.call({ sql, params: params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : p)) });
    return r[0] ?? { success: true, results: [] };
  }

  async batch(stmts: RemoteStatement[]): Promise<ApiResult[]> {
    if (stmts.length === 0) return [];
    const sql = stmts.map((s) => inlineParams(s.sql, s.params).trim().replace(/;$/, '')).join(';\n');
    const r = await this.call({ sql });
    if (r.length === stmts.length) return r;
    // The API returned one combined result: re-run the statements whose rows the caller
    // needs (SELECT / RETURNING, all idempotent upserts or reads here) one at a time.
    const out: ApiResult[] = [];
    for (const s of stmts) {
      const needsRows = /\bRETURNING\b/i.test(s.sql) || /^\s*SELECT\b/i.test(s.sql);
      out.push(needsRows ? await this.exec1(s.sql, s.params) : { success: true, results: [] });
    }
    return out;
  }
}

export class RemoteStatement {
  constructor(
    private db: RemoteD1,
    readonly sql: string,
    readonly params: Value[],
  ) {}

  bind(...values: Value[]) {
    return new RemoteStatement(this.db, this.sql, values);
  }

  async all<T = Record<string, unknown>>(): Promise<{ results: T[]; success: boolean; meta: Record<string, unknown> }> {
    const r = await this.db.exec1(this.sql, this.params);
    return { results: (r.results ?? []) as T[], success: true, meta: r.meta ?? {} };
  }

  async first<T = Record<string, unknown>>(col?: string): Promise<T | null> {
    const { results } = await this.all<Record<string, unknown>>();
    const row = results[0];
    if (!row) return null;
    return (col ? row[col] : row) as T;
  }

  async run() {
    const r = await this.db.exec1(this.sql, this.params);
    return { success: true, results: r.results ?? [], meta: r.meta ?? {} };
  }
}
