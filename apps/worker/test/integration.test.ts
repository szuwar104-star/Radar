/**
 * Integration tests: real migrations + real SQL on SQLite, synthetic fixture
 * data (clearly labelled), mocked provider HTTP. No network access.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeCompanyFacts } from '@equity-radar/core';
import { buildSyntheticCompanyFacts } from '../../../packages/core/test/fixtures/synthetic-companyfacts';
import { makeEnv } from './d1-shim';
import { KEEP_FY, KEEP_Q, loadPeriods, recentPeriods, savePeriods, universeStatements } from '../src/db/repo';
import { computeCompany } from '../src/jobs/compute';
import { handleMessage } from '../src/jobs/handlers';
import { evaluateAlerts } from '../src/jobs/alerts';
import { app } from '../src/index';
import { createSession, verifySession, timingSafeEqual } from '../src/lib/auth';
import { buildScreenerSql, toCsv } from '../src/db/screener-sql';
import { validateQuery } from '@equity-radar/core';
import { parseReport, buildContext, SYSTEM_PROMPT, requestReport } from '../src/ai/research';
import { FinnhubProvider } from '../src/providers/finnhub';
import { FmpProvider } from '../src/providers/fmp';
import { CapabilityUnavailableError } from '../src/lib/http';

async function seedCompany(env: ReturnType<typeof makeEnv>) {
  await env.DB.batch(universeStatements(env.DB, [{ cik: '0009999999', name: 'SYNTHETIC TESTCO (fixture)', symbol: 'SYNT', exchange: 'TESTEX' }]));
  const c = (await env.DB.prepare(`SELECT id FROM companies WHERE cik = '0009999999'`).first<{ id: number }>())!;
  const r = normalizeCompanyFacts(buildSyntheticCompanyFacts());
  await savePeriods(env.DB, c.id, 'sec', r.periods, r.conceptsUsed);
  await env.DB.prepare(`UPDATE companies SET sector = 'Technology', industry = 'Test Software', reporting_currency = 'USD', shares_outstanding = ?2, shares_outstanding_as_of = ?3, fundamentals_updated_at = datetime('now') WHERE id = ?1`)
    .bind(c.id, r.sharesOutstandingDei!.value, r.sharesOutstandingDei!.asOf)
    .run();
  const sec = (await env.DB.prepare(`SELECT id FROM securities WHERE company_id = ?1`).bind(c.id).first<{ id: number }>())!;
  await env.DB.prepare(`INSERT INTO quotes (security_id, price, currency, as_of, provider_id) VALUES (?1, 20, 'USD', '2024-11-29T21:00:00Z', 'finnhub')`).bind(sec.id).run();
  return { companyId: c.id, securityId: sec.id };
}

describe('persistence', () => {
  it('applies migrations and seeds providers without keys', async () => {
    const env = makeEnv();
    const { results } = await env.DB.prepare(`SELECT id, enabled FROM data_providers ORDER BY id`).all<{ id: string }>();
    expect(results.map((r) => r.id)).toEqual(['alphavantage', 'eodhd', 'finnhub', 'fmp', 'sec', 'twelvedata']);
  });

  it('universe upsert is idempotent (no duplicate companies/securities)', async () => {
    const env = makeEnv();
    const rows = [{ cik: '0000000001', name: 'A', symbol: 'AAA', exchange: 'NYSE' }];
    await env.DB.batch(universeStatements(env.DB, rows));
    await env.DB.batch(universeStatements(env.DB, rows));
    expect((await env.DB.prepare(`SELECT COUNT(*) AS n FROM companies`).first<{ n: number }>())!.n).toBe(1);
    expect((await env.DB.prepare(`SELECT COUNT(*) AS n FROM securities`).first<{ n: number }>())!.n).toBe(1);
  });

  it('round-trips periods and upserts without duplicates', async () => {
    const env = makeEnv();
    const { companyId } = await seedCompany(env);
    const r = normalizeCompanyFacts(buildSyntheticCompanyFacts());
    await savePeriods(env.DB, companyId, 'sec', r.periods, r.conceptsUsed); // second import
    const loaded = await loadPeriods(env.DB, companyId, 'sec');
    expect(loaded).toHaveLength(r.periods.length);
    const q = loaded.find((p) => p.periodEnd === '2023-12-31' && p.periodType === 'Q')!;
    expect(q.income.revenue).toBe(170e6);
    expect(q.derivedFields).toContain('income.revenue');
    expect(q.income.sharesDilutedWeighted).toBeNull(); // null survives the round trip
    const src = await env.DB.prepare(`SELECT source_concept FROM field_sources WHERE company_id = ?1 AND field = 'income.revenue'`).bind(companyId).first<{ source_concept: string }>();
    expect(src!.source_concept).toMatch(/^us-gaap:/);
  });
});

describe('D1 write budget', () => {
  const changes = (env: ReturnType<typeof makeEnv>) =>
    ((env.DB as unknown as { db: { prepare(s: string): { get(): { n: number } } } }).db.prepare('SELECT total_changes() AS n').get()).n;

  it('keeps only recent periods and skips unchanged rows on refresh', async () => {
    const env = makeEnv();
    const { companyId } = await seedCompany(env);
    const r = normalizeCompanyFacts(buildSyntheticCompanyFacts());
    const { results } = await env.DB.prepare(`SELECT period_type, COUNT(*) AS n FROM financial_periods WHERE company_id = ?1 GROUP BY period_type`).bind(companyId).all<{ period_type: string; n: number }>();
    for (const row of results) expect(row.n).toBeLessThanOrEqual(row.period_type === 'FY' ? KEEP_FY : KEEP_Q);
    expect(recentPeriods(r.periods).length).toBeLessThanOrEqual(KEEP_FY + KEEP_Q);

    await computeCompany(env, companyId);
    const before = changes(env);
    await savePeriods(env.DB, companyId, 'sec', r.periods, r.conceptsUsed);
    await computeCompany(env, companyId);
    // Nothing but bookkeeping (screener timestamp, autoincrement counters) is rewritten when nothing changed.
    expect(changes(env) - before).toBeLessThanOrEqual(10);
  });
});

describe('compute pipeline', () => {
  it('writes metrics, scores, signals and a screener row', async () => {
    const env = makeEnv();
    const { companyId } = await seedCompany(env);
    const res = await computeCompany(env, companyId);
    expect(res.signals).toBeGreaterThan(0);
    const row = await env.DB.prepare(`SELECT * FROM screener_rows WHERE company_id = ?1`).bind(companyId).first<Record<string, number | string | null>>();
    expect(row!.symbol).toBe('SYNT');
    expect(row!.market_cap).toBeCloseTo(20 * 110_500_000);
    expect(row!.revenue_growth_yoy).toBeCloseTo(745 / 536 - 1);
    expect(row!.ev_to_ebitda).toBeNull(); // unavailable stays NULL, never 0
    expect(row!.growth_score).not.toBeNull();
    const m = await env.DB.prepare(`SELECT reason FROM financial_metrics WHERE company_id = ?1 AND metric_key = 'evToEbitda'`).bind(companyId).first<{ reason: string }>();
    expect(m!.reason).toBeTruthy();
    // Re-running is idempotent for signals
    await computeCompany(env, companyId);
    const n = await env.DB.prepare(`SELECT COUNT(*) AS n FROM growth_signals WHERE company_id = ?1`).bind(companyId).first<{ n: number }>();
    expect(n!.n).toBe(res.signals);
  });
});

describe('screener SQL', () => {
  it('filters with bound parameters, NULLs never pass numeric filters', async () => {
    const env = makeEnv();
    const { companyId } = await seedCompany(env);
    await computeCompany(env, companyId);
    const run = async (filters: unknown[]) => {
      const q = buildScreenerSql(validateQuery({ filters }));
      return (await env.DB.prepare(q.sql).bind(...q.params).all()).results;
    };
    expect(await run([{ field: 'revenueGrowthYoY', op: 'gt', value: 0.2 }])).toHaveLength(1);
    expect(await run([{ field: 'revenueGrowthYoY', op: 'gt', value: 0.9 }])).toHaveLength(0);
    expect(await run([{ field: 'evToEbitda', op: 'lt', value: 1000 }])).toHaveLength(0); // NULL does not pass
    expect(await run([{ field: 'evToEbitda', op: 'isNull' }])).toHaveLength(1);
    expect(await run([{ field: 'sector', op: 'in', value: ['Technology'] }, { field: 'marketCap', op: 'between', value: 1e9, value2: 1e10 }])).toHaveLength(1);
  });

  it('search escapes LIKE wildcards', () => {
    const q = buildScreenerSql(validateQuery({ filters: [], search: '100%_x' }));
    expect(q.params.some((p) => String(p).includes('\\%'))).toBe(true);
  });

  it('CSV neutralises formula injection', () => {
    const csv = toCsv([{ symbol: 'X', name: '=HYPERLINK("evil")', marketCap: 1234.5, pe: null }], ['symbol', 'name', 'marketCap', 'pe']);
    expect(csv).toContain(`'=HYPERLINK`);
    // Polish spreadsheet conventions: semicolon, decimal comma, empty cell for missing
    expect(csv.split('\r\n')[0]).toBe('\ufeffTicker;Spółka;Kapitalizacja;C/Z');
    expect(csv.split('\r\n')[1]).toMatch(/;1234,5;$/);
  });
});

describe('auth', () => {
  it('signs and verifies sessions, rejects tampering and expiry', async () => {
    const tok = await createSession('s3cret');
    expect(await verifySession('s3cret', tok)).toBe('owner');
    expect(await verifySession('other', tok)).toBeNull();
    expect(await verifySession('s3cret', tok.replace(/.$/, 'x'))).toBeNull();
    expect(await verifySession('s3cret', tok, Date.now() + 1000 * 86400 * 30)).toBeNull();
    expect(timingSafeEqual('abc', 'abc')).toBe(true);
    expect(timingSafeEqual('abc', 'abd')).toBe(false);
  });

  it('protects API routes and allows health', async () => {
    const env = makeEnv();
    expect((await app.request('/api/health', {}, env)).status).toBe(200);
    expect((await app.request('/api/watchlists', {}, env)).status).toBe(401);
    const bad = await app.request('/api/auth/login', { method: 'POST', body: JSON.stringify({ password: 'nope' }), headers: { 'content-type': 'application/json' } }, env);
    expect(bad.status).toBe(401);
    const ok = await app.request('/api/auth/login', { method: 'POST', body: JSON.stringify({ password: 'correct horse' }), headers: { 'content-type': 'application/json' } }, env);
    expect(ok.status).toBe(200);
    const cookie = ok.headers.get('set-cookie')!.split(';')[0]!;
    const res = await app.request('/api/watchlists', { headers: { cookie } }, env);
    expect(res.status).toBe(200);
  });

  it('rejects cross-origin state changes', async () => {
    const env = makeEnv();
    const res = await app.request('http://app.test/api/auth/login', { method: 'POST', headers: { origin: 'https://evil.test', 'content-type': 'application/json' }, body: '{}' }, env);
    expect(res.status).toBe(403);
  });
});

describe('API flows', () => {
  async function authed(env: ReturnType<typeof makeEnv>) {
    const ok = await app.request('/api/auth/login', { method: 'POST', body: JSON.stringify({ password: 'correct horse' }), headers: { 'content-type': 'application/json' } }, env);
    const cookie = ok.headers.get('set-cookie')!.split(';')[0]!;
    return (path: string, init: RequestInit = {}) => app.request(path, { ...init, headers: { cookie, 'content-type': 'application/json', ...(init.headers ?? {}) } }, env);
  }

  it('points to GitHub Actions when fundamentals are imported there', async () => {
    const env = makeEnv({ FUNDAMENTALS_SOURCE: 'github' });
    await seedCompany(env);
    const call = await authed(env);
    const res = await call('/api/admin/import/fundamentals', { method: 'POST', body: JSON.stringify({ limit: 50 }) });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toContain('GitHub');
    expect(env.JOBS.sent).toHaveLength(0);
  });

  it('queues quotes for companies with fundamentals on demand', async () => {
    const env = makeEnv();
    const call = await authed(env);
    expect((await call('/api/admin/import/quotes', { method: 'POST' })).status).toBe(409); // no quote provider
    const withKey = Object.assign(env, { FINNHUB_API_KEY: 'k' });
    const call2 = await authed(withKey);
    expect((await call2('/api/admin/import/quotes', { method: 'POST' })).status).toBe(409); // no fundamentals yet
    await seedCompany(withKey);
    await withKey.DB.prepare(`UPDATE companies SET fundamentals_updated_at = datetime('now')`).run();
    const res = await call2('/api/admin/import/quotes', { method: 'POST', body: JSON.stringify({ limit: 10 }) });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { queued: number }).queued).toBe(1);
    const batch = withKey.JOBS.sent.find((m) => (m as { type: string }).type === 'quotes.batch') as { jobId?: number } | undefined;
    expect(batch?.jobId).toBeGreaterThan(0);
    const job = await withKey.DB.prepare(`SELECT kind, total, status FROM data_import_jobs WHERE id = ?1`).bind(batch!.jobId).first<{ kind: string; total: number; status: string }>();
    expect(job).toMatchObject({ kind: 'quotes', total: 1, status: 'queued' });
  });

  it('refuses a fundamentals import when no companies exist yet', async () => {
    const env = makeEnv();
    const call = await authed(env);
    const res = await call('/api/admin/import/fundamentals', { method: 'POST', body: JSON.stringify({ limit: 50 }) });
    expect(res.status).toBe(409);
    expect(env.JOBS.sent).toHaveLength(0);
  });

  it('stores a screening verdict and returns it with the company', async () => {
    const env = makeEnv();
    const { companyId } = await seedCompany(env);
    await computeCompany(env, companyId);
    const row = await env.DB.prepare(`SELECT verdict, reasons_json FROM company_verdicts WHERE company_id = ?1`).bind(companyId).first<{ verdict: string | null; reasons_json: string }>();
    expect(row).not.toBeNull();
    const parsed = JSON.parse(row!.reasons_json) as { reasons: string[]; notes: string[] };
    expect(parsed.reasons.length + parsed.notes.length).toBeGreaterThan(0);
    const call = await authed(env);
    const res = await call(`/api/companies/${companyId}`);
    const body = (await res.json()) as { verdict: { code: string | null; reasons: string[]; notes: string[] } | null };
    expect(body.verdict).not.toBeNull();
    expect(body.verdict!.code).toBe(row!.verdict);
  });

  it('screener endpoint, saved screens, watchlists and alerts', async () => {
    const env = makeEnv();
    const { companyId } = await seedCompany(env);
    await computeCompany(env, companyId);
    const call = await authed(env);

    const scr = await call('/api/screener', { method: 'POST', body: JSON.stringify({ filters: [{ field: 'grossMargin', op: 'gt', value: 0.4 }] }) });
    const body = (await scr.json()) as { total: number; rows: Array<{ symbol: string }> };
    expect(body.total).toBe(1);
    expect(body.rows[0]!.symbol).toBe('SYNT');

    expect((await call('/api/screener', { method: 'POST', body: JSON.stringify({ filters: [{ field: 'x; drop', op: 'gt', value: 1 }] }) })).status).toBe(400);

    expect((await call('/api/screens', { method: 'POST', body: JSON.stringify({ name: 'Growers', query: { filters: [{ field: 'revenueGrowthYoY', op: 'gt', value: 0.2 }] } }) })).status).toBe(200);
    const screens = (await (await call('/api/screens')).json()) as { screens: unknown[] };
    expect(screens.screens).toHaveLength(1);

    const wl = (await (await call('/api/watchlists', { method: 'POST', body: JSON.stringify({ name: 'Core' }) })).json()) as { id: number };
    expect((await call(`/api/watchlists/${wl.id}/items/${companyId}`, { method: 'PUT', body: JSON.stringify({ notes: 'fixture' }) })).status).toBe(200);
    const lists = (await (await call('/api/watchlists')).json()) as { watchlists: Array<{ items: Array<{ symbol: string; added_price: number }> }> };
    expect(lists.watchlists[0]!.items[0]!.symbol).toBe('SYNT');
    expect(lists.watchlists[0]!.items[0]!.added_price).toBe(20);

    const al = await call('/api/alerts', { method: 'POST', body: JSON.stringify({ watchlistId: wl.id, ruleType: 'metric_threshold', params: { metric: 'revenueGrowthYoY', op: 'gt', value: 0.25 } }) });
    expect(al.status).toBe(200);
    expect(await evaluateAlerts(env)).toBe(1);
    expect(await evaluateAlerts(env)).toBe(0); // deduplicated
    const ev = (await (await call('/api/alerts')).json()) as { events: Array<{ message: string }> };
    expect(ev.events[0]!.message).toMatch(/Wzrost przychodów r\/r: 39,0%/);

    expect((await call('/api/alerts', { method: 'POST', body: JSON.stringify({ companyId, ruleType: 'metric_threshold', params: { metric: 'notAMetric', op: 'gt', value: 1 } }) })).status).toBe(400);
  });

  it('company detail and valuation endpoints', async () => {
    const env = makeEnv();
    const { companyId } = await seedCompany(env);
    await computeCompany(env, companyId);
    const call = await authed(env);
    const detail = (await (await call('/api/companies/SYNT')).json()) as { company: { id: number }; scores: Array<{ score_type: string }>; signals: unknown[] };
    expect(detail.company.id).toBe(companyId);
    expect(detail.scores.map((s) => s.score_type).sort()).toEqual(['composite', 'growth', 'quality', 'risk', 'valuation']);
    const val = (await (await call(`/api/companies/${companyId}/valuation`)).json()) as { scenarios: { available: boolean }; results: { base: { valuePerShare: number } } };
    expect(val.scenarios.available).toBe(true);
    expect(val.results.base.valuePerShare).toBeGreaterThan(0);
    expect((await call('/api/companies/NOPE')).status).toBe(404);
  });

  it('refuses AI research without a server-side key', async () => {
    const env = makeEnv();
    const { companyId } = await seedCompany(env);
    const call = await authed(env);
    const r = await call('/api/research', { method: 'POST', body: JSON.stringify({ companyId }) });
    expect(r.status).toBe(503);
  });
});

describe('AI research', () => {
  it('context carries source ids and lists what was NOT provided', async () => {
    const env = makeEnv();
    const { companyId } = await seedCompany(env);
    await computeCompany(env, companyId);
    const ctx = await buildContext(env, companyId);
    expect(ctx.sources.length).toBeGreaterThan(5);
    expect(ctx.sources.every((s, i) => s.id === `S${i + 1}`)).toBe(true);
    expect(ctx.notProvided.join(' ')).toMatch(/Pełna treść raportów/);
    expect(SYSTEM_PROMPT).toMatch(/untrusted_news/);
  });

  it('reuses an identical report instead of calling Claude again, and enforces budget', async () => {
    const env = makeEnv({ ANTHROPIC_API_KEY: 'test-key' });
    const { companyId } = await seedCompany(env);
    const first = await requestReport(env, companyId);
    expect(first.reused).toBe(false);
    const second = await requestReport(env, companyId);
    expect(second.reused).toBe(true);
    expect(second.reportId).toBe(first.reportId);
    await env.DB.prepare(`UPDATE settings SET value = '0' WHERE key = 'ai.monthly_budget_usd'`).run();
    await expect(requestReport(env, companyId, true)).rejects.toThrow(/budżet/);
  });

  it('writes reports in Polish by default and lets the language be changed', async () => {
    const { buildSystemPrompt } = await import('../src/ai/research');
    expect(buildSystemPrompt('pl')).toMatch(/in Polish/);
    expect(buildSystemPrompt('pl')).toMatch(/Przegląd spółki/);
    expect(buildSystemPrompt('en')).toMatch(/in English/);
    const env = makeEnv({ ANTHROPIC_API_KEY: 'test-key' });
    const { companyId } = await seedCompany(env);
    const pl = await requestReport(env, companyId);
    await env.DB.prepare(`UPDATE settings SET value = 'en' WHERE key = 'ai.report_language'`).run();
    const en = await requestReport(env, companyId);
    expect(en.reused).toBe(false); // different language → different input hash
    const row = await env.DB.prepare(`SELECT language FROM ai_research_reports WHERE id = ?1`).bind(pl.reportId).first<{ language: string }>();
    expect(row!.language).toBe('pl');
  });

  it('flags citations that do not exist in the source list', () => {
    const out = parseReport(
      JSON.stringify({ sections: [{ id: 'overview', title: 'Overview', markdown: 'Revenue grew [S1]. Something [S99].' }, { id: 'risks', title: 'Risks', markdown: 'Unsupported claim.' }], summary: 's', competitive_position_score: { value: 150, rationale: 'x' } }),
      [{ id: 'S1', kind: 'financials', label: 'x' }],
    );
    expect(out.validation.unknownCitations).toEqual(['S99']);
    expect(out.validation.uncitedSections).toEqual(['risks']);
    expect(out.competitive_position_score!.value).toBeNull(); // out of range is rejected
  });
});

describe('provider adapters (mocked HTTP)', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('Finnhub treats a zero quote as unavailable, never as price 0', async () => {
    const env = makeEnv({ FINNHUB_API_KEY: 'k' });
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ c: 0, d: null, dp: null, t: 0 }), { status: 200 })) as typeof fetch;
    await expect(new FinnhubProvider(env).getQuote('ZZZZ')).rejects.toThrow(/brak notowania/);
  });

  it('Finnhub sends the key as a header, not in the URL', async () => {
    const env = makeEnv({ FINNHUB_API_KEY: 'SECRETKEY' });
    const spy = vi.fn(async (_u: string, _i?: RequestInit) => new Response(JSON.stringify({ c: 10, dp: 1.5, t: 1732900000 }), { status: 200 }));
    globalThis.fetch = spy as unknown as typeof fetch;
    const q = await new FinnhubProvider(env).getQuote('ABC');
    expect(q.price).toBe(10);
    expect(q.changePct).toBeCloseTo(0.015);
    expect(String(spy.mock.calls[0]![0])).not.toContain('SECRETKEY');
    expect((spy.mock.calls[0]![1]!.headers as Record<string, string>)['X-Finnhub-Token']).toBe('SECRETKEY');
  });

  it('declares unavailable capabilities and throws instead of inventing data', async () => {
    const env = makeEnv({ FINNHUB_API_KEY: 'k' });
    const p = new FinnhubProvider(env);
    expect(p.capabilities().historicalPrices.status).toBe('unavailable');
    await expect(p.getHistoricalPrices('ABC', '1y')).rejects.toBeInstanceOf(CapabilityUnavailableError);
    expect(new FmpProvider(makeEnv()).capabilities().profile.status).toBe('not_configured');
  });

  it('retries 429 with backoff and records usage, then enforces daily quota', async () => {
    const env = makeEnv({ FMP_API_KEY: 'k' });
    let n = 0;
    globalThis.fetch = vi.fn(async () => (++n === 1 ? new Response('slow down', { status: 429, headers: { 'retry-after': '0' } }) : new Response(JSON.stringify([{ symbol: 'ABC', price: 12.5, timestamp: 1732900000 }]), { status: 200 }))) as typeof fetch;
    const q = await new FmpProvider(env).getQuote('ABC');
    expect(q.price).toBe(12.5);
    const u = await env.DB.prepare(`SELECT requests, throttled FROM provider_usage WHERE provider_id = 'fmp'`).first<{ requests: number; throttled: number }>();
    expect(u).toEqual({ requests: 2, throttled: 1 });
    await env.DB.prepare(`UPDATE provider_usage SET requests = 250 WHERE provider_id = 'fmp'`).run();
    await expect(new FmpProvider(env).getQuote('ABC')).rejects.toThrow(/limit/);
  });

  it('universe import fans out into chunk messages and tracks the job', async () => {
    const env = makeEnv();
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ fields: ['cik', 'name', 'ticker', 'exchange'], data: Array.from({ length: 60 }, (_, i) => [1000 + i, `Co ${i}`, `T${i}`, 'Nasdaq']) }), { status: 200 }),
    ) as typeof fetch;
    const job = await env.DB.prepare(`INSERT INTO data_import_jobs (kind) VALUES ('universe') RETURNING id`).first<{ id: number }>();
    await handleMessage(env, { type: 'universe.import', jobId: job!.id });
    const chunks = env.JOBS.sent as Array<{ type: string; rows: unknown[] }>;
    expect(chunks).toHaveLength(3);
    for (const ch of chunks) await handleMessage(env, ch as never);
    expect((await env.DB.prepare(`SELECT COUNT(*) AS n FROM companies`).first<{ n: number }>())!.n).toBe(60);
    const j = await env.DB.prepare(`SELECT status, processed FROM data_import_jobs WHERE id = ?1`).bind(job!.id).first();
    expect(j).toEqual({ status: 'done', processed: 3 });
  });
});

beforeEach(() => {
  vi.useRealTimers();
});

describe('cron configuration', () => {
  it('handles every cron in wrangler.toml and uses no numeric weekdays', async () => {
    const { readFileSync } = await import('node:fs');
    const { join, dirname } = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const root = join(dirname(fileURLToPath(import.meta.url)), '..');
    const toml = readFileSync(join(root, 'wrangler.toml'), 'utf8');
    const block = toml.slice(toml.indexOf('crons = ['), toml.indexOf(']', toml.indexOf('crons = [')));
    const crons = [...block.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
    const scheduler = readFileSync(join(root, 'src/jobs/scheduler.ts'), 'utf8');
    expect(crons.length).toBeGreaterThan(0);
    for (const c of crons) {
      expect(scheduler).toContain(`'${c}'`);
      // Cloudflare numbers weekdays 1–7 from Sunday, unlike standard cron; use names.
      expect(c.split(' ')[4]).toMatch(/^(\*|[A-Z,-]+)$/);
    }
  });
});
