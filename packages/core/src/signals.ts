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
  | 'capex_increase'
  | 'backlog_outpacing_revenue';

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
  /** Backlog (RPO) must grow at least this much y/y … */
  backlogGrowthMin: number;
  /** … and this many percentage points faster than quarterly revenue y/y. */
  backlogVsRevenuePp: number;
}

export const DEFAULT_THRESHOLDS: SignalThresholds = {
  accelerationPp: 0.05,
  marginExpansionPp: 0.02,
  dilutionYoY: 0.05,
  capexIncrease: 0.3,
  minRevenue: 10_000_000,
  backlogGrowthMin: 0.1,
  backlogVsRevenuePp: 0.05,
};

const fmtPct = (x: number) => `${(x * 100).toFixed(1).replace('.', ',')}%`;
const fmtPp = (x: number) => (x * 100).toFixed(1).replace('.', ',');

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
        metric: 'Wzrost przychodów r/r (kwartalnie)',
        periodEnd: last.periodEnd,
        previousValue: prevAvg,
        currentValue: c,
        explanation: `Wzrost przychodów r/r przyspieszył do ${fmtPct(c)} w kwartale zakończonym ${last.periodEnd}, ze średnio ${fmtPct(prevAvg)} w dwóch poprzednich kwartałach (${fmtPct(a)}, ${fmtPct(b)}).`,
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
        metric: 'Wzrost zysku operacyjnego r/r (kwartalnie)',
        periodEnd: last.periodEnd,
        previousValue: prevAvg,
        currentValue: c,
        explanation: `Wzrost zysku operacyjnego przyspieszył do ${fmtPct(c)} r/r ze średnio ${fmtPct(prevAvg)} w dwóch poprzednich kwartałach.`,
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
        metric: 'Marża brutto (TTM)',
        periodEnd: ttmNow.periodEnd,
        previousValue: gmPrev,
        currentValue: gmNow,
        explanation: `Marża brutto TTM wzrosła o ${fmtPp(gmNow - gmPrev)} pkt proc. do ${fmtPct(gmNow)} w porównaniu z rokiem wcześniej.`,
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
        metric: 'Marża operacyjna (TTM)',
        periodEnd: ttmNow.periodEnd,
        previousValue: omPrev,
        currentValue: omNow,
        explanation: `Marża operacyjna TTM poprawiła się o ${fmtPp(omNow - omPrev)} pkt proc. do ${fmtPct(omNow)}.`,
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
        metric: 'Wolne przepływy pieniężne (TTM)',
        periodEnd: ttmNow.periodEnd,
        previousValue: fcfPrev,
        currentValue: fcfNow,
        explanation: `Wolne przepływy pieniężne TTM (przepływy operacyjne minus capex) stały się dodatnie po wartości ujemnej lub zerowej rok wcześniej.`,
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
        metric: 'Zysk netto (TTM)',
        periodEnd: ttmNow.periodEnd,
        previousValue: niPrev,
        currentValue: niNow,
        explanation: `Zysk netto TTM stał się dodatni po stracie TTM rok wcześniej.`,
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
        metric: 'Rozwodniona średnia liczba akcji (średnia TTM)',
        periodEnd: ttmNow.periodEnd,
        previousValue: sPrev,
        currentValue: sNow,
        explanation: `Rozwodniona liczba akcji wzrosła o ${fmtPct(sNow / sPrev - 1)} r/r; wzrost w przeliczeniu na akcję jest mniej więcej o tyle niższy od wzrostu całej spółki.`,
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
        metric: 'Nakłady inwestycyjne (TTM)',
        periodEnd: ttmNow.periodEnd,
        previousValue: cPrev,
        currentValue: cNow,
        explanation: `Nakłady inwestycyjne TTM wzrosły o ${fmtPct(cNow / cPrev - 1)} r/r — może to oznaczać rozbudowę mocy; kontekst sprawdź w raportach spółki.`,
        confidence: conf * 0.8,
        source: source(used),
      });
    }
  }

  // Backlog growing faster than revenue: future revenue already contracted ("backlog rośnie szybciej niż przychody").
  const yearAgo = [...qs].reverse().find((p) => {
    const days = (Date.parse(last.periodEnd) - Date.parse(p.periodEnd)) / 86_400_000;
    return days >= 350 && days <= 380;
  });
  const rpoNow = last.balance.remainingPerformanceObligation;
  const rpoPrev = yearAgo?.balance.remainingPerformanceObligation ?? null;
  const lastRevYoY = quarterlyYoY(qs, (p) => p.income.revenue).at(-1);
  if (yearAgo && isNum(rpoNow) && isNum(rpoPrev) && rpoPrev > 0 && lastRevYoY && isNum(lastRevYoY.value) && lastRevYoY.periodEnd === last.periodEnd) {
    const rpoG = rpoNow / rpoPrev - 1;
    if (rpoG >= t.backlogGrowthMin && rpoG - lastRevYoY.value >= t.backlogVsRevenuePp) {
      out.push({
        signalType: 'backlog_outpacing_revenue',
        polarity: 'positive',
        metric: 'Backlog (RPO) wobec przychodów',
        periodEnd: last.periodEnd,
        previousValue: rpoPrev,
        currentValue: rpoNow,
        explanation: `Zakontraktowany backlog (RPO) wzrósł o ${fmtPct(rpoG)} r/r, a przychody kwartalne o ${fmtPct(lastRevYoY.value)} r/r, czyli backlog rośnie o ${fmtPp(rpoG - lastRevYoY.value)} pp szybciej. Część przyszłych przychodów jest już podpisana.`,
        confidence: 0.85 - derivedPenalty([last, yearAgo]),
        source: source([yearAgo, last]),
      });
    }
  }
  return out;
}
