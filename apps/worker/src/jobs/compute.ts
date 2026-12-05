import {
  annualisedVolatility,
  computeMetrics,
  detectSignals,
  insiderNetBuyScore,
  scoreCompany,
  computeVerdict,
  type Quote,
} from '@equity-radar/core';
import type { Env } from '../env';
import {
  checkPeriods,
  loadPeriods,
  metricStatements,
  scoreStatements,
  screenerRowStatement,
  signalStatements,
} from '../db/repo';

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

interface CompanyRow {
  id: number;
  sector: string | null;
  industry: string | null;
  reporting_currency: string | null;
  shares_outstanding: number | null;
  shares_outstanding_as_of: string | null;
  security_id: number | null;
  quote_price: number | null;
  quote_currency: string | null;
  quote_as_of: string | null;
  quote_provider: string | null;
  volatility_1y: number | null;
}

/**
 * Recompute metrics, scores, signals, data-quality checks and the screener row
 * for one company from data already in D1. Makes no external API calls.
 */
export async function computeCompany(env: Env, companyId: number): Promise<{ metrics: number; signals: number; issues: number }> {
  const db = env.DB;
  const c = await db
    .prepare(
      `SELECT c.id, c.sector, c.industry, c.reporting_currency, c.shares_outstanding, c.shares_outstanding_as_of,
              s.id AS security_id, q.price AS quote_price, COALESCE(q.currency, s.currency, c.reporting_currency) AS quote_currency,
              q.as_of AS quote_as_of, q.provider_id AS quote_provider, px.volatility_1y
         FROM companies c
         LEFT JOIN securities s ON s.company_id = c.id AND s.is_primary = 1
         LEFT JOIN quotes q ON q.security_id = s.id
         LEFT JOIN price_stats px ON px.security_id = s.id
        WHERE c.id = ?1`,
    )
    .bind(companyId)
    .first<CompanyRow>();
  if (!c) throw new Error(`nie znaleziono spółki ${companyId}`);

  let periods = await loadPeriods(db, companyId, 'sec');
  if (periods.length === 0) periods = await loadPeriods(db, companyId, 'fmp');

  const quote: Quote | null =
    c.quote_price !== null && c.quote_as_of
      ? { price: c.quote_price, currency: c.quote_currency ?? 'USD', asOf: c.quote_as_of, provider: c.quote_provider ?? 'unknown' }
      : null;
  const metrics = computeMetrics({
    periods,
    quote,
    sharesOutstanding: c.shares_outstanding !== null && c.shares_outstanding_as_of ? { value: c.shares_outstanding, asOf: c.shares_outstanding_as_of } : null,
  });

  // Peer medians: same industry, excluding the company itself.
  let peerMedians: { evToSales: number | null; evToEbitda: number | null } | undefined;
  if (c.industry) {
    const { results } = await db
      .prepare(`SELECT ev_to_sales, ev_to_ebitda FROM screener_rows WHERE industry = ?1 AND company_id != ?2 LIMIT 500`)
      .bind(c.industry, companyId)
      .all<{ ev_to_sales: number | null; ev_to_ebitda: number | null }>();
    const evs = results.map((r) => r.ev_to_sales).filter((v): v is number => v !== null && v > 0);
    const eve = results.map((r) => r.ev_to_ebitda).filter((v): v is number => v !== null && v > 0);
    // Require at least 5 peers before using a median.
    peerMedians = { evToSales: evs.length >= 5 ? median(evs) : null, evToEbitda: eve.length >= 5 ? median(eve) : null };
  }

  const { results: insiders } = await db
    .prepare(`SELECT transaction_code AS code, shares, price, plan_10b5_1 FROM insider_transactions WHERE company_id = ?1 AND transaction_date >= date('now', '-365 days')`)
    .bind(companyId)
    .all<{ code: string | null; shares: number | null; price: number | null; plan_10b5_1: number | null }>();

  const scores = scoreCompany(periods, metrics, c.sector ?? c.industry, {
    peerMedians,
    volatility1y: c.volatility_1y,
    insiderNetBuyScore: insiderNetBuyScore(insiders.map((t) => ({ code: t.code, shares: t.shares, price: t.price, plan10b5_1: t.plan_10b5_1 === 1 }))),
  });
  const verdict = computeVerdict({
    quality: scores.quality.value,
    growth: scores.growth.value,
    valuation: scores.valuation.value,
    risk: scores.risk.value,
    sharesGrowthYoY: metrics.sharesGrowthYoY?.value ?? null,
    sbcToRevenue: metrics.sbcToRevenue?.value ?? null,
  });
  const signals = detectSignals(periods);
  const issues = checkPeriods(periods);

  const stmts: D1PreparedStatement[] = [
    ...metricStatements(db, companyId, metrics),
    ...scoreStatements(db, companyId, Object.values(scores)),
    ...signalStatements(db, companyId, signals),
    db
      .prepare(
        `INSERT INTO company_verdicts (company_id, verdict, reasons_json, computed_at) VALUES (?1, ?2, ?3, datetime('now'))
         ON CONFLICT(company_id) DO UPDATE SET verdict = excluded.verdict, reasons_json = excluded.reasons_json, computed_at = excluded.computed_at
         WHERE (company_verdicts.verdict, company_verdicts.reasons_json) IS NOT (excluded.verdict, excluded.reasons_json)`,
      )
      .bind(companyId, verdict.code, JSON.stringify({ reasons: verdict.reasons, notes: verdict.notes })),
    ...issues.map((i) =>
      db
        .prepare(
          `INSERT INTO data_quality_checks (company_id, period_id, check_type, severity, field, message, details_json)
           VALUES (?1, (SELECT id FROM financial_periods WHERE company_id = ?1 AND period_end = ?2 LIMIT 1), ?3, ?4, ?5, ?6, ?7)
           ON CONFLICT DO UPDATE SET message = excluded.message, details_json = excluded.details_json, detected_at = datetime('now')
           WHERE (data_quality_checks.message, data_quality_checks.details_json) IS NOT (excluded.message, excluded.details_json)`,
        )
        .bind(companyId, i.periodEnd, i.checkType, i.severity, i.field ?? '', i.message, i.details ? JSON.stringify(i.details) : null),
    ),
  ];
  for (let i = 0; i < stmts.length; i += 90) await db.batch(stmts.slice(i, i + 90));
  if (c.security_id) await screenerRowStatement(db, companyId).run();
  return { metrics: Object.keys(metrics).length, signals: signals.length, issues: issues.length };
}

/** Price statistics from stored daily bars. */
export async function computePriceStats(env: Env, securityId: number, provider: string): Promise<void> {
  const { results } = await env.DB.prepare(
    `SELECT date, close, volume FROM historical_prices WHERE security_id = ?1 AND date >= date('now', '-400 days') ORDER BY date`,
  )
    .bind(securityId)
    .all<{ date: string; close: number; volume: number | null }>();
  if (results.length === 0) return;
  const last = results[results.length - 1]!;
  const perf = (days: number) => {
    const target = new Date(Date.parse(last.date) - days * 86_400_000).toISOString().slice(0, 10);
    const base = [...results].reverse().find((r) => r.date <= target);
    // Only report performance if we actually have a bar within 7 days of the target date.
    if (!base || Date.parse(target) - Date.parse(base.date) > 7 * 86_400_000) return null;
    return last.close / base.close - 1;
  };
  const yr = results.filter((r) => r.date >= new Date(Date.parse(last.date) - 365 * 86_400_000).toISOString().slice(0, 10));
  const high = yr.length >= 200 ? Math.max(...yr.map((r) => r.close)) : null;
  const vols = results.slice(-63).map((r) => r.volume).filter((v): v is number => v !== null);
  await env.DB.prepare(
    `INSERT INTO price_stats (security_id, last_date, avg_volume, perf1m, perf3m, perf6m, perf12m, high_52w, dist_high, volatility_1y, provider_id, computed_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, datetime('now'))
     ON CONFLICT(security_id) DO UPDATE SET last_date = excluded.last_date, avg_volume = excluded.avg_volume, perf1m = excluded.perf1m,
       perf3m = excluded.perf3m, perf6m = excluded.perf6m, perf12m = excluded.perf12m, high_52w = excluded.high_52w,
       dist_high = excluded.dist_high, volatility_1y = excluded.volatility_1y, provider_id = excluded.provider_id, computed_at = excluded.computed_at`,
  )
    .bind(
      securityId,
      last.date,
      vols.length >= 20 ? vols.reduce((a, b) => a + b, 0) / vols.length : null,
      perf(30),
      perf(91),
      perf(182),
      perf(365),
      high,
      high ? last.close / high - 1 : null,
      annualisedVolatility(yr.map((r) => r.close)),
      provider,
    )
    .run();
}
