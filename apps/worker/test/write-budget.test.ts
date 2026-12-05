/**
 * The shared daily D1 write budget of the GitHub Actions imports (fundamentals + prices).
 */
import { describe, expect, it } from 'vitest';
import { TestD1 } from './d1-shim';
import { RemoteD1 } from '../scripts/remote-d1';
import { allowance, analyticsRowsWritten, ledgerRowsWritten, recordRowsWritten, rowsWrittenToday } from '../scripts/write-budget';

function fakeApi(sqlite: TestD1) {
  return (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { sql: string; params?: unknown[] };
    let result;
    if (body.params) {
      const st = sqlite.db.prepare(body.sql);
      const args = (/\?\d/.test(body.sql) ? [Object.fromEntries(body.params.map((v, i) => [i + 1, v]))] : body.params) as never[];
      result = st.reader ? [{ success: true, results: st.all(...args) }] : (st.run(...args), [{ success: true, results: [] }]);
    } else {
      result = body.sql.split(';\n').map((one) => {
        const st = sqlite.db.prepare(one);
        return st.reader ? { success: true, results: st.all() } : (st.run(), { success: true, results: [] });
      });
    }
    return new Response(JSON.stringify({ success: true, result }), { status: 200 });
  }) as unknown as typeof fetch;
}

const remote = () => new RemoteD1({ accountId: 'acc', databaseId: 'db', apiToken: 't', minIntervalMs: 0, fetchImpl: fakeApi(new TestD1()) });

describe('shared D1 write budget', () => {
  it('limits a job to what is left of the daily budget', () => {
    expect(allowance({ jobCap: 40000, dailyBudget: 85000, writtenToday: 0 })).toBe(40000);
    expect(allowance({ jobCap: 45000, dailyBudget: 85000, writtenToday: 41000 })).toBe(44000);
    expect(allowance({ jobCap: 45000, dailyBudget: 85000, writtenToday: 90000 })).toBe(0);
  });

  it('keeps a per-day ledger that both jobs add to and drops old days', async () => {
    const db = remote();
    await recordRowsWritten(db, 'fundamentals', 38000, '2020-01-01');
    await recordRowsWritten(db, 'fundamentals', 38000, '2026-12-07');
    await recordRowsWritten(db, 'quotes', 1000, '2026-12-07');
    await recordRowsWritten(db, 'quotes', 500, '2026-12-07');
    expect(await ledgerRowsWritten(db, '2026-12-07')).toBe(39500);
    // Entries older than a week are removed by the next run.
    expect(await ledgerRowsWritten(db, '2020-01-01')).toBe(0);
  });

  it('reads Cloudflare D1 analytics, and falls back to the ledger without the permission', async () => {
    const ok = (async () =>
      new Response(JSON.stringify({ data: { viewer: { accounts: [{ d1AnalyticsAdaptiveGroups: [{ sum: { rowsWritten: 50000 } }, { sum: { rowsWritten: 2000 } }] }] } }, errors: null }))) as unknown as typeof fetch;
    const denied = (async () => new Response(JSON.stringify({ data: null, errors: [{ message: 'not authorized' }] }))) as unknown as typeof fetch;
    const db = remote();
    const o = { db, accountId: 'acc', databaseId: 'db', apiToken: 't' };
    expect(await analyticsRowsWritten({ ...o, fetchImpl: ok })).toBe(52000);
    expect(await analyticsRowsWritten({ ...o, fetchImpl: denied })).toBeNull();

    await recordRowsWritten(db, 'fundamentals', 30000);
    expect(await rowsWrittenToday({ ...o, fetchImpl: ok })).toEqual({ rows: 52000, analytics: 52000, ledger: 30000 });
    expect(await rowsWrittenToday({ ...o, fetchImpl: denied })).toEqual({ rows: 30000, analytics: null, ledger: 30000 });
  });
});
