import { Fragment, lazy, Suspense, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FIELD_BY_KEY, fmtDec, fmtPct, safeDiv, VERDICT_DISCLAIMER, type FinancialPeriod, type DcfResult, type ScenarioSet } from '@equity-radar/core';
import { api } from '../lib/api';
import type { CompanyDetail, MetricRow, ScoreRow } from '../lib/types';
import { SIGNAL_PL, STATUS_PL } from '../lib/labels';
import { Badge, Button, cx, Empty, ErrorBox, Freshness, Input, Loading, Num, Panel, ScoreBar, Select, Stat, Tabs, Unavailable, VerdictBadge } from '../components/ui';

const Charts = {
  SeriesBars: lazy(() => import('../components/charts').then((m) => ({ default: m.SeriesBars }))),
  SeriesLines: lazy(() => import('../components/charts').then((m) => ({ default: m.SeriesLines }))),
  BarsWithLine: lazy(() => import('../components/charts').then((m) => ({ default: m.BarsWithLine }))),
  PriceChart: lazy(() => import('../components/charts').then((m) => ({ default: m.PriceChart }))),
};

type Tab = 'overview' | 'financials' | 'valuation' | 'dilution' | 'insider' | 'filings' | 'research' | 'data';
const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'overview', label: 'Przegląd' },
  { id: 'financials', label: 'Sprawozdania' },
  { id: 'valuation', label: 'Laboratorium wyceny' },
  { id: 'dilution', label: 'Rozwodnienie i SBC' },
  { id: 'insider', label: 'Insiderzy' },
  { id: 'filings', label: 'Raporty i wiadomości' },
  { id: 'research', label: 'Analiza AI' },
  { id: 'data', label: 'Jakość danych' },
];

const SCORE_LABEL: Record<string, string> = { quality: 'Jakość', growth: 'Wzrost', valuation: 'Wycena', risk: 'Ryzyko', composite: 'Priorytet analizy' };

const ORIGIN_PL: Record<string, string> = { reported: 'raportowane', derived: 'wyliczone z raportu', calculated: 'obliczone', estimate: 'szacunek', unavailable: 'niedostępne' };

function MetricCell({ m }: { m?: MetricRow }) {
  const f = m ? FIELD_BY_KEY.get(m.metric_key) : undefined;
  if (!m) return <span className="text-faint">—</span>;
  return <Num value={m.value} unit={f?.unit ?? 'ratio'} reason={m.reason} title={`${m.method}${m.period_end ? ` · okres do ${m.period_end}` : ''} · ${ORIGIN_PL[m.origin] ?? m.origin}`} signed={f?.group === 'Growth' || m.metric_key.endsWith('ChangeYoY')} />;
}

function KeyMetrics({ metrics }: { metrics: MetricRow[] }) {
  const by = new Map(metrics.map((m) => [m.metric_key, m]));
  const groups: Array<[string, string[]]> = [
    ['Wzrost', ['revenueGrowthYoY', 'revenueGrowthQoQYoY', 'revenueCagr3y', 'epsGrowthYoY', 'grossProfitGrowthYoY', 'fcfGrowthYoY']],
    ['Rentowność', ['grossMargin', 'operatingMargin', 'netMargin', 'fcfMargin', 'roic', 'roe']],
    ['Kondycja finansowa', ['cash', 'totalDebt', 'netDebt', 'netDebtToEbitda', 'currentRatio', 'interestCoverage']],
    ['Wycena', ['pe', 'peg', 'priceToSales', 'evToSales', 'evToEbitda', 'fcfYield']],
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

const CONFIDENCE_PL: Record<string, string> = { high: 'wysoka', medium: 'średnia', low: 'niska', insufficient: 'za mało danych' };

function ScoreCard({ s }: { s: ScoreRow }) {
  const [open, setOpen] = useState(false);
  const risk = s.score_type === 'risk';
  return (
    <div className="rounded border border-line p-2">
      <div className="flex items-center justify-between">
        <span className="text-2xs font-semibold uppercase tracking-wide text-muted">{SCORE_LABEL[s.score_type]}</span>
        <Badge tone={s.confidence === 'high' ? 'pos' : s.confidence === 'insufficient' ? 'neg' : 'warn'} title={`Pokrycie danymi ${(s.coverage * 100).toFixed(0)}%`}>
          {CONFIDENCE_PL[s.confidence] ?? s.confidence}
        </Badge>
      </div>
      <div className="mt-1 flex items-baseline gap-2">
        <span className="num text-xl font-semibold">{s.value === null ? '—' : s.value.toFixed(0)}</span>
        <span className="text-2xs text-faint">/100 · {(s.coverage * 100).toFixed(0)}% danych</span>
      </div>
      <div className="mt-0.5 text-2xs text-faint">{s.breakdown.direction}</div>
      <button className="mt-1 text-2xs text-accent" onClick={() => setOpen((o) => !o)}>
        {open ? 'Ukryj' : 'Pokaż'} obliczenia
      </button>
      {open && (
        <div className="mt-2 space-y-2 text-2xs">
          <p className="text-muted">{s.breakdown.explanation}</p>
          {s.breakdown.categories.map((c) => (
            <div key={c.key}>
              <div className="flex justify-between font-medium">
                <span>
                  {c.label} <span className="text-faint">(waga {c.weight})</span>
                </span>
                <ScoreBar value={c.score} risk={risk} />
              </div>
              {c.rules.map((r) => (
                <div key={r.input} className="flex justify-between pl-2 text-faint">
                  <span>{r.label}</span>
                  <span className="num">
                    {r.value === null ? 'brak' : fmtDec(r.value, Math.abs(r.value) < 5 ? 3 : 1)} → {r.points === null ? '—' : r.points.toFixed(0)}
                  </span>
                </div>
              ))}
            </div>
          ))}
          <div className="text-faint">
            Model {s.model_id} wersja {s.model_version}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- financials

const LINE_ITEMS: Array<{ section: string; items: Array<[string, (p: FinancialPeriod) => number | null, 'money' | 'pct' | 'number', string?]> }> = [
  {
    section: 'Rachunek zysków i strat',
    items: [
      ['Przychody', (p) => p.income.revenue, 'money', 'income.revenue'],
      ['Koszt sprzedaży', (p) => p.income.costOfRevenue, 'money', 'income.costOfRevenue'],
      ['Zysk brutto', (p) => p.income.grossProfit, 'money', 'income.grossProfit'],
      ['Koszty operacyjne', (p) => p.income.operatingExpenses, 'money', 'income.operatingExpenses'],
      ['Zysk operacyjny', (p) => p.income.operatingIncome, 'money', 'income.operatingIncome'],
      ['Zysk netto', (p) => p.income.netIncome, 'money', 'income.netIncome'],
      ['EPS (rozwodniony)', (p) => p.income.epsDiluted, 'number', 'income.epsDiluted'],
      ['Marża brutto', (p) => safeDiv(p.income.grossProfit, p.income.revenue), 'pct'],
      ['Marża operacyjna', (p) => safeDiv(p.income.operatingIncome, p.income.revenue), 'pct'],
    ],
  },
  {
    section: 'Bilans',
    items: [
      ['Gotówka i ekwiwalenty', (p) => p.balance.cashAndEquivalents, 'money'],
      ['Inwestycje krótkoterminowe', (p) => p.balance.shortTermInvestments, 'money'],
      ['Aktywa razem', (p) => p.balance.totalAssets, 'money'],
      ['Zobowiązania razem', (p) => p.balance.totalLiabilities, 'money', 'totalLiabilities'],
      ['Zadłużenie', (p) => p.balance.totalDebt, 'money', 'totalDebt'],
      ['Kapitał własny', (p) => p.balance.shareholdersEquity, 'money'],
    ],
  },
  {
    section: 'Przepływy pieniężne',
    items: [
      ['Przepływy operacyjne', (p) => p.cashFlow.operatingCashFlow, 'money', 'cashFlow.operatingCashFlow'],
      ['Nakłady inwestycyjne (capex)', (p) => p.cashFlow.capitalExpenditure, 'money', 'cashFlow.capitalExpenditure'],
      ['Wolne przepływy (FCF)', (p) => (p.cashFlow.operatingCashFlow !== null && p.cashFlow.capitalExpenditure !== null ? p.cashFlow.operatingCashFlow - p.cashFlow.capitalExpenditure : null), 'money', 'cashFlow.'],
      ['Wynagrodzenia w akcjach (SBC)', (p) => p.cashFlow.stockBasedCompensation, 'money', 'cashFlow.stockBasedCompensation'],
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
  if (periods.length === 0) return <Empty title="Brak zaimportowanych sprawozdań">Odśwież dane spółki przyciskiem w nagłówku albo zaimportuj fundamenty w zakładce Źródła danych.</Empty>;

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
          <option value="FY">Roczne (lata obrotowe)</option>
          <option value="Q">Kwartalne (kwartały obrotowe)</option>
        </Select>
        <Select value={years} onChange={(e) => setYears(Number(e.target.value))}>
          <option value={3}>3 lata</option>
          <option value={5}>5 lat</option>
          <option value={10}>10 lat</option>
        </Select>
        <Select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
          <option value="value">Wartości</option>
          <option value="yoy">Zmiana r/r %</option>
          <option value="seq">Zmiana kw/kw %</option>
        </Select>
        <span className="text-2xs text-faint">
          Źródło: {data.provider.toUpperCase()} · {currency} · Okresy obrotowe raportowane przez spółkę (nie kalendarzowe). Kursywa = wartość wyliczona (np. Q4 = rok − 9 mies.).
          {all.length < (freq === 'FY' ? years : years * 4) && ` Dostępnych okresów: ${all.length}.`}
        </span>
      </div>
      <Suspense fallback={<Loading />}>
        <div className="grid gap-3 lg:grid-cols-2">
          <Panel title="Przychody i marża brutto">
            <Charts.BarsWithLine data={chartData} bar={{ key: 'revenue', label: 'Przychody', unit: 'money' }} line={{ key: 'grossMargin', label: 'Marża brutto', unit: 'pct' }} />
          </Panel>
          <Panel title="Zysk netto i wolne przepływy">
            <Charts.SeriesBars data={chartData} keys={[{ key: 'netIncome', label: 'Zysk netto' }, { key: 'fcf', label: 'Wolne przepływy' }]} unit="money" />
          </Panel>
        </div>
      </Suspense>
      <Panel dense title="Sprawozdania">
        <div className="scroll-thin overflow-auto">
          <table className="dt">
            <thead>
              <tr>
                <th>Pozycja</th>
                {periods.map((p) => (
                  <th key={p.periodEnd} className="r" title={`${p.periodStart ?? '?'} → ${p.periodEnd}${p.form ? ` · ${p.form}` : ''}${p.accession ? ` · ${p.accession}` : ''}${p.restated ? ' · skorygowane' : ''}`}>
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

const SCENARIO_PL = { bear: 'Pesymistyczny', base: 'Bazowy', bull: 'Optymistyczny' } as const;

function Valuation({ id, metrics, price }: { id: number; metrics: MetricRow[]; price: number | null }) {
  const { data, error } = useQuery({ queryKey: ['valuation', id], queryFn: () => api<ValuationResp>(`/companies/${id}/valuation`) });
  const [custom, setCustom] = useState<Record<string, string> | null>(null);
  const run = useMutation({ mutationFn: (a: Record<string, number>) => api<DcfResult>('/dcf', { method: 'POST', json: a }) });
  const by = new Map(metrics.map((m) => [m.metric_key, m]));
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const base = data.scenarios.base;
  const fields: Array<[string, string, number]> = [
    ['growthStart', 'Wzrost przychodów, rok 1 (%)', 100],
    ['growthEnd', 'Wzrost przychodów, ostatni rok (%)', 100],
    ['fcfMarginStart', 'Marża FCF, rok 1 (%)', 100],
    ['fcfMarginEnd', 'Marża FCF, ostatni rok (%)', 100],
    ['discountRate', 'Stopa dyskontowa (%)', 100],
    ['terminalGrowth', 'Wzrost rezydualny (%)', 100],
    ['horizonYears', 'Horyzont prognozy (lata)', 1],
  ];
  const form = custom ?? (base ? Object.fromEntries(fields.map(([k, , f]) => [k, String(+((base as unknown as Record<string, number>)[k]! * f).toFixed(2)).replace('.', ',')])) : null);
  return (
    <div className="flex flex-col gap-3">
      <Panel title="Bieżące mnożniki" subtitle="Dane historyczne; prognozy analityków nie są dostępne w skonfigurowanych darmowych źródłach.">
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
          {['pe', 'peg', 'evToSales', 'evToEbitda', 'priceToFcf', 'fcfYield'].map((k) => (
            <Stat key={k} label={FIELD_BY_KEY.get(k)?.label ?? k}>
              <MetricCell m={by.get(k)} />
            </Stat>
          ))}
        </div>
        <div className="mt-2">
          <Unavailable what="Prognozowane C/Z" reason="Wymaga szacunków analityków. Nie pokazujemy zamiast przybliżać." />
        </div>
      </Panel>

      <Panel title="Scenariusze DCF" subtitle={data.disclaimer}>
        {!data.scenarios.available ? (
          <Unavailable what="DCF" reason={data.scenarios.reason ?? 'Za mało danych wejściowych'} />
        ) : (
          <>
            <table className="dt mb-3">
              <thead>
                <tr>
                  <th>Scenariusz</th>
                  <th className="r">Wzrost rok 1 → N</th>
                  <th className="r">Marża FCF rok 1 → N</th>
                  <th className="r">Dyskonto</th>
                  <th className="r">Wzrost rezyd.</th>
                  <th className="r">Wartość / akcję</th>
                  <th className="r">vs cena</th>
                  <th>Ostrzeżenia</th>
                </tr>
              </thead>
              <tbody>
                {(['bear', 'base', 'bull'] as const).map((k) => {
                  const a = data.scenarios[k]!;
                  const r = data.results[k];
                  const ok = r && !('error' in r);
                  return (
                    <tr key={k}>
                      <td className="font-medium">{SCENARIO_PL[k]}</td>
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
                <div className="mb-2 text-2xs font-semibold uppercase tracking-wide text-muted">Własne założenia (start od scenariusza bazowego)</div>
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
                      for (const [k, , f] of fields) a[k] = Number(String(form[k]).replace(',', '.')) / f;
                      run.mutate(a);
                    }}
                  >
                    Przelicz
                  </Button>
                </div>
                {run.error && <div className="mt-2"><ErrorBox error={run.error} /></div>}
                {run.data && (
                  <div className="mt-2 flex flex-wrap gap-4 text-xs">
                    <Stat label="Wartość / akcję"><Num value={run.data.valuePerShare} unit="money" /></Stat>
                    <Stat label="Wartość przedsiębiorstwa (EV)"><Num value={run.data.enterpriseValue} unit="money" /></Stat>
                    <Stat label="Udział wartości rezydualnej w EV"><Num value={run.data.terminalShareOfValue} unit="pct" /></Stat>
                    {run.data.warnings.length > 0 && <div className="text-2xs text-warn">{run.data.warnings.join(' ')}</div>}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </Panel>

      <Panel dense title="Konkurencja z branży" subtitle="Ta sama klasyfikacja branżowa wśród zaimportowanych spółek, najbliższe pod względem kapitalizacji.">
        {data.peers.length === 0 ? (
          <div className="p-3">
            <Empty>Brak jeszcze spółek z tej samej branży z wyliczonymi wskaźnikami.</Empty>
          </div>
        ) : (
          <div className="scroll-thin overflow-auto">
            <table className="dt">
              <thead>
                <tr>
                  <th>Ticker</th>
                  <th>Nazwa</th>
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
      <Unavailable what="Historyczne mnożniki wyceny" reason="Wymagają dziennych notowań dopasowanych do okresów sprawozdawczych. Pojawią się po zaimportowaniu historii cen (FMP) — będą obliczone, nie szacowane." />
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
      <Panel title="Podsumowanie rozwodnienia">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {['sharesGrowthYoY', 'sharesGrowth3y', 'sbc', 'sbcToRevenue', 'sbcToOcf'].map((k) => (
            <Stat key={k} label={FIELD_BY_KEY.get(k)?.label ?? k}><MetricCell m={by.get(k)} /></Stat>
          ))}
        </div>
        <p className="mt-3 text-2xs text-muted">
          Wzrost przychodów dotyczy całej spółki; gdy liczba akcji rośnie, akcjonariusz ma coraz mniejszy kawałek. <b>Wzrost przychodów na akcję</b> ≈ (1 + wzrost przychodów) ÷ (1 + wzrost liczby akcji) − 1. Spółka, której przychody rosną o 30% przy 10% nowych akcji, zwiększa przychody na akcję o ok. 18%.
        </p>
      </Panel>
      <Suspense fallback={<Loading />}>
        <div className="grid gap-3 lg:grid-cols-2">
          <Panel title="Rozwodniona liczba akcji (średnia ważona, lata obrotowe)">
            <Charts.SeriesBars data={rows} keys={[{ key: 'shares', label: 'Liczba akcji (rozwodniona)' }]} unit="number" />
          </Panel>
          <Panel title="Wzrost przychodów a wzrost przychodów na akcję">
            <Charts.SeriesLines data={rows} keys={[{ key: 'revGrowth', label: 'Wzrost przychodów' }, { key: 'revPerShareGrowth', label: 'Wzrost przychodów na akcję' }]} unit="pct" />
          </Panel>
        </div>
      </Suspense>
      <Panel dense title="Emisje, skup akcji i SBC">
        <div className="scroll-thin overflow-auto">
          <table className="dt">
            <thead>
              <tr>
                <th>Rok obrotowy</th>
                <th className="r">Liczba akcji (rozw.)</th>
                <th className="r">Zmiana liczby akcji</th>
                <th className="r">SBC</th>
                <th className="r">SBC / przychody</th>
                <th className="r">Skup akcji</th>
                <th className="r">Wpływy z emisji</th>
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
      <Unavailable what="Dług zamienny" reason="Nie jest spójnie oznaczany w danych XBRL; wymaga analizy treści raportów (planowane)." />
    </div>
  );
}

// ---------------------------------------------------------------- insider

const CATEGORY_LABEL: Record<string, string> = {
  open_market_buy: 'Zakup na rynku',
  open_market_sell: 'Sprzedaż na rynku',
  option_exercise: 'Wykonanie opcji',
  tax_withholding: 'Potrącenie podatku',
  grant_award: 'Przydział / nagroda',
  gift: 'Darowizna',
  other: 'Inne',
};

function Insider({ rows }: { rows: CompanyDetail['insider'] }) {
  if (rows.length === 0) return <Unavailable what="Transakcje insiderów" reason="Brak zaimportowanych danych. Wymaga skonfigurowanego dostawcy (Finnhub, zależnie od planu) i odświeżenia spółki." />;
  return (
    <Panel dense title="Transakcje insiderów" subtitle="Tylko zakupy i sprzedaże na rynku są decyzjami insiderów. Sprzedaż może wynikać z podatków, dywersyfikacji lub wcześniej zaplanowanych programów 10b5-1; zakup niczego nie gwarantuje.">
      <div className="scroll-thin overflow-auto">
        <table className="dt">
          <thead>
            <tr>
              <th>Data</th>
              <th>Insider</th>
              <th>Stanowisko</th>
              <th>Rodzaj</th>
              <th>Kod</th>
              <th className="r">Akcje</th>
              <th className="r">Cena</th>
              <th className="r">Wartość</th>
              <th>Źródło</th>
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
      title="Raporty analityczne AI"
      subtitle={`Model ${data.usage.model} · wydatki w tym miesiącu ${fmtDec(data.usage.monthSpendUsd)} z ${fmtDec(data.usage.monthlyBudgetUsd)} USD budżetu`}
      actions={
        data.usage.configured ? (
          <>
            <Button variant="primary" disabled={gen.isPending} onClick={() => gen.mutate(false)}>Wygeneruj raport</Button>
            <Button disabled={gen.isPending} onClick={() => gen.mutate(true)} title="Pomiń zapisany raport o identycznych danych wejściowych">Wygeneruj ponownie</Button>
          </>
        ) : null
      }
    >
      {!data.usage.configured && <Unavailable what="Claude API" reason="ANTHROPIC_API_KEY nie jest skonfigurowany na serwerze. Nie można generować raportów." />}
      {gen.error && <ErrorBox error={gen.error} />}
      {gen.data?.reused && <p className="mb-2 text-2xs text-info">Dane wejściowe się nie zmieniły — użyto istniejącego raportu (bez kosztu API).</p>}
      {data.reports.length === 0 ? (
        <Empty>Brak raportów. Raport korzysta wyłącznie z zapisanych danych spółki i podaje źródło każdej informacji.</Empty>
      ) : (
        <table className="dt">
          <thead>
            <tr>
              <th>Zlecono</th>
              <th>Status</th>
              <th>Model</th>
              <th>Podsumowanie</th>
              <th className="r">Koszt</th>
            </tr>
          </thead>
          <tbody>
            {data.reports.map((r) => (
              <tr key={r.id}>
                <td className="num">{r.requested_at.slice(0, 16)}</td>
                <td><Badge tone={r.status === 'done' ? 'pos' : r.status === 'failed' ? 'neg' : 'warn'}>{STATUS_PL[r.status] ?? r.status}</Badge></td>
                <td className="text-2xs text-faint">{r.model}</td>
                <td className="max-w-[420px] truncate">
                  {r.status === 'done' ? <Link to={`/research/${r.id}`} className="text-accent hover:underline">{r.summary || 'Otwórz raport'}</Link> : r.error ?? '—'}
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

const SEVERITY_PL: Record<string, string> = { error: 'błąd', warning: 'ostrzeżenie', info: 'informacja' };
const CHECK_PL: Record<string, string> = { duplicate: 'duplikat', implausible: 'nieprawdopodobne', restated: 'korekta', derived: 'wyliczone', missing: 'brak', shares: 'liczba akcji', currency: 'waluta', provider_conflict: 'rozbieżność dostawców', stale: 'nieaktualne', unit: 'jednostka', period: 'okres' };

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
            {[c.sector, c.industry ?? c.sic_description].filter(Boolean).join(' · ') || 'Brak danych o sektorze i branży'}
            {c.cik && (
              <>
                {' · '}
                <a className="hover:underline" href={`https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${c.cik}`} target="_blank" rel="noreferrer">CIK {c.cik}</a>
              </>
            )}
            {c.fiscal_year_end && ` · rok obrotowy kończy się ${c.fiscal_year_end.slice(2)}.${c.fiscal_year_end.slice(0, 2)}`}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <Stat label="Cena" hint={data.quote ? `${data.quote.provider_id} · ${data.quote.as_of.slice(0, 16).replace('T', ' ')}` : 'brak notowania'}>
            <Num value={data.quote?.price ?? null} unit="money" currency={data.quote?.currency ?? currency} />{' '}
            {data.quote?.change_pct != null && <Num value={data.quote.change_pct} unit="pct" signed className="text-xs" />}
          </Stat>
          <Stat label="Kapitalizacja" hint={mcap?.value == null ? mcap?.reason ?? undefined : 'cena × liczba akcji'}>
            <Num value={mcap?.value ?? null} unit="money" currency={currency} reason={mcap?.reason} />
          </Stat>
          <div className="flex flex-col gap-1">
            <div className="flex gap-1">
              <Button size="sm" onClick={() => refresh.mutate()} disabled={refresh.isPending}>{refresh.isSuccess ? 'Odświeżanie w kolejce' : 'Odśwież dane'}</Button>
              <Select
                value=""
                onChange={(e) => e.target.value && addWl.mutate(Number(e.target.value))}
                className="h-6 text-2xs"
                aria-label="Dodaj do obserwowanych"
              >
                <option value="">{addWl.isSuccess ? 'Dodano ✓' : '+ Obserwowane'}</option>
                {watchlists.data?.watchlists.map((w) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </Select>
            </div>
            <Freshness at={c.fundamentals_updated_at} label="Fundamenty" />
          </div>
        </div>
      </div>

      <VerdictPanel verdict={data.verdict} />
      <Tabs tabs={TABS} value={tab} onChange={setTab} />

      {tab === 'overview' && (
        <div className="flex flex-col gap-3">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            {order.map((t) => {
              const s = data.scores.find((x) => x.score_type === t);
              return s ? <ScoreCard key={t} s={s} /> : <Unavailable key={t} what={SCORE_LABEL[t]!} reason="Jeszcze nie obliczono" />;
            })}
          </div>
          <div className="grid gap-3 lg:grid-cols-3">
            <Panel title="Kurs" className="lg:col-span-2" subtitle={prices.data?.bars.length ? `${prices.data.bars.length} notowań dziennych` : undefined}>
              {prices.data && prices.data.bars.length > 0 ? (
                <Suspense fallback={<Loading />}>
                  <Charts.PriceChart bars={prices.data.bars} />
                </Suspense>
              ) : (
                <Unavailable what="Historia kursu" reason="Brak zaimportowanych notowań dziennych. Wymaga dostawcy historii cen (FMP) i odświeżenia." />
              )}
            </Panel>
            <Panel title="O spółce">
              {c.description ? <p className="line-clamp-[12] text-xs text-muted">{c.description}</p> : <p className="text-xs text-faint">Skonfigurowane źródła nie podają opisu działalności.</p>}
              {c.website && <a href={String(c.website)} target="_blank" rel="noreferrer" className="mt-2 block text-2xs text-accent">{String(c.website)}</a>}
            </Panel>
          </div>
          <Panel title="Kluczowe wskaźniki" subtitle="Najedź na wartość, aby zobaczyć wzór, okres i podstawę. — oznacza brak danych, nigdy zero.">
            <KeyMetrics metrics={metrics} />
          </Panel>
          <Panel title="Sygnały wzrostu">
            {data.signals.length === 0 ? (
              <Empty>Brak sygnałów. Sygnały wymagają co najmniej 8 kolejnych kwartałów danych.</Empty>
            ) : (
              <ul className="divide-y divide-line">
                {data.signals.map((s) => (
                  <li key={s.id} className="py-1.5 text-xs">
                    <div className="flex items-center gap-2">
                      <Badge tone={s.polarity === 'warning' ? 'warn' : 'pos'}>{SIGNAL_PL[s.signal_type] ?? s.signal_type}</Badge>
                      <span className="text-2xs text-faint">okres {s.period_end} · pewność {(s.confidence * 100).toFixed(0)}%</span>
                    </div>
                    <p className="mt-0.5 text-muted">{s.explanation}</p>
                    <p className="text-2xs text-faint">Źródło: {s.source}</p>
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
          <Panel dense title="Raporty SEC">
            {data.filings.length === 0 ? (
              <div className="p-3"><Empty>Brak zaimportowanych raportów.</Empty></div>
            ) : (
              <table className="dt">
                <thead><tr><th>Złożono</th><th>Formularz</th><th>Okres</th><th>Dokument</th></tr></thead>
                <tbody>
                  {data.filings.map((f) => (
                    <tr key={f.url}>
                      <td className="num">{f.filed_at}</td>
                      <td><Badge>{f.form}</Badge></td>
                      <td className="num text-faint">{f.report_date ?? '—'}</td>
                      <td><a href={f.url} target="_blank" rel="noreferrer" className="text-accent hover:underline">{f.description ?? 'Otwórz'}</a></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>
          <Panel title="Wiadomości" subtitle="Nagłówki z zewnętrznych źródeł; Equity Radar ich nie weryfikuje.">
            {data.news.length === 0 ? (
              <Unavailable what="Wiadomości" reason="Brak zaimportowanych wiadomości (wymaga klucza Finnhub lub FMP i odświeżenia)." />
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
          <Panel dense title="Kontrole jakości danych">
            {data.dataQuality.length === 0 ? (
              <div className="p-3"><Empty>Brak otwartych problemów.</Empty></div>
            ) : (
              <table className="dt">
                <thead><tr><th>Waga</th><th>Kontrola</th><th>Pole</th><th>Opis</th></tr></thead>
                <tbody>
                  {data.dataQuality.map((q, i) => (
                    <tr key={i}>
                      <td><Badge tone={q.severity === 'error' ? 'neg' : q.severity === 'warning' ? 'warn' : 'info'}>{SEVERITY_PL[q.severity] ?? q.severity}</Badge></td>
                      <td className="text-muted">{CHECK_PL[q.check_type] ?? q.check_type}</td>
                      <td className="num text-faint">{q.field || '—'}</td>
                      <td className="whitespace-normal">{q.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>
          <Panel dense title="Pochodzenie danych" subtitle="Z którego pojęcia XBRL pochodzi każde znormalizowane pole.">
            {data.fieldSources.length === 0 ? (
              <div className="p-3"><Empty>Brak zapisanych informacji o pochodzeniu.</Empty></div>
            ) : (
              <table className="dt">
                <thead><tr><th>Pole</th><th>Dostawca</th><th>Pojęcie źródłowe</th></tr></thead>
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
      <p className="text-2xs text-faint">Oceny i modele opisują dane historyczne oraz podane założenia. Nie są prognozami ani rekomendacjami.</p>
    </div>
  );
}

function VerdictPanel({ verdict }: { verdict: CompanyDetail['verdict'] }) {
  if (!verdict) return null;
  return (
    <Panel dense title={<span className="flex items-center gap-2">Sygnał <VerdictBadge code={verdict.code} /></span>} subtitle={VERDICT_DISCLAIMER}>
      <div className="grid gap-2 text-xs sm:grid-cols-2">
        {verdict.reasons.length > 0 && (
          <div>
            <div className="mb-1 text-2xs uppercase tracking-wide text-muted">{verdict.code === 'avoid' ? 'Dlaczego unikać' : 'Za'}</div>
            <ul className="list-disc space-y-0.5 pl-4">{verdict.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
          </div>
        )}
        {verdict.notes.length > 0 && (
          <div>
            <div className="mb-1 text-2xs uppercase tracking-wide text-muted">{verdict.code === null ? 'Czego brakuje' : verdict.code === 'strong_nv' || verdict.code === 'watch_nv' ? 'Czego brakuje do pełnej oceny' : 'Czego brakuje do KUPUJ'}</div>
            <ul className="list-disc space-y-0.5 pl-4">{verdict.notes.map((r) => <li key={r}>{r}</li>)}</ul>
          </div>
        )}
      </div>
    </Panel>
  );
}
