import {
  emptyBalance,
  emptyCashFlow,
  emptyIncome,
  SCREENER_FIELDS,
  type BalanceSheet,
  type CashFlowStatement,
  type FinancialPeriod,
  type GrowthSignal,
  type IncomeStatement,
  type MetricSet,
  type ScoreResult,
} from '@equity-radar/core';

const snake = (k: string) => k.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
const INCOME_COLS = Object.keys(emptyIncome()) as (keyof IncomeStatement)[];
const BAL_COLS = Object.keys(emptyBalance()) as (keyof BalanceSheet)[];
const CF_COLS = Object.keys(emptyCashFlow()) as (keyof CashFlowStatement)[];

// ------------------------------------------------------------------ universe

export interface UniverseRow {
  cik: string | null;
  name: string;
  symbol: string;
  exchange: string | null;
  country?: string | null;
}

/** Idempotent upsert of companies (by CIK) and securities (by symbol+exchange). */
export function universeStatements(db: D1Database, rows: UniverseRow[]): D1PreparedStatement[] {
  const out: D1PreparedStatement[] = [];
  for (const r of rows) {
    if (r.cik) {
      out.push(
        db
          .prepare(
            `INSERT INTO companies (cik, name, country) VALUES (?1, ?2, ?3)
             ON CONFLICT(cik) DO UPDATE SET name = excluded.name, updated_at = datetime('now') WHERE companies.name IS NOT excluded.name`,
          )
          .bind(r.cik, r.name, r.country ?? null),
      );
      out.push(
        db
          .prepare(
            `INSERT INTO securities (company_id, symbol, exchange_code, is_primary)
             SELECT id, ?2, ?3, NOT EXISTS (SELECT 1 FROM securities s WHERE s.company_id = c.id)
               FROM companies c WHERE c.cik = ?1
             ON CONFLICT(symbol, exchange_code) DO UPDATE SET active = 1 WHERE securities.active != 1`,
          )
          .bind(r.cik, r.symbol, r.exchange),
      );
    }
  }
  return out;
}

// ------------------------------------------------------------------ fundamentals

/** How much history is stored: enough for 5-year CAGR, TTM and quarterly YoY signals. */
export const KEEP_FY = 6;
export const KEEP_Q = 12;

export function recentPeriods(periods: FinancialPeriod[]): FinancialPeriod[] {
  const latest = (type: string, n: number) =>
    periods.filter((p) => p.periodType === type).sort((a, b) => a.periodEnd.localeCompare(b.periodEnd)).slice(-n);
  return [...latest('FY', KEEP_FY), ...latest('Q', KEEP_Q)];
}

export async function savePeriods(
  db: D1Database,
  companyId: number,
  provider: string,
  periods: FinancialPeriod[],
  conceptsUsed: Record<string, string>,
): Promise<number> {
  periods = recentPeriods(periods);
  if (periods.length === 0) return 0;
  // Skip periods already stored from the same filing: D1 Free allows 100k rows written per day,
  // and rewriting unchanged history (plus its indexes) on every refresh used most of it.
  const { results: existing } = await db
    .prepare(
      `SELECT f.period_type, f.period_end, f.accession, f.filed_at, f.derived_fields, b.remaining_performance_obligation AS rpo
         FROM financial_periods f LEFT JOIN balance_sheets b ON b.period_id = f.id
        WHERE f.company_id = ?1 AND f.provider_id = ?2`,
    )
    .bind(companyId, provider)
    .all<{ period_type: string; period_end: string; accession: string | null; filed_at: string | null; derived_fields: string; rpo: number | null }>();
  const stored = new Map(existing.map((e) => [`${e.period_type}|${e.period_end}`, e]));
  periods = periods.filter((p) => {
    const e = stored.get(`${p.periodType}|${p.periodEnd}`);
    return (
      !e ||
      e.accession !== (p.accession ?? null) ||
      e.filed_at !== (p.filedAt ?? null) ||
      e.derived_fields !== JSON.stringify(p.derivedFields) ||
      // Backfill fields added later (RPO) once, for periods stored before they existed.
      (e.rpo === null && p.balance.remainingPerformanceObligation !== null)
    );
  });
  if (periods.length === 0) return 0;
  // 1. upsert period headers and fetch ids
  const headers = periods.map((p) =>
    db
      .prepare(
        `INSERT INTO financial_periods
           (company_id, provider_id, period_type, fiscal_year, fiscal_period, period_start, period_end, filed_at, form, accession, currency, restated, derived_fields, retrieved_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, datetime('now'))
         ON CONFLICT(company_id, provider_id, period_type, period_end) DO UPDATE SET
           fiscal_year = excluded.fiscal_year, fiscal_period = excluded.fiscal_period, period_start = excluded.period_start,
           filed_at = excluded.filed_at, form = excluded.form, accession = excluded.accession, currency = excluded.currency,
           restated = excluded.restated, derived_fields = excluded.derived_fields, retrieved_at = excluded.retrieved_at
         RETURNING id`,
      )
      .bind(companyId, provider, p.periodType, p.fiscalYear, p.fiscalPeriod, p.periodStart, p.periodEnd, p.filedAt, p.form, p.accession, p.currency, p.restated ? 1 : 0, JSON.stringify(p.derivedFields)),
  );
  const res = await db.batch<{ id: number }>(headers);
  const ids = res.map((r) => r.results[0]!.id);

  // 2. statements
  const stmts: D1PreparedStatement[] = [];
  const upsert = (table: string, cols: string[], id: number, values: unknown[]) => {
    const placeholders = cols.map((_, i) => `?${i + 2}`).join(', ');
    const updates = cols.map((c) => `${c} = excluded.${c}`).join(', ');
    stmts.push(
      db.prepare(`INSERT INTO ${table} (period_id, ${cols.join(', ')}) VALUES (?1, ${placeholders}) ON CONFLICT(period_id) DO UPDATE SET ${updates}`).bind(id, ...values),
    );
  };
  periods.forEach((p, i) => {
    const id = ids[i]!;
    upsert('income_statements', INCOME_COLS.map(snake), id, INCOME_COLS.map((k) => p.income[k]));
    upsert('balance_sheets', BAL_COLS.map(snake), id, BAL_COLS.map((k) => p.balance[k]));
    upsert('cash_flow_statements', CF_COLS.map(snake), id, CF_COLS.map((k) => p.cashFlow[k]));
  });
  for (const [field, concept] of Object.entries(conceptsUsed)) {
    stmts.push(
      db
        .prepare(`INSERT INTO field_sources (company_id, provider_id, field, source_concept) VALUES (?1, ?2, ?3, ?4) ON CONFLICT DO UPDATE SET source_concept = excluded.source_concept WHERE field_sources.source_concept IS NOT excluded.source_concept`)
        .bind(companyId, provider, field, concept),
    );
  }
  // D1 batches are transactional; chunk to stay well within statement limits.
  for (let i = 0; i < stmts.length; i += 90) await db.batch(stmts.slice(i, i + 90));
  return periods.length;
}

interface PeriodRow {
  [k: string]: unknown;
  id: number;
  provider_id: string;
  period_type: 'Q' | 'FY';
  fiscal_year: number | null;
  fiscal_period: string | null;
  period_start: string | null;
  period_end: string;
  filed_at: string | null;
  form: string | null;
  accession: string | null;
  currency: string;
  restated: number;
  derived_fields: string;
}

export async function loadPeriods(db: D1Database, companyId: number, provider = 'sec'): Promise<FinancialPeriod[]> {
  const cols = [
    ...INCOME_COLS.map((k) => `i.${snake(k)} AS i_${snake(k)}`),
    ...BAL_COLS.map((k) => `b.${snake(k)} AS b_${snake(k)}`),
    ...CF_COLS.map((k) => `c.${snake(k)} AS c_${snake(k)}`),
  ].join(', ');
  const { results } = await db
    .prepare(
      `SELECT p.*, ${cols}
         FROM financial_periods p
         LEFT JOIN income_statements i ON i.period_id = p.id
         LEFT JOIN balance_sheets b ON b.period_id = p.id
         LEFT JOIN cash_flow_statements c ON c.period_id = p.id
        WHERE p.company_id = ?1 AND p.provider_id = ?2
        ORDER BY p.period_end`,
    )
    .bind(companyId, provider)
    .all<PeriodRow>();
  return results.map((r) => {
    const income = emptyIncome();
    const balance = emptyBalance();
    const cashFlow = emptyCashFlow();
    for (const k of INCOME_COLS) income[k] = (r[`i_${snake(k)}`] as number | null) ?? null;
    for (const k of BAL_COLS) balance[k] = (r[`b_${snake(k)}`] as number | null) ?? null;
    for (const k of CF_COLS) cashFlow[k] = (r[`c_${snake(k)}`] as number | null) ?? null;
    return {
      periodType: r.period_type,
      fiscalYear: r.fiscal_year,
      fiscalPeriod: r.fiscal_period as FinancialPeriod['fiscalPeriod'],
      periodStart: r.period_start,
      periodEnd: r.period_end,
      filedAt: r.filed_at,
      form: r.form,
      accession: r.accession,
      currency: r.currency,
      provider: r.provider_id,
      restated: r.restated === 1,
      derivedFields: JSON.parse(r.derived_fields) as string[],
      income,
      balance,
      cashFlow,
    };
  });
}

// ------------------------------------------------------------------ derived data

export function metricStatements(db: D1Database, companyId: number, metrics: MetricSet): D1PreparedStatement[] {
  return Object.values(metrics).map((m) =>
    db
      .prepare(
        `INSERT INTO financial_metrics (company_id, metric_key, value, origin, basis, period_end, method, reason, computed_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, datetime('now'))
         ON CONFLICT(company_id, metric_key) DO UPDATE SET value = excluded.value, origin = excluded.origin, basis = excluded.basis,
           period_end = excluded.period_end, method = excluded.method, reason = excluded.reason, computed_at = excluded.computed_at
         WHERE (financial_metrics.value, financial_metrics.origin, financial_metrics.basis, financial_metrics.period_end, financial_metrics.method, financial_metrics.reason)
           IS NOT (excluded.value, excluded.origin, excluded.basis, excluded.period_end, excluded.method, excluded.reason)`,
      )
      .bind(companyId, m!.key, m!.value, m!.origin, m!.basis, m!.periodEnd, m!.method, m!.reason ?? null),
  );
}

export function scoreStatements(db: D1Database, companyId: number, scores: ScoreResult[]): D1PreparedStatement[] {
  const day = new Date().toISOString().slice(0, 10);
  return scores.flatMap((s) => [
    db
      .prepare(
        `INSERT INTO company_scores (company_id, score_type, model_id, model_version, value, coverage, confidence, breakdown_json, computed_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, datetime('now'))
         ON CONFLICT(company_id, score_type) DO UPDATE SET model_id = excluded.model_id, model_version = excluded.model_version, value = excluded.value,
           coverage = excluded.coverage, confidence = excluded.confidence, breakdown_json = excluded.breakdown_json, computed_at = excluded.computed_at
         WHERE (company_scores.value, company_scores.coverage, company_scores.confidence, company_scores.model_version, company_scores.breakdown_json)
           IS NOT (excluded.value, excluded.coverage, excluded.confidence, excluded.model_version, excluded.breakdown_json)`,
      )
      .bind(companyId, s.scoreType, s.modelId, s.modelVersion, s.value, s.coverage, s.confidence, JSON.stringify(s)),
    db
      .prepare(
        `INSERT INTO score_history (company_id, score_type, day, model_id, model_version, value, coverage) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT DO UPDATE SET value = excluded.value, coverage = excluded.coverage, model_id = excluded.model_id, model_version = excluded.model_version
         WHERE (score_history.value, score_history.coverage, score_history.model_version) IS NOT (excluded.value, excluded.coverage, excluded.model_version)`,
      )
      .bind(companyId, s.scoreType, day, s.modelId, s.modelVersion, s.value, s.coverage),
  ]);
}

export function signalStatements(db: D1Database, companyId: number, signals: GrowthSignal[]): D1PreparedStatement[] {
  return signals.map((s) =>
    db
      .prepare(
        `INSERT INTO growth_signals (company_id, signal_type, polarity, metric, period_end, previous_value, current_value, explanation, confidence, source)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
         ON CONFLICT(company_id, signal_type, period_end) DO NOTHING`,
      )
      .bind(companyId, s.signalType, s.polarity, s.metric, s.periodEnd, s.previousValue, s.currentValue, s.explanation, s.confidence, s.source),
  );
}

/** Rebuild the denormalized screener row for one company from metrics + scores. */
export function screenerRowStatement(db: D1Database, companyId: number): D1PreparedStatement {
  const metricFields = SCREENER_FIELDS.filter((f) => !['symbol', 'name', 'exchange', 'country', 'sector', 'industry', 'fundamentalsAsOf', 'priceAsOf', 'metricCoverage', 'qualityScore', 'growthScore', 'valuationScore', 'riskScore', 'verdict', 'avgVolume', 'perf1m', 'perf3m', 'perf6m', 'perf12m', 'distFrom52wHigh'].includes(f.key));
  const pivot = metricFields.map((f) => `MAX(CASE WHEN m.metric_key = '${f.key}' THEN m.value END) AS ${f.column}`).join(',\n');
  const cols = metricFields.map((f) => f.column);
  const scoreCol = (t: string) => `(SELECT value FROM company_scores WHERE company_id = c.id AND score_type = '${t}')`;
  return db
    .prepare(
      `INSERT INTO screener_rows (company_id, security_id, symbol, name, exchange, country, sector, industry, currency,
         ${cols.join(', ')}, quality_score, growth_score, valuation_score, risk_score, verdict, fundamentals_as_of, price_as_of, metric_coverage,
         avg_volume, perf1m, perf3m, perf6m, perf12m, dist_from52w_high, updated_at)
       SELECT c.id, s.id, s.symbol, c.name, s.exchange_code, c.country, c.sector, c.industry, c.reporting_currency,
         ${cols.map((c) => `agg.${c}`).join(', ')},
         ${scoreCol('quality')}, ${scoreCol('growth')}, ${scoreCol('valuation')}, ${scoreCol('risk')},
         (SELECT verdict FROM company_verdicts WHERE company_id = c.id),
         c.fundamentals_updated_at, q.as_of, agg.coverage,
         px.avg_volume, px.perf1m, px.perf3m, px.perf6m, px.perf12m, px.dist_high, datetime('now')
         FROM companies c
         JOIN securities s ON s.company_id = c.id AND s.is_primary = 1
         LEFT JOIN quotes q ON q.security_id = s.id
         LEFT JOIN (SELECT company_id, ${pivot},
                      AVG(CASE WHEN m.value IS NOT NULL THEN 1.0 ELSE 0.0 END) AS coverage
                      FROM financial_metrics m WHERE company_id = ?1 GROUP BY company_id) agg ON agg.company_id = c.id
         LEFT JOIN price_stats px ON px.security_id = s.id
        WHERE c.id = ?1
       ON CONFLICT(company_id) DO UPDATE SET security_id = excluded.security_id, symbol = excluded.symbol, name = excluded.name, exchange = excluded.exchange, country = excluded.country, sector = excluded.sector, industry = excluded.industry, currency = excluded.currency, ${cols.map((c) => `${c} = excluded.${c}`).join(', ')}, quality_score = excluded.quality_score, growth_score = excluded.growth_score, valuation_score = excluded.valuation_score, risk_score = excluded.risk_score, verdict = excluded.verdict, fundamentals_as_of = excluded.fundamentals_as_of, price_as_of = excluded.price_as_of, metric_coverage = excluded.metric_coverage, avg_volume = excluded.avg_volume, perf1m = excluded.perf1m, perf3m = excluded.perf3m, perf6m = excluded.perf6m, perf12m = excluded.perf12m, dist_from52w_high = excluded.dist_from52w_high, updated_at = excluded.updated_at`,
    )
    .bind(companyId);
}

// ------------------------------------------------------------------ data quality

export interface QualityIssue {
  periodEnd: string | null;
  checkType: string;
  severity: 'info' | 'warning' | 'error';
  field: string | null;
  message: string;
  details?: unknown;
}

export function checkPeriods(periods: FinancialPeriod[]): QualityIssue[] {
  const issues: QualityIssue[] = [];
  const seen = new Set<string>();
  const qs = periods.filter((p) => p.periodType === 'Q').sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
  for (const p of periods) {
    const key = `${p.periodType}|${p.periodEnd}`;
    if (seen.has(key)) issues.push({ periodEnd: p.periodEnd, checkType: 'duplicate', severity: 'error', field: null, message: `Zdublowany okres ${p.periodType} ${p.periodEnd}` });
    seen.add(key);
    const { revenue, grossProfit, costOfRevenue } = p.income;
    if (revenue !== null && revenue < 0) issues.push({ periodEnd: p.periodEnd, checkType: 'implausible', severity: 'warning', field: 'income.revenue', message: 'Ujemne przychody' });
    if (revenue !== null && grossProfit !== null && revenue > 0 && grossProfit > revenue * 1.001)
      issues.push({ periodEnd: p.periodEnd, checkType: 'implausible', severity: 'warning', field: 'income.grossProfit', message: 'Zysk brutto wyższy niż przychody' });
    if (revenue !== null && grossProfit !== null && costOfRevenue !== null && Math.abs(revenue - costOfRevenue - grossProfit) > Math.abs(revenue) * 0.02)
      issues.push({ periodEnd: p.periodEnd, checkType: 'implausible', severity: 'info', field: 'income.grossProfit', message: 'Przychody − koszt sprzedaży ≠ zysk brutto (różnica >2%)' });
    if (p.restated) issues.push({ periodEnd: p.periodEnd, checkType: 'restated', severity: 'info', field: null, message: 'Późniejszy raport podał inne wartości za ten okres (korekta); użyto najnowszych.' });
    if (p.derivedFields.length) issues.push({ periodEnd: p.periodEnd, checkType: 'derived', severity: 'info', field: null, message: `Pola wyliczone: ${p.derivedFields.join(', ')}` });
    if (revenue === null && p.income.netIncome === null) issues.push({ periodEnd: p.periodEnd, checkType: 'missing', severity: 'warning', field: null, message: 'Brak zarówno przychodów, jak i zysku netto' });
  }
  for (let i = 1; i < qs.length; i++) {
    const a = qs[i - 1]!.income.sharesDilutedWeighted;
    const b = qs[i]!.income.sharesDilutedWeighted;
    if (a && b && (b / a > 1.5 || b / a < 0.5))
      issues.push({ periodEnd: qs[i]!.periodEnd, checkType: 'shares', severity: 'warning', field: 'income.sharesDilutedWeighted', message: `Liczba akcji zmieniła się o ${((b / a - 1) * 100).toFixed(0)}% kw/kw — możliwy split, błąd jednostek lub duża emisja`, details: { previous: a, current: b } });
  }
  return issues;
}

/** Compare annual figures from two providers; preserve both values when they disagree. */
export function compareProviders(a: FinancialPeriod[], b: FinancialPeriod[], tolerance = 0.02): QualityIssue[] {
  const issues: QualityIssue[] = [];
  const fields: Array<[string, (p: FinancialPeriod) => number | null]> = [
    ['income.revenue', (p) => p.income.revenue],
    ['income.netIncome', (p) => p.income.netIncome],
    ['cashFlow.operatingCashFlow', (p) => p.cashFlow.operatingCashFlow],
  ];
  for (const pa of a.filter((p) => p.periodType === 'FY')) {
    const pb = b.find((p) => p.periodType === 'FY' && Math.abs(Date.parse(p.periodEnd) - Date.parse(pa.periodEnd)) < 10 * 86_400_000);
    if (!pb) continue;
    if (pa.currency !== pb.currency) {
      issues.push({ periodEnd: pa.periodEnd, checkType: 'currency', severity: 'warning', field: null, message: `Różne waluty: ${pa.provider}=${pa.currency}, ${pb.provider}=${pb.currency}` });
      continue;
    }
    for (const [field, get] of fields) {
      const va = get(pa);
      const vb = get(pb);
      if (va === null || vb === null) continue;
      const denom = Math.max(Math.abs(va), Math.abs(vb));
      if (denom > 0 && Math.abs(va - vb) / denom > tolerance) {
        issues.push({
          periodEnd: pa.periodEnd,
          checkType: 'provider_conflict',
          severity: 'warning',
          field,
          message: `${field} różni się o ${((Math.abs(va - vb) / denom) * 100).toFixed(1).replace('.', ',')}% między ${pa.provider} a ${pb.provider}. Używamy wartości z SEC (udokumentowana zasada: pierwszeństwo ma raport złożony do regulatora).`,
          details: { [pa.provider]: va, [pb.provider]: vb },
        });
      }
    }
  }
  return issues;
}
