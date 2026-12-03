/**
 * RemoteD1 (used by the GitHub Actions fundamentals import) against a fake D1
 * REST API backed by real SQLite with the real migrations: the full
 * company.fundamentals → company.compute flow must give the same data as the
 * in-Worker path.
 */
import { describe, expect, it, vi, afterEach } from 'vitest';
import { normalizeCompanyFacts } from '@equity-radar/core';
import { buildSyntheticCompanyFacts } from '../../../packages/core/test/fixtures/synthetic-companyfacts';
import { TestD1, makeEnv } from './d1-shim';
import { RemoteD1, inlineParams, sqlLiteral } from '../scripts/remote-d1';
import { handleMessage } from '../src/jobs/handlers';
import { universeStatements } from '../src/db/repo';
import type { Env } from '../src/env';
import type { JobMessage } from '../src/jobs/messages';

function fakeApi(sqlite: TestD1) {
  return (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { sql: string; params?: unknown[] };
    let result;
    if (body.params) {
      const st = sqlite.db.prepare(body.sql);
      // Same binding rule as the D1 shim: ?N placeholders bind by position number.
      const args = (/\?\d/.test(body.sql) ? [Object.fromEntries(body.params.map((v, i) => [i + 1, v]))] : body.params) as never[];
      result = st.reader ? [{ success: true, results: st.all(...args) }] : (st.run(...args), [{ success: true, results: [] }]);
    } else {
      // Like the real API: one result per statement.
      result = body.sql.split(';\n').map((one) => {
        const st = sqlite.db.prepare(one);
        return st.reader ? { success: true, results: st.all() } : (st.run(), { success: true, results: [] });
      });
    }
    return new Response(JSON.stringify({ success: true, result }), { status: 200 });
  }) as unknown as typeof fetch;
}

describe('SQL literal inlining', () => {
  it('escapes strings and handles ?N and bare ?', () => {
    expect(sqlLiteral("O'Reilly")).toBe("'O''Reilly'");
    expect(sqlLiteral(null)).toBe('NULL');
    expect(sqlLiteral(Number.NaN)).toBe('NULL');
    expect(inlineParams(`SELECT ?2, ?1, 'a?b'`, ['x', 3])).toBe(`SELECT 3, 'x', 'a?b'`);
    expect(inlineParams(`VALUES (?, ?)`, [1, "it's"])).toBe(`VALUES (1, 'it''s')`);
  });
});

describe('fundamentals import through RemoteD1', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('imports and computes a company like the Worker does', async () => {
    const facts = buildSyntheticCompanyFacts();
    const subs = { cik: '9999999', name: 'SYNTHETIC TESTCO', sic: '7372', sicDescription: 'Services-Prepackaged Software', fiscalYearEnd: '1231', addresses: { business: { stateOrCountry: 'CA' } }, filings: { recent: { accessionNumber: [], form: [], filingDate: [], reportDate: [], primaryDocument: [], primaryDocDescription: [] } } };
    vi.stubGlobal('fetch', async (url: string) => {
      if (String(url).includes('companyfacts')) return new Response(JSON.stringify(facts));
      if (String(url).includes('submissions')) return new Response(JSON.stringify(subs));
      return new Response('not found', { status: 404 });
    });

    const sqlite = new TestD1();
    const db = new RemoteD1({ accountId: 'acc', databaseId: 'db', apiToken: 't', minIntervalMs: 0, fetchImpl: fakeApi(sqlite) });
    const pending: JobMessage[] = [];
    const env = {
      ...makeEnv(),
      DB: db as unknown as D1Database,
      JOBS: { send: async (b: JobMessage) => void pending.push(b), sendBatch: async (m: Array<{ body: JobMessage }>) => void pending.push(...m.map((x) => x.body)) },
    } as unknown as Env;

    await db.batch(universeStatements(db as unknown as D1Database, [{ cik: '0009999999', name: "SYNTHETIC TESTCO's (fixture)", symbol: 'SYNT', exchange: 'TESTEX' }]) as never);
    const c = (await db.prepare(`SELECT id FROM companies WHERE cik = '0009999999'`).first<{ id: number }>())!;
    await handleMessage(env, { type: 'company.fundamentals', companyId: c.id, cik: '0009999999' });
    while (pending.length) await handleMessage(env, pending.shift()!);

    const expected = normalizeCompanyFacts(facts).periods.length;
    const n = sqlite.db.prepare(`SELECT COUNT(*) AS n FROM financial_periods WHERE company_id = ?`).get(c.id) as { n: number };
    expect(n.n).toBe(expected);
    const scores = sqlite.db.prepare(`SELECT COUNT(*) AS n FROM company_scores WHERE company_id = ?`).get(c.id) as { n: number };
    expect(scores.n).toBe(5);
    const co = sqlite.db.prepare(`SELECT name, fundamentals_updated_at FROM companies WHERE id = ?`).get(c.id) as { name: string; fundamentals_updated_at: string | null };
    expect(co.name).toBe("SYNTHETIC TESTCO's (fixture)");
    expect(co.fundamentals_updated_at).not.toBeNull();
  });
});
