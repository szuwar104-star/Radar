import { Hono } from 'hono';
import { buildScenarios, DcfInputError, METRIC_KEYS, runDcf, SCREENER_FIELDS, ScreenerValidationError, validateQuery, type DcfAssumptions } from '@equity-radar/core';
import type { AppVariables, Env } from '../env';
import { loadPeriods } from '../db/repo';
import { buildScreenerSql, toCsv } from '../db/screener-sql';
import { BudgetExceededError, monthSpend, requestReport, aiModel } from '../ai/research';
import { getProviders, providersFor } from '../providers/registry';
import { createJob, enqueueQuotes, sendAll, startUniverseImport } from '../jobs/scheduler';
import { computeCompany } from '../jobs/compute';

type App = { Bindings: Env; Variables: AppVariables };
export const api = new Hono<App>();

const intParam = (v: string | undefined): number | null => {
  if (!v || !/^\d{1,12}$/.test(v)) return null;
  return Number(v);
};

class HttpError extends Error {
  constructor(public status: 400 | 404 | 409 | 402 | 503, message: string) {
    super(message);
  }
}

api.onError((err, c) => {
  if (err instanceof HttpError) return c.json({ error: err.message }, err.status);
  if (err instanceof ScreenerValidationError || err instanceof DcfInputError) return c.json({ error: err.message }, 400);
  if (err instanceof BudgetExceededError) return c.json({ error: err.message }, 402);
  console.error(err);
  return c.json({ error: 'Błąd wewnętrzny serwera' }, 500);
});

async function resolveCompany(db: D1Database, idOrSymbol: string): Promise<{ id: number; cik: string | null; symbol: string | null; security_id: number | null }> {
  const id = intParam(idOrSymbol);
  const row = id
    ? await db.prepare(`SELECT c.id, c.cik, s.symbol, s.id AS security_id FROM companies c LEFT JOIN securities s ON s.company_id = c.id AND s.is_primary = 1 WHERE c.id = ?1`).bind(id).first()
    : await db.prepare(`SELECT c.id, c.cik, s.symbol, s.id AS security_id FROM securities s JOIN companies c ON c.id = s.company_id WHERE s.symbol = ?1 ORDER BY s.is_primary DESC LIMIT 1`).bind(idOrSymbol.toUpperCase().slice(0, 16)).first();
  if (!row) throw new HttpError(404, 'Nie znaleziono spółki');
  return row as { id: number; cik: string | null; symbol: string | null; security_id: number | null };
}

// ------------------------------------------------------------------ overview

api.get('/overview', async (c) => {
  const db = c.env.DB;
  const [counts, sectors, signals, filings, freshness] = await Promise.all([
    db.prepare(`SELECT (SELECT COUNT(*) FROM companies) AS companies, (SELECT COUNT(*) FROM companies WHERE fundamentals_updated_at IS NOT NULL) AS with_fundamentals,
                       (SELECT COUNT(*) FROM quotes) AS with_quotes, (SELECT COUNT(*) FROM screener_rows) AS screenable`).first(),
    db.prepare(`SELECT sector, COUNT(*) AS n, SUM(market_cap) AS market_cap, AVG(perf1m) AS perf1m, AVG(perf3m) AS perf3m, COUNT(perf1m) AS n_perf
                  FROM screener_rows WHERE sector IS NOT NULL GROUP BY sector ORDER BY market_cap DESC LIMIT 20`).all(),
    db.prepare(`SELECT g.*, s.symbol, c.name FROM growth_signals g JOIN companies c ON c.id = g.company_id
                  LEFT JOIN securities s ON s.company_id = c.id AND s.is_primary = 1 ORDER BY g.detected_at DESC LIMIT 25`).all(),
    db.prepare(`SELECT f.form, f.filed_at, f.url, s.symbol, c.name FROM company_filings f JOIN companies c ON c.id = f.company_id
                  LEFT JOIN securities s ON s.company_id = c.id AND s.is_primary = 1 WHERE f.form IN ('10-K','10-Q','8-K') ORDER BY f.filed_at DESC LIMIT 15`).all(),
    db.prepare(`SELECT MAX(fundamentals_updated_at) AS fundamentals, (SELECT MAX(retrieved_at) FROM quotes) AS quotes FROM companies`).first(),
  ]);
  return c.json({
    counts,
    sectors: sectors.results,
    signals: signals.results,
    recentFilings: filings.results,
    freshness,
    unavailable: {
      indices: 'Notowania indeksów wymagają dostawcy z danymi indeksowymi; nie są dostępne w skonfigurowanych darmowych planach.',
      earningsCalendar: 'Kalendarz wyników nie jest jeszcze podłączony (Finnhub /calendar/earnings wymaga sprawdzenia w darmowym planie).',
      marketNews: 'Ogólne wiadomości rynkowe nie są jeszcze podłączone; wiadomości o spółkach są na stronach spółek.',
    },
  });
});

// ------------------------------------------------------------------ screener

api.get('/screener/fields', (c) => c.json({ fields: SCREENER_FIELDS }));

api.post('/screener', async (c) => {
  const q = validateQuery(await c.req.json().catch(() => null));
  const { sql, countSql, params, columns } = buildScreenerSql(q);
  const [rows, count] = await Promise.all([c.env.DB.prepare(sql).bind(...params).all(), c.env.DB.prepare(countSql).bind(...params).first<{ n: number }>()]);
  return c.json({ rows: rows.results, total: count?.n ?? 0, page: q.page, pageSize: q.pageSize, columns });
});

api.post('/screener/export', async (c) => {
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  const q = validateQuery({ ...(body ?? {}), page: 1, pageSize: 200 });
  const all: Array<Record<string, unknown>> = [];
  let columns: string[] = [];
  for (let page = 1; page <= 25; page++) {
    const built = buildScreenerSql({ ...q, page });
    columns = built.columns;
    const { results } = await c.env.DB.prepare(built.sql).bind(...built.params).all<Record<string, unknown>>();
    all.push(...results);
    if (results.length < q.pageSize) break;
  }
  return new Response(toCsv(all, columns), {
    headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="equity-radar-skan-${new Date().toISOString().slice(0, 10)}.csv"` },
  });
});

api.get('/screens', async (c) => {
  const { results } = await c.env.DB.prepare(`SELECT id, name, query_json, updated_at FROM saved_screens WHERE owner = ?1 ORDER BY name`).bind(c.get('owner')).all();
  return c.json({ screens: results.map((r) => ({ ...r, query: JSON.parse(r.query_json as string) })) });
});

api.post('/screens', async (c) => {
  const body = (await c.req.json()) as { name?: string; query?: unknown };
  const name = String(body.name ?? '').trim().slice(0, 80);
  if (!name) throw new HttpError(400, 'Podaj nazwę');
  const q = validateQuery(body.query);
  const r = await c.env.DB.prepare(
    `INSERT INTO saved_screens (owner, name, query_json) VALUES (?1, ?2, ?3) ON CONFLICT(owner, name) DO UPDATE SET query_json = excluded.query_json, updated_at = datetime('now') RETURNING id`,
  ).bind(c.get('owner'), name, JSON.stringify(q)).first();
  return c.json(r);
});

api.delete('/screens/:id', async (c) => {
  await c.env.DB.prepare(`DELETE FROM saved_screens WHERE id = ?1 AND owner = ?2`).bind(intParam(c.req.param('id')), c.get('owner')).run();
  return c.json({ ok: true });
});

// ------------------------------------------------------------------ companies

api.get('/companies/search', async (c) => {
  const q = (c.req.query('q') ?? '').trim().slice(0, 64);
  if (q.length < 1) return c.json({ results: [] });
  const esc = q.replace(/[%_\\]/g, (m) => `\\${m}`);
  const { results } = await c.env.DB.prepare(
    `SELECT c.id, c.name, s.symbol, s.exchange_code AS exchange, c.fundamentals_updated_at IS NOT NULL AS has_fundamentals
       FROM securities s JOIN companies c ON c.id = s.company_id
      WHERE s.symbol LIKE ?1 ESCAPE '\\' OR c.name LIKE ?2 ESCAPE '\\'
      ORDER BY (s.symbol = ?3) DESC, s.is_primary DESC, length(s.symbol) LIMIT 20`,
  ).bind(`${esc.toUpperCase()}%`, `%${esc}%`, q.toUpperCase()).all();
  return c.json({ results });
});

api.get('/companies/:id', async (c) => {
  const co = await resolveCompany(c.env.DB, c.req.param('id'));
  const db = c.env.DB;
  const [company, securities, quote, metrics, scores, signals, filings, news, insider, quality, sources, stats, verdict] = await Promise.all([
    db.prepare(`SELECT * FROM companies WHERE id = ?1`).bind(co.id).first(),
    db.prepare(`SELECT id, symbol, exchange_code, currency, is_primary FROM securities WHERE company_id = ?1`).bind(co.id).all(),
    co.security_id ? db.prepare(`SELECT * FROM quotes WHERE security_id = ?1`).bind(co.security_id).first() : null,
    db.prepare(`SELECT * FROM financial_metrics WHERE company_id = ?1`).bind(co.id).all(),
    db.prepare(`SELECT score_type, value, coverage, confidence, model_id, model_version, breakdown_json, computed_at FROM company_scores WHERE company_id = ?1`).bind(co.id).all(),
    db.prepare(`SELECT * FROM growth_signals WHERE company_id = ?1 ORDER BY period_end DESC LIMIT 30`).bind(co.id).all(),
    db.prepare(`SELECT form, filed_at, report_date, url, description FROM company_filings WHERE company_id = ?1 ORDER BY filed_at DESC LIMIT 40`).bind(co.id).all(),
    db.prepare(`SELECT headline, summary, url, source, published_at, provider_id FROM news_articles WHERE company_id = ?1 ORDER BY published_at DESC LIMIT 20`).bind(co.id).all(),
    db.prepare(`SELECT * FROM insider_transactions WHERE company_id = ?1 ORDER BY transaction_date DESC LIMIT 50`).bind(co.id).all(),
    db.prepare(`SELECT check_type, severity, field, message, details_json, detected_at FROM data_quality_checks WHERE company_id = ?1 AND resolved_at IS NULL ORDER BY severity DESC LIMIT 50`).bind(co.id).all(),
    db.prepare(`SELECT provider_id, field, source_concept FROM field_sources WHERE company_id = ?1`).bind(co.id).all(),
    co.security_id ? db.prepare(`SELECT * FROM price_stats WHERE security_id = ?1`).bind(co.security_id).first() : null,
    db.prepare(`SELECT verdict, reasons_json, computed_at FROM company_verdicts WHERE company_id = ?1`).bind(co.id).first<{ verdict: string | null; reasons_json: string; computed_at: string }>(),
  ]);
  return c.json({
    company,
    securities: securities.results,
    quote,
    priceStats: stats,
    metrics: metrics.results,
    scores: scores.results.map((s) => ({ ...s, breakdown: JSON.parse(s.breakdown_json as string), breakdown_json: undefined })),
    signals: signals.results,
    filings: filings.results,
    news: news.results,
    insider: insider.results,
    dataQuality: quality.results,
    fieldSources: sources.results,
    verdict: verdict ? { code: verdict.verdict, ...(JSON.parse(verdict.reasons_json) as { reasons: string[]; notes: string[] }), computedAt: verdict.computed_at } : null,
  });
});

api.get('/companies/:id/financials', async (c) => {
  const co = await resolveCompany(c.env.DB, c.req.param('id'));
  const provider = c.req.query('provider') === 'fmp' ? 'fmp' : 'sec';
  return c.json({ provider, periods: await loadPeriods(c.env.DB, co.id, provider) });
});

api.get('/companies/:id/prices', async (c) => {
  const co = await resolveCompany(c.env.DB, c.req.param('id'));
  if (!co.security_id) return c.json({ bars: [] });
  const range = c.req.query('range') === '1y' ? '-365 days' : c.req.query('range') === 'max' ? '-40 years' : '-1825 days';
  const { results } = await c.env.DB.prepare(`SELECT date, open, high, low, close, volume, provider_id FROM historical_prices WHERE security_id = ?1 AND date >= date('now', ?2) ORDER BY date`).bind(co.security_id, range).all();
  return c.json({ bars: results });
});

api.get('/companies/:id/valuation', async (c) => {
  const co = await resolveCompany(c.env.DB, c.req.param('id'));
  const periods = await loadPeriods(c.env.DB, co.id, 'sec');
  const comp = await c.env.DB.prepare(`SELECT shares_outstanding FROM companies WHERE id = ?1`).bind(co.id).first<{ shares_outstanding: number | null }>();
  const scenarios = buildScenarios(periods, comp?.shares_outstanding ?? null);
  const run = (a?: DcfAssumptions) => {
    if (!a) return null;
    try {
      return runDcf(a);
    } catch (e) {
      return { error: String((e as Error).message) };
    }
  };
  const peers = await c.env.DB.prepare(
    `SELECT r.company_id, r.symbol, r.name, r.market_cap, r.ev_to_sales, r.ev_to_ebitda, r.pe, r.price_to_fcf, r.fcf_yield, r.revenue_growth_yoy, r.gross_margin
       FROM screener_rows r WHERE r.industry = (SELECT industry FROM companies WHERE id = ?1) AND r.company_id != ?1 AND r.market_cap IS NOT NULL
       ORDER BY ABS(r.market_cap - COALESCE((SELECT market_cap FROM screener_rows WHERE company_id = ?1), r.market_cap)) LIMIT 12`,
  ).bind(co.id).all();
  return c.json({ scenarios, results: { bear: run(scenarios.bear), base: run(scenarios.base), bull: run(scenarios.bull) }, peers: peers.results, disclaimer: 'Wyniki modelu zależą wyłącznie od pokazanych założeń. Nie są cenami docelowymi ani rekomendacjami.' });
});

api.post('/dcf', async (c) => {
  const a = (await c.req.json()) as DcfAssumptions;
  for (const k of ['baseRevenue', 'growthStart', 'growthEnd', 'fcfMarginStart', 'fcfMarginEnd', 'discountRate', 'terminalGrowth', 'horizonYears', 'netDebt', 'sharesOutstanding'] as const) {
    if (typeof a[k] !== 'number' || !Number.isFinite(a[k])) throw new HttpError(400, `${k} musi być liczbą`);
  }
  return c.json(runDcf(a));
});

/** Manual refresh for one company (fundamentals + quote + prices + news + insider). */
api.post('/companies/:id/refresh', async (c) => {
  const co = await resolveCompany(c.env.DB, c.req.param('id'));
  const msgs: Parameters<typeof sendAll>[1] = [];
  if (co.cik && c.env.FUNDAMENTALS_SOURCE !== 'github') msgs.push({ type: 'company.fundamentals', companyId: co.id, cik: co.cik });
  if (co.symbol && co.security_id) {
    msgs.push({ type: 'quotes.batch', items: [{ companyId: co.id, securityId: co.security_id, symbol: co.symbol }] });
    msgs.push({ type: 'company.prices', companyId: co.id, securityId: co.security_id, symbol: co.symbol });
    msgs.push({ type: 'company.news', companyId: co.id, symbol: co.symbol });
    msgs.push({ type: 'company.insider', companyId: co.id, symbol: co.symbol });
  }
  await sendAll(c.env, msgs);
  await c.env.DB.prepare(`UPDATE companies SET priority = MAX(priority, 1) WHERE id = ?1`).bind(co.id).run();
  return c.json({ queued: msgs.map((m) => m.type) });
});

api.post('/companies/:id/recompute', async (c) => {
  const co = await resolveCompany(c.env.DB, c.req.param('id'));
  return c.json(await computeCompany(c.env, co.id));
});

// ------------------------------------------------------------------ signals & themes

api.get('/signals', async (c) => {
  const type = c.req.query('type');
  const { results } = await c.env.DB.prepare(
    `SELECT g.*, s.symbol, c.name, c.sector, r.market_cap FROM growth_signals g JOIN companies c ON c.id = g.company_id
       LEFT JOIN securities s ON s.company_id = c.id AND s.is_primary = 1 LEFT JOIN screener_rows r ON r.company_id = c.id
      WHERE (?1 IS NULL OR g.signal_type = ?1) ORDER BY g.period_end DESC, g.confidence DESC LIMIT 200`,
  ).bind(type ?? null).all();
  return c.json({ signals: results });
});

api.get('/themes', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT t.*, (SELECT COUNT(*) FROM company_theme_exposures e WHERE e.theme_id = t.id AND e.status = 'verified') AS verified,
            (SELECT COUNT(*) FROM company_theme_exposures e WHERE e.theme_id = t.id AND e.status = 'candidate') AS candidates
       FROM thematic_categories t ORDER BY t.name`,
  ).all();
  return c.json({ themes: results });
});

api.get('/themes/:slug', async (c) => {
  const t = await c.env.DB.prepare(`SELECT * FROM thematic_categories WHERE slug = ?1`).bind(c.req.param('slug')).first<{ id: number }>();
  if (!t) throw new HttpError(404, 'Nie znaleziono tematu');
  const { results } = await c.env.DB.prepare(
    `SELECT e.*, r.symbol, r.name, r.market_cap, r.revenue_growth_yoy, r.gross_margin, r.ev_to_sales, r.growth_score, r.quality_score
       FROM company_theme_exposures e JOIN screener_rows r ON r.company_id = e.company_id WHERE e.theme_id = ?1 ORDER BY e.status = 'verified' DESC, r.market_cap`,
  ).bind(t.id).all();
  return c.json({ theme: t, companies: results });
});

api.post('/themes/:slug/exposures', async (c) => {
  const t = await c.env.DB.prepare(`SELECT id FROM thematic_categories WHERE slug = ?1`).bind(c.req.param('slug')).first<{ id: number }>();
  if (!t) throw new HttpError(404, 'Nie znaleziono tematu');
  const b = (await c.req.json()) as { companyId?: number; segment?: string; exposure?: string; evidence?: string; evidenceSource?: string; status?: string };
  if (!b.companyId || !b.evidence?.trim() || !b.evidenceSource?.trim()) throw new HttpError(400, 'Wymagane są companyId, evidence i evidenceSource — powiązanie z tematem musi mieć udokumentowane dowody');
  const exposure = ['candidate', 'low', 'medium', 'high'].includes(b.exposure ?? '') ? b.exposure : 'candidate';
  const status = ['candidate', 'verified', 'rejected'].includes(b.status ?? '') ? b.status : 'candidate';
  await c.env.DB.prepare(
    `INSERT INTO company_theme_exposures (company_id, theme_id, segment, exposure, evidence, evidence_source, status) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
     ON CONFLICT(company_id, theme_id) DO UPDATE SET segment = excluded.segment, exposure = excluded.exposure, evidence = excluded.evidence,
       evidence_source = excluded.evidence_source, status = excluded.status, updated_at = datetime('now')`,
  ).bind(b.companyId, t.id, b.segment?.slice(0, 120) ?? null, exposure, b.evidence.slice(0, 4000), b.evidenceSource.slice(0, 500), status).run();
  return c.json({ ok: true });
});

// ------------------------------------------------------------------ watchlists

api.get('/watchlists', async (c) => {
  const owner = c.get('owner');
  const { results: lists } = await c.env.DB.prepare(`SELECT id, name, created_at FROM watchlists WHERE owner = ?1 ORDER BY name`).bind(owner).all<{ id: number }>();
  const { results: items } = await c.env.DB.prepare(
    `SELECT i.watchlist_id, i.company_id, i.notes, i.added_at, i.added_price, r.symbol, r.name, r.price, r.price_as_of, r.market_cap, r.revenue_growth_yoy,
            r.gross_margin, r.fcf_margin, r.ev_to_sales, r.growth_score, r.quality_score, r.valuation_score, r.risk_score,
            (SELECT COUNT(*) FROM growth_signals g WHERE g.company_id = i.company_id AND g.detected_at > i.added_at) AS new_signals
       FROM watchlist_items i JOIN watchlists w ON w.id = i.watchlist_id LEFT JOIN screener_rows r ON r.company_id = i.company_id
      WHERE w.owner = ?1`,
  ).bind(owner).all<{ watchlist_id: number }>();
  return c.json({ watchlists: lists.map((l) => ({ ...l, items: items.filter((i) => i.watchlist_id === l.id) })) });
});

api.post('/watchlists', async (c) => {
  const { name } = (await c.req.json()) as { name?: string };
  const n = String(name ?? '').trim().slice(0, 80);
  if (!n) throw new HttpError(400, 'Podaj nazwę');
  const r = await c.env.DB.prepare(`INSERT INTO watchlists (owner, name) VALUES (?1, ?2) RETURNING id`).bind(c.get('owner'), n).first().catch(() => {
    throw new HttpError(409, 'Lista obserwowanych o tej nazwie już istnieje');
  });
  return c.json(r);
});

api.delete('/watchlists/:id', async (c) => {
  await c.env.DB.prepare(`DELETE FROM watchlists WHERE id = ?1 AND owner = ?2`).bind(intParam(c.req.param('id')), c.get('owner')).run();
  return c.json({ ok: true });
});

async function ownWatchlist(c: { env: Env; get: (k: 'owner') => string }, id: number | null) {
  const w = id ? await c.env.DB.prepare(`SELECT id FROM watchlists WHERE id = ?1 AND owner = ?2`).bind(id, c.get('owner')).first() : null;
  if (!w) throw new HttpError(404, 'Nie znaleziono listy obserwowanych');
}

api.put('/watchlists/:id/items/:companyId', async (c) => {
  const wid = intParam(c.req.param('id'));
  const cid = intParam(c.req.param('companyId'));
  await ownWatchlist(c, wid);
  const { notes } = (await c.req.json().catch(() => ({}))) as { notes?: string };
  const price = await c.env.DB.prepare(`SELECT price, currency FROM screener_rows WHERE company_id = ?1`).bind(cid).first<{ price: number | null; currency: string | null }>();
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO watchlist_items (watchlist_id, company_id, notes, added_price, added_price_currency) VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT(watchlist_id, company_id) DO UPDATE SET notes = COALESCE(excluded.notes, notes)`,
    ).bind(wid, cid, notes?.slice(0, 4000) ?? null, price?.price ?? null, price?.currency ?? null),
    c.env.DB.prepare(`UPDATE companies SET priority = MAX(priority, 2) WHERE id = ?1`).bind(cid),
  ]);
  return c.json({ ok: true });
});

api.delete('/watchlists/:id/items/:companyId', async (c) => {
  const wid = intParam(c.req.param('id'));
  await ownWatchlist(c, wid);
  await c.env.DB.prepare(`DELETE FROM watchlist_items WHERE watchlist_id = ?1 AND company_id = ?2`).bind(wid, intParam(c.req.param('companyId'))).run();
  return c.json({ ok: true });
});

// ------------------------------------------------------------------ portfolio (manual tracking, no brokerage integration)

api.get('/portfolio', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT p.*, r.symbol, r.name, r.sector, r.price, r.currency AS price_currency, r.price_as_of
       FROM portfolio_positions p LEFT JOIN screener_rows r ON r.company_id = p.company_id WHERE p.owner = ?1 ORDER BY r.symbol`,
  ).bind(c.get('owner')).all();
  return c.json({ positions: results });
});

api.post('/portfolio', async (c) => {
  const b = (await c.req.json()) as { companyId?: number; shares?: number; costBasis?: number | null; currency?: string; openedAt?: string; notes?: string };
  if (!b.companyId || typeof b.shares !== 'number' || !Number.isFinite(b.shares) || b.shares <= 0) throw new HttpError(400, 'Wymagane są companyId i dodatnia liczba akcji');
  if (b.costBasis !== undefined && b.costBasis !== null && (!Number.isFinite(b.costBasis) || b.costBasis < 0)) throw new HttpError(400, 'Cena zakupu musi być liczbą nieujemną');
  const r = await c.env.DB.prepare(`INSERT INTO portfolio_positions (owner, company_id, shares, cost_basis, currency, opened_at, notes) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) RETURNING id`)
    .bind(c.get('owner'), b.companyId, b.shares, b.costBasis ?? null, (b.currency ?? 'USD').slice(0, 3).toUpperCase(), b.openedAt?.slice(0, 10) ?? null, b.notes?.slice(0, 2000) ?? null)
    .first();
  return c.json(r);
});

api.delete('/portfolio/:id', async (c) => {
  await c.env.DB.prepare(`DELETE FROM portfolio_positions WHERE id = ?1 AND owner = ?2`).bind(intParam(c.req.param('id')), c.get('owner')).run();
  return c.json({ ok: true });
});

// ------------------------------------------------------------------ alerts

const RULE_TYPES = ['metric_threshold', 'metric_change', 'signal', 'new_filing', 'score_change'];

api.get('/alerts', async (c) => {
  const owner = c.get('owner');
  const [alerts, events] = await Promise.all([
    c.env.DB.prepare(`SELECT a.*, s.symbol, w.name AS watchlist_name FROM alerts a LEFT JOIN securities s ON s.company_id = a.company_id AND s.is_primary = 1 LEFT JOIN watchlists w ON w.id = a.watchlist_id WHERE a.owner = ?1 ORDER BY a.created_at DESC`).bind(owner).all(),
    c.env.DB.prepare(`SELECT e.*, s.symbol FROM alert_events e JOIN alerts a ON a.id = e.alert_id LEFT JOIN securities s ON s.company_id = e.company_id AND s.is_primary = 1 WHERE a.owner = ?1 ORDER BY e.triggered_at DESC LIMIT 100`).bind(owner).all(),
  ]);
  return c.json({ alerts: alerts.results.map((a) => ({ ...a, params: JSON.parse(a.params_json as string) })), events: events.results });
});

api.post('/alerts', async (c) => {
  const b = (await c.req.json()) as { companyId?: number; watchlistId?: number; ruleType?: string; params?: Record<string, unknown> };
  if (!RULE_TYPES.includes(b.ruleType ?? '')) throw new HttpError(400, `ruleType musi być jednym z: ${RULE_TYPES.join(', ')}`);
  if (!b.companyId && !b.watchlistId) throw new HttpError(400, 'Wymagane companyId lub watchlistId');
  if (b.watchlistId) await ownWatchlist(c, b.watchlistId);
  const params = b.params ?? {};
  if ((b.ruleType === 'metric_threshold' || b.ruleType === 'metric_change') && !(METRIC_KEYS as readonly string[]).includes(String(params.metric))) throw new HttpError(400, 'Nieznany wskaźnik');
  if (b.ruleType === 'metric_threshold' && (!['gt', 'lt'].includes(String(params.op)) || !Number.isFinite(Number(params.value)))) throw new HttpError(400, 'Wymagany operator (gt|lt) i wartość liczbowa');
  const r = await c.env.DB.prepare(`INSERT INTO alerts (owner, company_id, watchlist_id, rule_type, params_json) VALUES (?1, ?2, ?3, ?4, ?5) RETURNING id`)
    .bind(c.get('owner'), b.companyId ?? null, b.watchlistId ?? null, b.ruleType, JSON.stringify(params))
    .first();
  return c.json(r);
});

api.patch('/alerts/:id', async (c) => {
  const { enabled } = (await c.req.json()) as { enabled?: boolean };
  await c.env.DB.prepare(`UPDATE alerts SET enabled = ?3 WHERE id = ?1 AND owner = ?2`).bind(intParam(c.req.param('id')), c.get('owner'), enabled ? 1 : 0).run();
  return c.json({ ok: true });
});

api.delete('/alerts/:id', async (c) => {
  await c.env.DB.prepare(`DELETE FROM alerts WHERE id = ?1 AND owner = ?2`).bind(intParam(c.req.param('id')), c.get('owner')).run();
  return c.json({ ok: true });
});

api.post('/alerts/events/read', async (c) => {
  await c.env.DB.prepare(`UPDATE alert_events SET read_at = datetime('now') WHERE read_at IS NULL AND alert_id IN (SELECT id FROM alerts WHERE owner = ?1)`).bind(c.get('owner')).run();
  return c.json({ ok: true });
});

// ------------------------------------------------------------------ AI research

api.get('/research', async (c) => {
  const companyId = intParam(c.req.query('companyId'));
  const { results } = await c.env.DB.prepare(
    `SELECT r.id, r.company_id, r.status, r.model, r.summary, r.input_tokens, r.output_tokens, r.cost_usd, r.error, r.requested_at, r.completed_at, s.symbol, c.name
       FROM ai_research_reports r JOIN companies c ON c.id = r.company_id LEFT JOIN securities s ON s.company_id = c.id AND s.is_primary = 1
      WHERE (?1 IS NULL OR r.company_id = ?1) ORDER BY r.requested_at DESC LIMIT 100`,
  ).bind(companyId).all();
  const budget = await c.env.DB.prepare(`SELECT value FROM settings WHERE key = 'ai.monthly_budget_usd'`).first<{ value: string }>();
  return c.json({ reports: results, usage: { monthSpendUsd: await monthSpend(c.env), monthlyBudgetUsd: Number(budget?.value ?? 10), model: await aiModel(c.env), configured: Boolean(c.env.ANTHROPIC_API_KEY) } });
});

api.post('/research', async (c) => {
  const { companyId, force } = (await c.req.json()) as { companyId?: number; force?: boolean };
  if (!companyId) throw new HttpError(400, 'Wymagane companyId');
  if (!c.env.ANTHROPIC_API_KEY) throw new HttpError(503, 'Klucz API Claude nie jest skonfigurowany na serwerze (ANTHROPIC_API_KEY).');
  return c.json(await requestReport(c.env, companyId, Boolean(force)));
});

api.get('/research/:id', async (c) => {
  const r = await c.env.DB.prepare(`SELECT * FROM ai_research_reports WHERE id = ?1`).bind(intParam(c.req.param('id'))).first<{ report_r2_key: string | null }>();
  if (!r) throw new HttpError(404, 'Nie znaleziono raportu');
  const obj = r.report_r2_key ? await c.env.BUCKET.get(r.report_r2_key) : null;
  return c.json({ meta: r, report: obj ? JSON.parse(await obj.text()) : null });
});

// ------------------------------------------------------------------ settings & admin

const EDITABLE_SETTINGS = ['ai.monthly_budget_usd', 'ai.model', 'ai.report_language', 'ai.max_output_tokens', 'sync.fundamentals_per_day', 'sync.eod_quotes_per_day'];

api.get('/settings', async (c) => {
  const { results } = await c.env.DB.prepare(`SELECT key, value, updated_at FROM settings`).all();
  return c.json({ settings: results, editable: EDITABLE_SETTINGS });
});

api.put('/settings', async (c) => {
  const body = (await c.req.json()) as Record<string, unknown>;
  const stmts = Object.entries(body)
    .filter(([k]) => EDITABLE_SETTINGS.includes(k))
    .map(([k, v]) => {
      const s = String(v).slice(0, 100);
      if (k === 'ai.report_language') {
        if (!['pl', 'en'].includes(s)) throw new HttpError(400, 'Język raportu: pl lub en');
      } else if (k !== 'ai.model' && !Number.isFinite(Number(s))) throw new HttpError(400, `${k} musi być liczbą`);
      if (k === 'ai.model' && !/^claude-[a-z0-9.-]+$/.test(s)) throw new HttpError(400, 'Nieprawidłowy identyfikator modelu');
      return c.env.DB.prepare(`INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`).bind(k, s);
    });
  if (stmts.length) await c.env.DB.batch(stmts);
  return c.json({ ok: true });
});

api.get('/admin/status', async (c) => {
  const db = c.env.DB;
  const day = new Date().toISOString().slice(0, 10);
  const [providers, usage, jobs, errors, ai] = await Promise.all([
    db.prepare(`SELECT * FROM data_providers ORDER BY id`).all(),
    db.prepare(`SELECT * FROM provider_usage WHERE day >= date('now', '-7 days') ORDER BY day DESC`).all(),
    db.prepare(`SELECT * FROM data_import_jobs ORDER BY id DESC LIMIT 30`).all(),
    db.prepare(`SELECT * FROM job_errors ORDER BY id DESC LIMIT 50`).all(),
    db.prepare(`SELECT * FROM ai_usage ORDER BY day DESC LIMIT 31`).all(),
  ]);
  const live = getProviders(c.env).map((p) => ({ id: p.id, name: p.name, capabilities: p.capabilities() }));
  return c.json({
    today: day,
    providers: providers.results.map((p) => ({ ...p, live: live.find((l) => l.id === p.id) })),
    usage: usage.results,
    jobs: jobs.results,
    errors: errors.results,
    aiUsage: ai.results,
    queueNote: 'Stan zaległości w kolejkach Cloudflare widać w panelu Cloudflare; postęp zadań poniżej jest zapisywany w D1.',
  });
});

api.post('/admin/import/universe', async (c) => c.json({ jobId: await startUniverseImport(c.env) }));

export const GITHUB_IMPORT_MESSAGE =
  'Fundamenty pobiera GitHub Actions (codziennie ok. 7:15 UTC), bo plan Workers Free ma za mały limit czasu procesora. Aby uruchomić od razu: GitHub → repozytorium radar → Actions → „Import fundamentów” → Run workflow.';

api.post('/admin/import/fundamentals', async (c) => {
  if (c.env.FUNDAMENTALS_SOURCE === 'github') throw new HttpError(409, GITHUB_IMPORT_MESSAGE);
  const { limit } = (await c.req.json().catch(() => ({}))) as { limit?: number };
  const n = Math.min(Math.max(Number(limit ?? 50), 1), 2000);
  const { results } = await c.env.DB.prepare(`SELECT id, cik FROM companies WHERE cik IS NOT NULL ORDER BY priority DESC, fundamentals_updated_at IS NOT NULL, fundamentals_updated_at LIMIT ?1`).bind(n).all<{ id: number; cik: string }>();
  if (results.length === 0) throw new HttpError(409, 'Brak spółek do pobrania. Najpierw zaimportuj listę spółek z SEC i poczekaj, aż to zadanie będzie gotowe.');
  const jobId = await createJob(c.env, 'fundamentals', results.length, { limit: n });
  await sendAll(c.env, results.map((r) => ({ type: 'company.fundamentals', jobId, companyId: r.id, cik: r.cik })));
  return c.json({ jobId, queued: results.length });
});

// Prices are needed for valuation, and so for the KUPUJ / OBSERWUJ / UNIKAJ signal. Normally fetched daily
// after the US close; this lets the user fetch them right after a fundamentals import.
api.post('/admin/import/quotes', async (c) => {
  if (providersFor(c.env, 'quote').length === 0) throw new HttpError(409, 'Brak dostawcy notowań. Dodaj klucz FMP lub Finnhub w Cloudflare (Workers → radar → Settings → Variables and Secrets).');
  const { limit } = (await c.req.json().catch(() => ({}))) as { limit?: number };
  // Each price also recomputes scores; keep it well inside the D1 Free limit of 100k rows written per day.
  const n = Math.min(Math.max(Number(limit ?? 300), 1), 500);
  const queued = await enqueueQuotes(c.env, `c.fundamentals_updated_at IS NOT NULL`, n, { trackJob: true });
  if (queued === 0) throw new HttpError(409, 'Żadna spółka nie ma jeszcze fundamentów. Najpierw uruchom import fundamentów.');
  return c.json({ queued });
});

api.post('/admin/evaluate-alerts', async (c) => {
  await c.env.JOBS.send({ type: 'alerts.evaluate' });
  return c.json({ queued: true });
});
