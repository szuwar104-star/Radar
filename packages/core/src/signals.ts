import { isNum, safeDiv } from './math';
import { quarterlyYoY, quarters, ttmAt } from './periods';
import { freeCashFlow } from './metrics';
import type { FinancialPeriod, Num } from './types';

export type SignalType =
  | 'revenue_acceleration'
  | 'earnings_acceleration'
  | 'gross_margin_expansion'
  | 'operating_margin_expansion'
  | 'fcf_turned_positive'
  | 'became_profitable'
  | 'high_dilution'
  | 'capex_increase';

export interface GrowthSignal {
  signalType: SignalType;
  /** Polarity for display; dilution is a warning, not a growth signal. */
  polarity: 'positive' | 'warning';
  metric: string;
  periodEnd: string;
  previousValue: number;
  currentValue: number;
  explanation: string;
  /** 0–1; reflects how many periods back the evidence goes and whether derived (Q4) values were used. */
  confidence: number;
  source: string; // provider + accession list
}

export interface SignalThresholds {
  accelerationPp: number; // minimum increase in YoY growth (fraction) e.g. 0.05 = 5pp
  marginExpansionPp: number;
  dilutionYoY: number;
  capexIncrease: number;
  minRevenue: number; // ignore tiny companies' noise (in reporting currency)
}

export const DEFAULT_THRESHOLDS: SignalThresholds = {
  accelerationPp: 0.05,
  marginExpansionPp: 0.02,
  dilutionYoY: 0.05,
  capexIncrease: 0.3,
  minRevenue: 10_000_000,
};

const fmtPct = (x: number) => `${(x * 100).toFixed(1)}%`;

/**
 * Detect growth signals from quarterly data. Requires at least 8 quarters for
 * YoY-based signals. Returns an empty list (never a guess) if data is insufficient.
 */
export function detectSignals(periods: FinancialPeriod[], t: SignalThresholds = DEFAULT_THRESHOLDS): GrowthSignal[] {
  const qs = quarters(periods);
  const out: GrowthSignal[] = [];
  if (qs.length < 5) return out;
  const last = qs[qs.length - 1]!;
  const provider = last.provider;
  const derivedPenalty = (ps: FinancialPeriod[]) => (ps.some((p) => p.derivedFields.length > 0) ? 0.15 : 0);
  const source = (ps: FinancialPeriod[]) => `${provider}: ${ps.map((p) => p.accession ?? p.periodEnd).join(', ')}`;
  if (!isNum(last.income.revenue) || last.income.revenue < t.minRevenue) return out;

  // 1. Revenue acceleration: latest YoY growth vs average of previous two, and rising sequentially.
  const revYoY = quarterlyYoY(qs, (p) => p.income.revenue);
  const r = revYoY.slice(-3).map((x) => x.value);
  if (r.length === 3 && r.every(isNum)) {
    const [a, b, c] = r as [number, number, number];
    const prevAvg = (a + b) / 2;
    if (c - prevAvg >= t.accelerationPp && c > b) {
      const used = qs.slice(-7);
      out.push({
        signalType: 'revenue_acceleration',
        polarity: 'positive',
        metric: 'Revenue growth YoY (quarterly)',
        periodEnd: last.periodEnd,
        previousValue: prevAvg,
        currentValue: c,
        explanation: `Year-over-year revenue growth rose to ${fmtPct(c)} in the quarter ending ${last.periodEnd}, from an average of ${fmtPct(prevAvg)} over the two prior quarters (${fmtPct(a)}, ${fmtPct(b)}).`,
        confidence: Math.max(0.4, 0.9 - derivedPenalty(used)),
        source: source(used),
      });
    }
  }

  // 2. Earnings acceleration (operating income YoY, positive bases only)
  const oiYoY = quarterlyYoY(qs, (p) => p.income.operatingIncome);
  const o = oiYoY.slice(-3).map((x) => x.value);
  if (o.length === 3 && o.every(isNum)) {
    const [a, b, c] = o as [number, number, number];
    const prevAvg = (a + b) / 2;
    if (c - prevAvg >= t.accelerationPp * 2 && c > b && c > 0) {
      const used = qs.slice(-7);
      out.push({
        signalType: 'earnings_acceleration',
        polarity: 'positive',
        metric: 'Operating income growth YoY (quarterly)',
        periodEnd: last.periodEnd,
        previousValue: prevAvg,
        currentValue: c,
        explanation: `Operating income growth accelerated to ${fmtPct(c)} YoY from an average of ${fmtPct(prevAvg)} in the two prior quarters.`,
        confidence: Math.max(0.4, 0.85 - derivedPenalty(used)),
        source: source(used),
      });
    }
  }

  // TTM-based signals need TTM now and TTM a year ago.
  const nowIdx = qs.length - 1;
  const ttmNow = ttmAt(qs, nowIdx);
  const ttmPrev = nowIdx >= 4 ? ttmAt(qs, nowIdx - 4) : null;
  if (ttmNow && ttmPrev) {
    const used = qs.slice(-8);
    const conf = Math.max(0.4, 0.9 - derivedPenalty(used));
    const margin = (n: Num, d: Num) => safeDiv(n, d);

    const gmNow = margin(ttmNow.income.grossProfit, ttmNow.income.revenue);
    const gmPrev = margin(ttmPrev.income.grossProfit, ttmPrev.income.revenue);
    if (isNum(gmNow) && isNum(gmPrev) && gmNow - gmPrev >= t.marginExpansionPp) {
      out.push({
        signalType: 'gross_margin_expansion',
        polarity: 'positive',
        metric: 'Gross margin (TTM)',
        periodEnd: ttmNow.periodEnd,
        previousValue: gmPrev,
        currentValue: gmNow,
        explanation: `TTM gross margin expanded by ${((gmNow - gmPrev) * 100).toFixed(1)} percentage points to ${fmtPct(gmNow)} versus one year earlier.`,
        confidence: conf,
        source: source(used),
      });
    }

    const omNow = margin(ttmNow.income.operatingIncome, ttmNow.income.revenue);
    const omPrev = margin(ttmPrev.income.operatingIncome, ttmPrev.income.revenue);
    if (isNum(omNow) && isNum(omPrev) && omNow - omPrev >= t.marginExpansionPp) {
      out.push({
        signalType: 'operating_margin_expansion',
        polarity: 'positive',
        metric: 'Operating margin (TTM)',
        periodEnd: ttmNow.periodEnd,
        previousValue: omPrev,
        currentValue: omNow,
        explanation: `TTM operating margin improved by ${((omNow - omPrev) * 100).toFixed(1)} percentage points to ${fmtPct(omNow)}.`,
        confidence: conf,
        source: source(used),
      });
    }

    const fcfNow = freeCashFlow(ttmNow);
    const fcfPrev = freeCashFlow(ttmPrev);
    if (isNum(fcfNow) && isNum(fcfPrev) && fcfNow > 0 && fcfPrev <= 0) {
      out.push({
        signalType: 'fcf_turned_positive',
        polarity: 'positive',
        metric: 'Free cash flow (TTM)',
        periodEnd: ttmNow.periodEnd,
        previousValue: fcfPrev,
        currentValue: fcfNow,
        explanation: `TTM free cash flow turned positive (operating cash flow minus capex) after being negative or zero one year earlier.`,
        confidence: conf,
        source: source(used),
      });
    }

    const niNow = ttmNow.income.netIncome;
    const niPrev = ttmPrev.income.netIncome;
    if (isNum(niNow) && isNum(niPrev) && niNow > 0 && niPrev < 0) {
      out.push({
        signalType: 'became_profitable',
        polarity: 'positive',
        metric: 'Net income (TTM)',
        periodEnd: ttmNow.periodEnd,
        previousValue: niPrev,
        currentValue: niNow,
        explanation: `TTM net income turned positive after a TTM loss one year earlier.`,
        confidence: conf,
        source: source(used),
      });
    }

    const sNow = ttmNow.income.sharesDilutedWeighted;
    const sPrev = ttmPrev.income.sharesDilutedWeighted;
    if (isNum(sNow) && isNum(sPrev) && sPrev > 0 && sNow / sPrev - 1 >= t.dilutionYoY) {
      out.push({
        signalType: 'high_dilution',
        polarity: 'warning',
        metric: 'Diluted weighted shares (TTM avg)',
        periodEnd: ttmNow.periodEnd,
        previousValue: sPrev,
        currentValue: sNow,
        explanation: `Diluted share count rose ${fmtPct(sNow / sPrev - 1)} year over year; per-share growth trails headline growth by roughly this amount.`,
        confidence: conf,
        source: source(used),
      });
    }

    const cNow = ttmNow.cashFlow.capitalExpenditure;
    const cPrev = ttmPrev.cashFlow.capitalExpenditure;
    if (isNum(cNow) && isNum(cPrev) && cPrev > 0 && cNow / cPrev - 1 >= t.capexIncrease) {
      out.push({
        signalType: 'capex_increase',
        polarity: 'positive',
        metric: 'Capital expenditure (TTM)',
        periodEnd: ttmNow.periodEnd,
        previousValue: cPrev,
        currentValue: cNow,
        explanation: `TTM capital expenditure increased ${fmtPct(cNow / cPrev - 1)} year over year — may indicate capacity expansion; check filings for context.`,
        confidence: conf * 0.8,
        source: source(used),
      });
    }
  }
  return out;
}
