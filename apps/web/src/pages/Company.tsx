import { Fragment, lazy, Suspense, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FIELD_BY_KEY, fmtPct, safeDiv, type FinancialPeriod, type DcfResult, type ScenarioSet } from '@equity-radar/core';
import { api } from '../lib/api';
import type { CompanyDetail, MetricRow, ScoreRow } from '../lib/types';
import { Badge, Button, cx, Empty, ErrorBox, Freshness, Input, Loading, Num, Panel, ScoreBar, Select, Stat, Tabs, Unavailable } from '../components/ui';

const Charts = {
  SeriesBars: lazy(() => import('../components/charts').then((m) => ({ default: m.SeriesBars }))),
  SeriesLines: lazy(() => import('../components/charts').then((m) => ({ default: m.SeriesLines }))),
  BarsWithLine: lazy(() => import('../components/charts').then((m) => ({ default: m.BarsWithLine }))),
  PriceChart: lazy(() => import('../components/charts').then((m) => ({ default: m.PriceChart }))),
};

type Tab = 'overview' | 'financials' | 'valuation' | 'dilution' | 'insider' | 'filings' | 'research' | 'data';
const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'financials', label: 'Financials' },
  { id: 'valuation', label: 'Valuation Lab' },
  { id: 'dilution', label: 'Dilution & SBC' },
  { id: 'insider', label: 'Insider Activity' },
  { id: 'filings', label: 'Filings & News' },
  { id: 'research', label: 'AI Research' },
  { id: 'data', label: 'Data Quality' },
];

const SCORE_LABEL: Record<string, string> = { quality: 'Quality', growth: 'Growth', valuation: 'Valuation', risk: 'Risk', composite: 'Research priority' };

function MetricCell({ m }: { m?: MetricRow }) {
  const f = m ? FIELD_BY_KEY.get(m.metric_key) : undefined;
  if (!m) return <span className="text-faint">—</span>;
  return <Num value={m.value} unit={f?.unit ?? 'ratio'} reason={m.reason} title={`${m.method}${m.period_end ? ` · period ending ${m.period_end}` : ''} · ${m.origin}`} signed={f?.group === 'Growth' || m.metric_key.endsWith('ChangeYoY')} />;
}

function KeyMetrics({ metrics }: { metrics: MetricRow[] }) {
  const by = new Map(metrics.map((m) => [m.metric_key, m]));
  const groups: Array<[string, string[]]> = [
    ['Growth', ['revenueGrowthYoY', 'revenueGrowthQoQYoY', 'revenueCagr3y', 'epsGrowthYoY', 'grossProfitGrowthYoY', 'fcfGrowthYoY']],
    ['Profitability', ['grossMargin', 'operatingMargin', 'netMargin', 'fcfMargin', 'roic', 'roe']],
    ['Financial health', ['cash', 'totalDebt', 'netDebt', 'netDebtToEbitda', 'currentRatio', 'interestCoverage']],
    ['Valuation', ['pe', 'peg', 'priceToSales', 'evToSales', 'evToEbitda', 'fcfYield']],
  ];
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {groups.map(([g, keys]) => (
        <div key={g}>
          <div className="mb-1 text-2xs font-semibold uppercase tracking-wide text-faint">{g}</div>
          <table className="w-full text-xs">
            <tbody>
              {keys.map((k) => {
                const m = by.get(k);
                return (
                  <tr key={k} className="border-b border-line last:border-0">
                    <td className="py-1 text-muted" title={m?.method}>
                      {FIELD_BY_KEY.get(k)?.label ?? k}
                      {m?.basis && m.value !== null && <span className="ml-1 text-2xs text-faint">{m.basis}</span>}
                    </td>
                    <td className="py-1 text-right">
                      <MetricCell m={m} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

function ScoreCard({ s }: { s: ScoreRow }) {
  const [open, setOpen] = useState(false);
  const risk = s.score_type === 'risk';
  return (
    <div className="rounded border border-line p-2">
      <div className="flex items-center justify-between">
        <span className="text-2xs font-semibold uppercase tracking-wide text-muted">{SCORE_LABEL[s.score_type]}</span>
        <Badge tone={s.confidence === 'high' ? 'pos' : s.confidence === 'insufficient' ? 'neg' : 'warn'} title={`Coverage ${(s.coverage * 100).toFixed(0)}%`}>
          {s.confidence}
        </Badge>
      </div>
      <div className="mt-1 flex items-baseline gap-2">
        <span className="num text-xl font-semibold">{s.value === null ? '—' : s.value.toFixed(0)}</span>
        <span className="text-2xs text-faint">/100 · {(s.coverage * 100).toFixed(0)}% data</span>
      </div>
      <div className="mt-0.5 text-2xs text-faint">{s.breakdown.direction}</div>
      <button className="mt-1 text-2xs text-accent" onClick={() => setOpen((o) => !o)}>
        {open ? 'Hide' : 'Show'} calculation
      </button>
      {open && (
        <div className="mt-2 space-y-2 text-2xs">
          <p className="text-muted">{s.breakdown.explanation}</p>
          {s.breakdown.categories.map((c) => (
            <div key={c.key}>
              <div className="flex justify-between font-medium">
                <span>
                  {c.label} <span className="text-faint">(weight {c.weight})</span>
                </span>
                <ScoreBar value={c.score} risk={risk} />
              </div>
              {c.rules.map((r) => (
                <div key={r.input} className="flex justify-between pl-2 text-faint">
                  <span>{r.label}</span>
                  <span className="num">
                    {r.value === null ? 'missing' : Math.abs(r.value) < 5 ? r.value.toFixed(3) : r.value.toFixed(1)} → {r.points === null ? '—' : r.points.toFixed(0)}
                  </span>
                </div>
              ))}
            </div>
          ))}
          <div className="text-faint">
            Model {s.model_id} v{s.model_version}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- financials

const LINE_ITEMS: Array<{ section: string; items: Array<[string, (p: FinancialPeriod) => number | null, 'money' | 'pct' | 'number', string?]> }> = [
  {
    section: 'Income statement',
    items: [
      ['Revenue', (p) => p.income.revenue, 'money', 'income.revenue'],
      ['Cost of revenue', (p) => p.income.costOfRevenue, 'money', 'income.costOfRevenue'],
      ['Gross profit', (p) => p.income.grossProfit, 'money', 'income.grossProfit'],
      ['Operating expenses', (p) => p.income.operatingExpenses, 'money', 'income.operatingExpenses'],
      ['Operating income', (p) => p.income.operatingIncome, 'money', 'income.operatingIncome'],
      ['Net income', (p) => p.income.netIncome, 'money', 'income.netIncome'],
      ['EPS (diluted)', (p) => p.income.epsDiluted, 'number', 'income.epsDiluted'],
      ['Gross margin', (p) => safeDiv(p.income.grossProfit, p.income.revenue), 'pct'],
      ['Operating margin', (p) => safeDiv(p.income.operatingIncome, p.income.revenue), 'pct'],
    ],
  },
  {
    section: 'Balance sheet',
    items: [
      ['Cash & equivalents', (p) => p.balance.cashAndEquivalents, 'money'],
      ['Short-term investments', (p) => p.balance.shortTermInvestments, 'money'],
      ['Total assets', (p) => p.balance.totalAssets, 'money'],
      ['Total liabilities', (p) => p.balance.totalLiabilities, 'money', 'totalLiabilities'],
      ['Total debt', (p) => p.balance.totalDebt, 'money', 'totalDebt'],
      ["Shareholders' equity", (p) => p.balance.shareholdersEquity, 'money'],
    ],
  },
  {
    section: 'Cash flow',
    items: [
      ['Operating cash flow', (p) => p.cashFlow.operatingCashFlow, 'money', 'cashFlow.operatingCashFlow'],
      ['Capital expenditure', (p) => p.cashFlow.capitalExpenditure, 'money', 'cashFlow.capitalExpenditure'],
      ['Free cash flow', (p) => (p.cashFlow.operatingCashFlow !== null && p.cashFlow.capitalExpenditure !== null ? p.cashFlow.operatingCashFlow - p.cashFlow.capitalExpenditure : null), 'money', 'cashFlow.'],
      ['Stock-based compensation', (p) => p.cashFlow.stockBasedCompensation, 'money', 'cashFlow.stockBasedCompensation'],
    ],
  },
];

const periodLabel = (p: FinancialPeriod) => (p.periodType === 'FY' ? `FY${p.fiscalYear ?? p.periodEnd.slice(0, 4)}` : `${p.fiscalPeriod ?? 'Q'} FY${String(p.fiscalYear ?? '').slice(2)}`);

function Financials({ id, currency }: { id: number; currency: string }) {
  const [freq, setFreq] = useState<'FY' | 'Q'>('FY');
  const [years, setYears] = useState(5);
  const [mode, setMode] = useState<'value' | 'yoy' | 'seq'>('value');
  const { data, error } = useQuery({ queryKey: ['financials', id], queryFn: () => api<{ provider: string; periods: FinancialPeriod[] }>(`/companies/${id}/financials`) });
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const all = data.periods.filter((p) => p.periodType === freq);
  const periods = all.slice(-(freq === 'FY' ? years : years * 4));
  if (periods.length === 0) return <Empty title="No financial statements imported">Run a refresh for this company from the header, or import fundamentals in Data Sources.</Empty>;

  const change = (get: (p: FinancialPeriod) => number | null, p: FinancialPeriod): number | null => {
    const idx = all.indexOf(p);
    const prior = mode === 'seq' ? all[idx - 1] : freq === 'FY' ? all[idx - 1] : all.slice(0, idx).reverse().find((x) => Math.abs(Date.parse(p.periodEnd) - Date.parse(x.periodEnd) - 365 * 86_400_000) < 20 * 86_400_000);
    if (!prior) return null;
    const a = get(p);
    const b = get(prior);
    return a !== null && b !== null && b > 0 ? a / b - 1 : null;
  };
  const chartData = periods.map((p) => ({
    label: periodLabel(p),
    revenue: p.income.revenue,
    grossMargin: safeDiv(p.income.grossProfit, p.income.revenue),
    operatingMargin: safeDiv(p.income.operatingIncome, p.income.revenue),
    fcf: p.cashFlow.operatingCashFlow !== null && p.cashFlow.capitalExpenditure !== null ? p.cashFlow.operatingCashFlow - p.cashFlow.capitalExpenditure : null,
    netIncome: p.income.netIncome,
    derived: p.derivedFields.some((d) => d.startsWith('income.revenue')),
  }));

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Select value={freq} onChange={(e) => setFreq(e.target.value as 'FY' | 'Q')}>
          <option value="FY">Annual (fiscal years)</option>
          <option value="Q">Quarterly (fiscal quarters)</option>
        </Select>
        <Select value={years} onChange={(e) => setYears(Number(e.target.value))}>
          <option value={3}>3 years</option>
          <option value={5}>5 years</option>
          <option value={10}>10 years</option>
        </Select>
        <Select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
          <option value="value">Values</option>
          <option value="yoy">Year-over-year %</option>
          <option value="seq">Sequential %</option>
        </Select>
        <span className="text-2xs text-faint">
          Source: {data.provider.toUpperCase()} · {currency} · Fiscal periods as reported by the company (not calendar). Italic = derived (e.g. Q4 = FY − 9M).
          {all.length < (freq === 'FY' ? years : years * 4) && ` Only ${all.length} periods available.`}
        </span>
      </div>
      <Suspense fallback={<Loading />}>
        <div className="grid gap-3 lg:grid-cols-2">
          <Panel title="Revenue & gross margin">
            <Charts.BarsWithLine data={chartData} bar={{ key: 'revenue', label: 'Revenue', unit: 'money' }} line={{ key: 'grossMargin', label: 'Gross margin', unit: 'pct' }} />
          </Panel>
          <Panel title="Net income & free cash flow">
            <Charts.SeriesBars data={chartData} keys={[{ key: 'netIncome', label: 'Net income' }, { key: 'fcf', label: 'Free cash flow' }]} unit="money" />
          </Panel>
        </div>
      </Suspense>
      <Panel dense title="Statements">
        <div className="scroll-thin overflow-auto">
          <table className="dt">
            <thead>
              <tr>
                <th>Line item</th>
                {periods.map((p) => (
                  <th key={p.periodEnd} className="r" title={`${p.periodStart ?? '?'} → ${p.periodEnd}${p.form ? ` · ${p.form}` : ''}${p.accession ? ` · ${p.accession}` : ''}${p.restated ? ' · restated' : ''}`}>
                    {periodLabel(p)}
                    {p.restated && <span className="text-warn"> *</span>}
                    <div className="text-[10px] font-normal normal-case text-faint">{p.periodEnd}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {LINE_ITEMS.map((sec) => (
                <Fragment key={sec.section}>
                  <tr>
                    <td colSpan={periods.length + 1} className="bg-panel-2 text-2xs font-semibold uppercase tracking-wide text-muted">
                      {sec.section}
                    </td>
                  </tr>
                  {sec.items.map(([label, get, unit, key]) => (
                    <tr key={label}>
                      <td className="text-muted">{label}</td>
                      {periods.map((p) => {
                        const derived = !!key && p.derivedFields.some((d) => d === key || d.startsWith(`${key}:`) || (key.endsWith('.') && d.startsWith(key)));
                        return (
                          <td key={p.periodEnd} className={cx('r', derived && 'italic')}>
                            {mode === 'value' || unit === 'pct' ? <Num value={get(p)} unit={unit} currency={p.currency} /> : <Num value={change(get, p)} unit="pct" signed />}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

// ---------------------------------------------------------------- valuation lab

interface ValuationResp {
  scenarios: ScenarioSet;
  results: Record<'bear' | 'base' | 'bull', DcfResult | { error: string } | null>;
  peers: Array<Record<string, number | string | null>>;
  disclaimer: string;
}

function Valuation({ id, metrics, price }: { id: number; metrics: MetricRow[]; price: number | null }) {
  const { data, error } = useQuery({ queryKey: ['valuation', id], queryFn: () => api<ValuationResp>(`/companies/${id}/valuation`) });
  const [custom, setCustom] = useState<Record<string, string> | null>(null);
  const run = useMutation({ mutationFn: (a: Record<string, number>) => api<DcfResult>('/dcf', { method: 'POST', json: a }) });
  const by = new Map(metrics.map((m) => [m.metric_key, m]));
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const base = data.scenarios.base;
  const fields: Array<[string, string, number]> = [
    ['growthStart', 'Revenue growth, year 1 (%)', 100],
    ['growthEnd', 'Revenue growth, final year (%)', 100],
    ['fcfMarginStart', 'FCF margin, year 1 (%)', 100],
    ['fcfMarginEnd', 'FCF margin, final year (%)', 100],
    ['discountRate', 'Discount rate (%)', 100],
    ['terminalGrowth', 'Terminal growth (%)', 100],
    ['horizonYears', 'Forecast horizon (years)', 1],
  ];
  const form = custom ?? (base ? Object.fromEntries(fields.map(([k, , f]) => [k, String(+((base as unknown as Record<string, number>)[k]! * f).toFixed(2))])) : null);
  return (
    <div className="flex flex-col gap-3">
      <Panel title="Current multiples" subtitle="Trailing data; forward estimates are not available from configured free sources.">
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
          {['pe', 'peg', 'evToSales', 'evToEbitda', 'priceToFcf', 'fcfYield'].map((k) => (
            <Stat key={k} label={FIELD_BY_KEY.get(k)?.label ?? k}>
              <MetricCell m={by.get(k)} />
            </Stat>
          ))}
        </div>
        <div className="mt-2">
          <Unavailable what="Forward P/E" reason="Requires analyst estimates. Not shown rather than approximated." />
        </div>
      </Panel>

      <Panel title="Scenario DCF" subtitle={data.disclaimer}>
        {!data.scenarios.available ? (
          <Unavailable what="DCF" reason={data.scenarios.reason ?? 'Insufficient inputs'} />
        ) : (
          <>
            <table className="dt mb-3">
              <thead>
                <tr>
                  <th>Scenario</th>
                  <th className="r">Growth y1 → yN</th>
                  <th className="r">FCF margin y1 → yN</th>
                  <th className="r">Discount</th>
                  <th className="r">Terminal g</th>
                  <th className="r">Value / share</th>
                  <th className="r">vs price</th>
                  <th>Warnings</th>
                </tr>
              </thead>
              <tbody>
                {(['bear', 'base', 'bull'] as const).map((k) => {
                  const a = data.scenarios[k]!;
                  const r = data.results[k];
                  const ok = r && !('error' in r);
                  return (
                    <tr key={k}>
                      <td className="font-medium capitalize">{k}</td>
                      <td className="r num">
                        {fmtPct(a.growthStart)} → {fmtPct(a.growthEnd)}
                      </td>
                      <td className="r num">
                        {fmtPct(a.fcfMarginStart)} → {fmtPct(a.fcfMarginEnd)}
                      </td>
                      <td className="r num">{fmtPct(a.discountRate)}</td>
                      <td className="r num">{fmtPct(a.terminalGrowth)}</td>
                      <td className="r">{ok ? <Num value={(r as DcfResult).valuePerShare} unit="money" /> : <span className="text-neg">{r && 'error' in r ? r.error : '—'}</span>}</td>
                      <td className="r">{ok && price ? <Num value={(r as DcfResult).valuePerShare / price - 1} unit="pct" signed /> : '—'}</td>
                      <td className="max-w-[280px] truncate text-2xs text-warn" title={ok ? (r as DcfResult).warnings.join(' ') : ''}>
                        {ok ? (r as DcfResult).warnings.join(' ') : ''}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <ul className="mb-3 list-disc pl-4 text-2xs text-muted">
              {data.scenarios.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
            {form && (
              <div className="rounded border border-line p-2">
                <div className="mb-2 text-2xs font-semibold uppercase tracking-wide text-muted">Custom assumptions (starting from base)</div>
                <div className="flex flex-wrap items-end gap-2">
                  {fields.map(([k, label]) => (
                    <label key={k} className="flex flex-col gap-0.5 text-2xs text-faint">
                      {label}
                      <Input value={form[k]} onChange={(e) => setCustom({ ...form, [k]: e.target.value })} className="w-28" inputMode="decimal" />
                    </label>
                  ))}
                  <Button
                    variant="primary"
                    onClick={() => {
                      const a: Record<string, number> = { baseRevenue: base!.baseRevenue, netDebt: base!.netDebt, sharesOutstanding: base!.sharesOutstanding };
                      for (const [k, , f] of fields) a[k] = Number(form[k]) / f;
                      run.mutate(a);
                    }}
                  >
                    Run
                  </Button>
                </div>
                {run.error && <div className="mt-2"><ErrorBox error={run.error} /></div>}
                {run.data && (
                  <div className="mt-2 flex flex-wrap gap-4 text-xs">
                    <Stat label="Value / share"><Num value={run.data.valuePerShare} unit="money" /></Stat>
                    <Stat label="Enterprise value"><Num value={run.data.enterpriseValue} unit="money" /></Stat>
                    <Stat label="Terminal share of EV"><Num value={run.data.terminalShareOfValue} unit="pct" /></Stat>
                    {run.data.warnings.length > 0 && <div className="text-2xs text-warn">{run.data.warnings.join(' ')}</div>}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </Panel>

      <Panel dense title="Industry peers" subtitle="Same industry classification in the imported universe, closest by market cap.">
        {data.peers.length === 0 ? (
          <div className="p-3">
            <Empty>No peers with computed metrics in the same industry yet.</Empty>
          </div>
        ) : (
          <div className="scroll-thin overflow-auto">
            <table className="dt">
              <thead>
                <tr>
                  <th>Ticker</th>
                  <th>Name</th>
                  {['marketCap', 'revenueGrowthYoY', 'grossMargin', 'evToSales', 'evToEbitda', 'pe', 'priceToFcf', 'fcfYield'].map((k) => (
                    <th key={k} className="r">{FIELD_BY_KEY.get(k)!.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.peers.map((p) => (
                  <tr key={String(p.company_id)}>
                    <td><Link className="num font-semibold text-accent" to={`/company/${String(p.symbol)}`}>{String(p.symbol)}</Link></td>
                    <td className="max-w-[200px] truncate">{String(p.name)}</td>
                    {[['market_cap', 'money'], ['revenue_growth_yoy', 'pct'], ['gross_margin', 'pct'], ['ev_to_sales', 'ratio'], ['ev_to_ebitda', 'ratio'], ['pe', 'ratio'], ['price_to_fcf', 'ratio'], ['fcf_yield', 'pct']].map(([c, u]) => (
                      <td key={c} className="r"><Num value={p[c!]} unit={u as 'pct'} /></td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <Unavailable what="Historical valuation multiples" reason="Requires daily price history aligned with each reporting period. Becomes available once price history is imported (FMP) — computed, not estimated." />
    </div>
  );
}

// ---------------------------------------------------------------- dilution

function Dilution({ id, metrics }: { id: number; metrics: MetricRow[] }) {
  const { data } = useQuery({ queryKey: ['financials', id], queryFn: () => api<{ periods: FinancialPeriod[] }>(`/companies/${id}/financials`) });
  const by = new Map(metrics.map((m) => [m.metric_key, m]));
  const fys = (data?.periods ?? []).filter((p) => p.periodType === 'FY').slice(-8);
  const rows = fys.map((p, i) => {
    const prev = fys[i - 1];
    const sh = p.income.sharesDilutedWeighted;
    const rev = p.income.revenue;
    const prevRev = prev?.income.revenue ?? null;
    const prevSh = prev?.income.sharesDilutedWeighted ?? null;
    return {
      label: periodLabel(p),
      shares: sh,
      sharesGrowth: sh !== null && prevSh ? sh / prevSh - 1 : null,
      revGrowth: rev !== null && prevRev && prevRev > 0 ? rev / prevRev - 1 : null,
      revPerShareGrowth: rev !== null && sh && prevRev && prevSh ? rev / sh / (prevRev / prevSh) - 1 : null,
      sbc: p.cashFlow.stockBasedCompensation,
      sbcToRev: safeDiv(p.cashFlow.stockBasedCompensation, rev),
      buybacks: p.cashFlow.shareRepurchase,
      issuance: p.cashFlow.shareIssuance,
    };
  });
  return (
    <div className="flex flex-col gap-3">
      <Panel title="Dilution summary">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {['sharesGrowthYoY', 'sharesGrowth3y', 'sbc', 'sbcToRevenue', 'sbcToOcf'].map((k) => (
            <Stat key={k} label={FIELD_BY_KEY.get(k)?.label ?? k}><MetricCell m={by.get(k)} /></Stat>
          ))}
        </div>
        <p className="mt-3 text-2xs text-muted">
          Revenue growth accrues to the company; shareholders own a shrinking slice when the share count grows. <b>Revenue per share growth</b> ≈ (1 + revenue growth) ÷ (1 + share growth) − 1. A company growing revenue 30% while issuing 10% more shares grows revenue per share about 18%.
        </p>
      </Panel>
      <Suspense fallback={<Loading />}>
        <div className="grid gap-3 lg:grid-cols-2">
          <Panel title="Diluted shares (weighted, fiscal years)">
            <Charts.SeriesBars data={rows} keys={[{ key: 'shares', label: 'Diluted shares' }]} unit="number" />
          </Panel>
          <Panel title="Revenue growth vs revenue-per-share growth">
            <Charts.SeriesLines data={rows} keys={[{ key: 'revGrowth', label: 'Revenue growth' }, { key: 'revPerShareGrowth', label: 'Revenue / share growth' }]} unit="pct" />
          </Panel>
        </div>
      </Suspense>
      <Panel dense title="Share issuance, buybacks and SBC">
        <div className="scroll-thin overflow-auto">
          <table className="dt">
            <thead>
              <tr>
                <th>Fiscal year</th>
                <th className="r">Diluted shares</th>
                <th className="r">Δ shares</th>
                <th className="r">SBC</th>
                <th className="r">SBC / revenue</th>
                <th className="r">Buybacks</th>
                <th className="r">Issuance proceeds</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.label}>
                  <td>{r.label}</td>
                  <td className="r"><Num value={r.shares} unit="number" /></td>
                  <td className="r"><Num value={r.sharesGrowth} unit="pct" signed /></td>
                  <td className="r"><Num value={r.sbc} unit="money" /></td>
                  <td className="r"><Num value={r.sbcToRev} unit="pct" /></td>
                  <td className="r"><Num value={r.buybacks} unit="money" /></td>
                  <td className="r"><Num value={r.issuance} unit="money" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <Unavailable what="Convertible debt" reason="Not tagged consistently in XBRL company facts; requires filing-text extraction (planned)." />
    </div>
  );
}

// ---------------------------------------------------------------- insider

const CATEGORY_LABEL: Record<string, string> = {
  open_market_buy: 'Open-market buy',
  open_market_sell: 'Open-market sell',
  option_exercise: 'Option exercise',
  tax_withholding: 'Tax withholding',
  grant_award: 'Grant / award',
  gift: 'Gift',
  other: 'Other',
};

function Insider({ rows }: { rows: CompanyDetail['insider'] }) {
  if (rows.length === 0) return <Unavailable what="Insider transactions" reason="None imported. Requires a configured insider-data provider (Finnhub, plan-dependent) and a company refresh." />;
  return (
    <Panel dense title="Insider transactions" subtitle="Only open-market buys/sells are discretionary. Sales can be for taxes, diversification or pre-scheduled 10b5-1 plans; purchases are not guarantees.">
      <div className="scroll-thin overflow-auto">
        <table className="dt">
          <thead>
            <tr>
              <th>Date</th>
              <th>Insider</th>
              <th>Position</th>
              <th>Type</th>
              <th>Code</th>
              <th className="r">Shares</th>
              <th className="r">Price</th>
              <th className="r">Value</th>
              <th>Source</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td className="num">{r.transaction_date ?? '—'}</td>
                <td>{r.insider_name}</td>
                <td className="text-muted">{r.position ?? '—'}</td>
                <td>
                  <Badge tone={r.category === 'open_market_buy' ? 'pos' : r.category === 'open_market_sell' ? 'neg' : 'neutral'}>{CATEGORY_LABEL[r.category] ?? r.category}</Badge>
                </td>
                <td className="num text-faint">{r.transaction_code ?? '—'}</td>
                <td className="r"><Num value={r.shares} unit="number" signed /></td>
                <td className="r"><Num value={r.price} unit="money" /></td>
                <td className="r"><Num value={r.value} unit="money" /></td>
                <td className="text-2xs text-faint">{r.provider_id}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------- research tab

function Research({ id }: { id: number }) {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ['research', id],
    queryFn: () => api<{ reports: Array<{ id: number; status: string; model: string; summary: string | null; cost_usd: number | null; requested_at: string; error: string | null }>; usage: { monthSpendUsd: number; monthlyBudgetUsd: number; configured: boolean; model: string } }>(`/research?companyId=${id}`),
    refetchInterval: (q) => (q.state.data?.reports.some((r) => r.status === 'queued' || r.status === 'running') ? 5000 : false),
  });
  const gen = useMutation({ mutationFn: (force: boolean) => api<{ reportId: number; reused: boolean }>('/research', { method: 'POST', json: { companyId: id, force } }), onSuccess: () => qc.invalidateQueries({ queryKey: ['research', id] }) });
  if (!data) return <Loading />;
  return (
    <Panel
      title="AI research reports"
      subtitle={`Model ${data.usage.model} · month spend $${data.usage.monthSpendUsd.toFixed(2)} of $${data.usage.monthlyBudgetUsd.toFixed(2)} budget`}
      actions={
        data.usage.configured ? (
          <>
            <Button variant="primary" disabled={gen.isPending} onClick={() => gen.mutate(false)}>Generate report</Button>
            <Button disabled={gen.isPending} onClick={() => gen.mutate(true)} title="Ignore cached report with identical inputs">Regenerate</Button>
          </>
        ) : null
      }
    >
      {!data.usage.configured && <Unavailable what="Claude API" reason="ANTHROPIC_API_KEY is not configured on the server. Reports cannot be generated." />}
      {gen.error && <ErrorBox error={gen.error} />}
      {gen.data?.reused && <p className="mb-2 text-2xs text-info">Inputs unchanged since the last report — existing report reused (no API cost).</p>}
      {data.reports.length === 0 ? (
        <Empty>No reports yet. Reports use only this company's stored data and cite each source.</Empty>
      ) : (
        <table className="dt">
          <thead>
            <tr>
              <th>Requested</th>
              <th>Status</th>
              <th>Model</th>
              <th>Summary</th>
              <th className="r">Cost</th>
            </tr>
          </thead>
          <tbody>
            {data.reports.map((r) => (
              <tr key={r.id}>
                <td className="num">{r.requested_at.slice(0, 16)}</td>
                <td><Badge tone={r.status === 'done' ? 'pos' : r.status === 'failed' ? 'neg' : 'warn'}>{r.status}</Badge></td>
                <td className="text-2xs text-faint">{r.model}</td>
                <td className="max-w-[420px] truncate">
                  {r.status === 'done' ? <Link to={`/research/${r.id}`} className="text-accent hover:underline">{r.summary || 'Open report'}</Link> : r.error ?? '—'}
                </td>
                <td className="r"><Num value={r.cost_usd} unit="money" /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------- page

export default function Company() {
  const { symbol = '' } = useParams();
  const [tab, setTab] = useState<Tab>('overview');
  const qc = useQueryClient();
  const { data, error } = useQuery({ queryKey: ['company', symbol], queryFn: () => api<CompanyDetail>(`/companies/${encodeURIComponent(symbol)}`) });
  const prices = useQuery({ queryKey: ['prices', data?.company.id], enabled: !!data, queryFn: () => api<{ bars: Array<{ date: string; close: number }> }>(`/companies/${data!.company.id}/prices`) });
  const watchlists = useQuery({ queryKey: ['watchlists'], queryFn: () => api<{ watchlists: Array<{ id: number; name: string }> }>('/watchlists') });
  const refresh = useMutation({ mutationFn: () => api<{ queued: string[] }>(`/companies/${data!.company.id}/refresh`, { method: 'POST' }) });
  const addWl = useMutation({ mutationFn: (wid: number) => api(`/watchlists/${wid}/items/${data!.company.id}`, { method: 'PUT', json: {} }), onSuccess: () => qc.invalidateQueries({ queryKey: ['watchlists'] }) });
  const metrics = useMemo(() => data?.metrics ?? [], [data]);

  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const c = data.company;
  const primary = data.securities.find((s) => s.is_primary) ?? data.securities[0];
  const mcap = metrics.find((m) => m.metric_key === 'marketCap');
  const currency = c.reporting_currency ?? 'USD';
  const order = ['growth', 'quality', 'valuation', 'risk', 'composite'];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate text-lg font-semibold">{c.name}</h1>
            <span className="num rounded-sm bg-panel-2 px-1.5 text-xs font-semibold text-accent">{primary?.symbol}</span>
            {primary?.exchange_code && <Badge>{primary.exchange_code}</Badge>}
            {c.country && <Badge>{c.country}</Badge>}
          </div>
          <div className="mt-0.5 text-2xs text-muted">
            {[c.sector, c.industry ?? c.sic_description].filter(Boolean).join(' · ') || 'Sector/industry not available'}
            {c.cik && (
              <>
                {' · '}
                <a className="hover:underline" href={`https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${c.cik}`} target="_blank" rel="noreferrer">CIK {c.cik}</a>
              </>
            )}
            {c.fiscal_year_end && ` · FY ends ${c.fiscal_year_end.slice(0, 2)}/${c.fiscal_year_end.slice(2)}`}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <Stat label="Price" hint={data.quote ? `${data.quote.provider_id} · ${data.quote.as_of.slice(0, 16).replace('T', ' ')}` : 'no quote'}>
            <Num value={data.quote?.price ?? null} unit="money" currency={data.quote?.currency ?? currency} />{' '}
            {data.quote?.change_pct != null && <Num value={data.quote.change_pct} unit="pct" signed className="text-xs" />}
          </Stat>
          <Stat label="Market cap" hint={mcap?.value == null ? mcap?.reason ?? undefined : 'price × shares outstanding'}>
            <Num value={mcap?.value ?? null} unit="money" currency={currency} reason={mcap?.reason} />
          </Stat>
          <div className="flex flex-col gap-1">
            <div className="flex gap-1">
              <Button size="sm" onClick={() => refresh.mutate()} disabled={refresh.isPending}>{refresh.isSuccess ? 'Refresh queued' : 'Refresh data'}</Button>
              <Select
                value=""
                onChange={(e) => e.target.value && addWl.mutate(Number(e.target.value))}
                className="h-6 text-2xs"
                aria-label="Add to watchlist"
              >
                <option value="">{addWl.isSuccess ? 'Added ✓' : '+ Watchlist'}</option>
                {watchlists.data?.watchlists.map((w) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </Select>
            </div>
            <Freshness at={c.fundamentals_updated_at} label="Fundamentals" />
          </div>
        </div>
      </div>

      <Tabs tabs={TABS} value={tab} onChange={setTab} />

      {tab === 'overview' && (
        <div className="flex flex-col gap-3">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            {order.map((t) => {
              const s = data.scores.find((x) => x.score_type === t);
              return s ? <ScoreCard key={t} s={s} /> : <Unavailable key={t} what={SCORE_LABEL[t]!} reason="Not computed yet" />;
            })}
          </div>
          <div className="grid gap-3 lg:grid-cols-3">
            <Panel title="Price" className="lg:col-span-2" subtitle={prices.data?.bars.length ? `${prices.data.bars.length} daily bars` : undefined}>
              {prices.data && prices.data.bars.length > 0 ? (
                <Suspense fallback={<Loading />}>
                  <Charts.PriceChart bars={prices.data.bars} />
                </Suspense>
              ) : (
                <Unavailable what="Price history" reason="No daily bars imported. Requires a historical-price provider (FMP) and a refresh." />
              )}
            </Panel>
            <Panel title="About">
              {c.description ? <p className="line-clamp-[12] text-xs text-muted">{c.description}</p> : <p className="text-xs text-faint">No business description available from configured providers.</p>}
              {c.website && <a href={String(c.website)} target="_blank" rel="noreferrer" className="mt-2 block text-2xs text-accent">{String(c.website)}</a>}
            </Panel>
          </div>
          <Panel title="Key metrics" subtitle="Hover a value for formula, period and basis. — means unavailable, never zero.">
            <KeyMetrics metrics={metrics} />
          </Panel>
          <Panel title="Growth signals">
            {data.signals.length === 0 ? (
              <Empty>No signals. Signals require at least 8 consecutive quarters of data.</Empty>
            ) : (
              <ul className="divide-y divide-line">
                {data.signals.map((s) => (
                  <li key={s.id} className="py-1.5 text-xs">
                    <div className="flex items-center gap-2">
                      <Badge tone={s.polarity === 'warning' ? 'warn' : 'pos'}>{s.signal_type.replace(/_/g, ' ')}</Badge>
                      <span className="text-2xs text-faint">period {s.period_end} · confidence {(s.confidence * 100).toFixed(0)}%</span>
                    </div>
                    <p className="mt-0.5 text-muted">{s.explanation}</p>
                    <p className="text-2xs text-faint">Source: {s.source}</p>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      )}
      {tab === 'financials' && <Financials id={c.id} currency={currency} />}
      {tab === 'valuation' && <Valuation id={c.id} metrics={metrics} price={data.quote?.price ?? null} />}
      {tab === 'dilution' && <Dilution id={c.id} metrics={metrics} />}
      {tab === 'insider' && <Insider rows={data.insider} />}
      {tab === 'filings' && (
        <div className="grid gap-3 lg:grid-cols-2">
          <Panel dense title="SEC filings">
            {data.filings.length === 0 ? (
              <div className="p-3"><Empty>No filings imported.</Empty></div>
            ) : (
              <table className="dt">
                <thead><tr><th>Filed</th><th>Form</th><th>Period</th><th>Document</th></tr></thead>
                <tbody>
                  {data.filings.map((f) => (
                    <tr key={f.url}>
                      <td className="num">{f.filed_at}</td>
                      <td><Badge>{f.form}</Badge></td>
                      <td className="num text-faint">{f.report_date ?? '—'}</td>
                      <td><a href={f.url} target="_blank" rel="noreferrer" className="text-accent hover:underline">{f.description ?? 'Open'}</a></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>
          <Panel title="News" subtitle="Third-party headlines; not verified by Equity Radar.">
            {data.news.length === 0 ? (
              <Unavailable what="News" reason="No company news imported (requires Finnhub or FMP key and a refresh)." />
            ) : (
              <ul className="divide-y divide-line">
                {data.news.map((n) => (
                  <li key={n.url} className="py-1.5 text-xs">
                    <a href={n.url} target="_blank" rel="noreferrer noopener" className="font-medium hover:text-accent">{n.headline}</a>
                    <div className="text-2xs text-faint">{n.source ?? n.provider_id} · {n.published_at.slice(0, 10)}</div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      )}
      {tab === 'research' && <Research id={c.id} />}
      {tab === 'data' && (
        <div className="grid gap-3 lg:grid-cols-2">
          <Panel dense title="Data quality checks">
            {data.dataQuality.length === 0 ? (
              <div className="p-3"><Empty>No open issues.</Empty></div>
            ) : (
              <table className="dt">
                <thead><tr><th>Severity</th><th>Check</th><th>Field</th><th>Message</th></tr></thead>
                <tbody>
                  {data.dataQuality.map((q, i) => (
                    <tr key={i}>
                      <td><Badge tone={q.severity === 'error' ? 'neg' : q.severity === 'warning' ? 'warn' : 'info'}>{q.severity}</Badge></td>
                      <td className="text-muted">{q.check_type}</td>
                      <td className="num text-faint">{q.field || '—'}</td>
                      <td className="whitespace-normal">{q.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>
          <Panel dense title="Field provenance" subtitle="Which XBRL concept supplied each normalized field.">
            {data.fieldSources.length === 0 ? (
              <div className="p-3"><Empty>No provenance recorded.</Empty></div>
            ) : (
              <table className="dt">
                <thead><tr><th>Field</th><th>Provider</th><th>Source concept</th></tr></thead>
                <tbody>
                  {data.fieldSources.map((f) => (
                    <tr key={f.provider_id + f.field}>
                      <td className="num">{f.field}</td>
                      <td>{f.provider_id}</td>
                      <td className="num text-faint">{f.source_concept}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>
        </div>
      )}
      <p className="text-2xs text-faint">Scores and models describe historical data and stated assumptions. They are not predictions or recommendations.</p>
    </div>
  );
}
