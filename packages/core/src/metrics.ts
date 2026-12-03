import { cagr, clamp, growth, isNum, safeDiv, sub } from './math';
import {
  annuals,
  fyBack,
  latestTwelveMonths,
  quarterlyYoY,
  quarters,
  yearAgoView,
  type TwelveMonthView,
} from './periods';
import type { FinancialPeriod, MetricKey, MetricSet, MetricValue, Num, Quote } from './types';

export interface MetricInputs {
  periods: FinancialPeriod[];
  quote: Quote | null;
  /** Latest shares outstanding from a cover-page fact (dei), if fresher than the balance sheet. */
  sharesOutstanding?: { value: number; asOf: string } | null;
}

/** EBITDA = operating income + D&A. Null if either is missing. */
export function ebitda(v: TwelveMonthView): Num {
  const da = v.cashFlow.depreciationAmortization ?? v.income.depreciationAmortization;
  return isNum(v.income.operatingIncome) && isNum(da) ? v.income.operatingIncome + da : null;
}

export function freeCashFlow(v: Pick<TwelveMonthView, 'cashFlow'>): Num {
  return sub(v.cashFlow.operatingCashFlow, v.cashFlow.capitalExpenditure);
}

/** Effective tax rate clamped to [0, 35%]; null if pretax income is missing or ≤ 0. */
export function effectiveTaxRate(v: TwelveMonthView): Num {
  const { incomeTax, pretaxIncome } = v.income;
  if (!isNum(incomeTax) || !isNum(pretaxIncome) || pretaxIncome <= 0) return null;
  return clamp(incomeTax / pretaxIncome, 0, 0.35);
}

export function computeMetrics(input: MetricInputs): MetricSet {
  const out: MetricSet = {};
  const put = (
    key: MetricKey,
    value: Num,
    basis: MetricValue['basis'],
    periodEnd: string | null,
    method: string,
    reason?: string,
    origin: MetricValue['origin'] = 'calculated',
  ) => {
    const ok = isNum(value);
    out[key] = {
      key,
      value: ok ? value : null,
      origin: ok ? origin : 'unavailable',
      basis,
      periodEnd,
      method,
      ...(ok ? {} : { reason: reason ?? 'insufficient data' }),
    };
  };

  const view = latestTwelveMonths(input.periods);
  const prior = view ? yearAgoView(input.periods, view) : null;
  const b = view?.basis ?? 'TTM';
  const pe = view?.periodEnd ?? null;

  // ---------- Profitability ----------
  const inc = view?.income;
  const cf = view?.cashFlow;
  const bal = view?.balance;
  const rev = inc?.revenue ?? null;
  const fcf = view ? freeCashFlow(view) : null;
  const ebitdaV = view ? ebitda(view) : null;

  put('grossMargin', safeDiv(inc?.grossProfit ?? null, rev), b, pe, `grossProfit / revenue (${b})`);
  put('operatingMargin', safeDiv(inc?.operatingIncome ?? null, rev), b, pe, `operatingIncome / revenue (${b})`);
  put('netMargin', safeDiv(inc?.netIncome ?? null, rev), b, pe, `netIncome / revenue (${b})`);
  put('fcfMargin', safeDiv(fcf, rev), b, pe, `(operatingCashFlow − capex) / revenue (${b})`);
  put('operatingCashFlow', cf?.operatingCashFlow ?? null, b, pe, `operating cash flow (${b})`, undefined, 'reported');
  put('freeCashFlow', fcf, b, pe, `operatingCashFlow − capex (${b})`);
  put('sbc', cf?.stockBasedCompensation ?? null, b, pe, `stock-based compensation (${b})`, undefined, 'reported');
  put('sbcToRevenue', safeDiv(cf?.stockBasedCompensation ?? null, rev), b, pe, `SBC / revenue (${b})`);
  put('sbcToOcf', (cf?.operatingCashFlow ?? 0) > 0 ? safeDiv(cf?.stockBasedCompensation ?? null, cf?.operatingCashFlow ?? null) : null, b, pe, `SBC / operating cash flow (${b})`, 'operating cash flow missing or ≤ 0');

  // Return ratios use average of opening and closing balances where possible.
  const avgBal = (k: 'shareholdersEquity' | 'totalAssets'): Num => {
    const now = bal?.[k] ?? null;
    const then = prior?.balance[k] ?? null;
    if (isNum(now) && isNum(then)) return (now + then) / 2;
    return now;
  };
  const equityAvg = avgBal('shareholdersEquity');
  put('roe', isNum(equityAvg) && equityAvg > 0 ? safeDiv(inc?.netIncome ?? null, equityAvg) : null, b, pe, `netIncome / avg shareholders' equity (${b})`, 'equity missing or negative');
  put('roa', safeDiv(inc?.netIncome ?? null, avgBal('totalAssets')), b, pe, `netIncome / avg total assets (${b})`);

  const tax = view ? effectiveTaxRate(view) : null;
  const nopat = isNum(inc?.operatingIncome) && isNum(tax) ? inc!.operatingIncome! * (1 - tax) : null;
  const cashAll = isNum(bal?.cashAndEquivalents) ? bal!.cashAndEquivalents! + (bal!.shortTermInvestments ?? 0) : null;
  const investedCapital =
    isNum(bal?.totalDebt) && isNum(bal?.shareholdersEquity) && isNum(cashAll)
      ? bal!.totalDebt! + bal!.shareholdersEquity! - cashAll
      : null;
  put('roic', isNum(investedCapital) && investedCapital > 0 ? safeDiv(nopat, investedCapital) : null, b, pe, `operatingIncome × (1 − effective tax) / (debt + equity − cash) (${b})`, 'tax rate, debt, equity or cash missing, or invested capital ≤ 0');

  // ---------- Financial health ----------
  put('cash', cashAll, 'MRQ', pe, 'cash & equivalents + short-term investments', undefined, 'reported');
  put('totalDebt', bal?.totalDebt ?? null, 'MRQ', pe, 'short-term + long-term debt', undefined, 'reported');
  const netDebt = sub(bal?.totalDebt ?? null, cashAll);
  put('netDebt', netDebt, 'MRQ', pe, 'total debt − cash − short-term investments');
  put('debtToEbitda', isNum(ebitdaV) && ebitdaV > 0 ? safeDiv(bal?.totalDebt ?? null, ebitdaV) : null, b, pe, `total debt / EBITDA (${b})`, 'EBITDA missing or ≤ 0');
  put('netDebtToEbitda', isNum(ebitdaV) && ebitdaV > 0 ? safeDiv(netDebt, ebitdaV) : null, b, pe, `net debt / EBITDA (${b})`, 'EBITDA missing or ≤ 0');
  put('currentRatio', safeDiv(bal?.totalCurrentAssets ?? null, bal?.totalCurrentLiabilities ?? null), 'MRQ', pe, 'current assets / current liabilities');
  put('interestCoverage', isNum(inc?.interestExpense) && inc!.interestExpense! > 0 ? safeDiv(inc?.operatingIncome ?? null, inc!.interestExpense) : null, b, pe, `operatingIncome / interest expense (${b})`, 'no interest expense reported');

  // ---------- Growth ----------
  const pb = prior?.basis ?? b;
  put('revenueGrowthYoY', growth(rev, prior?.income.revenue ?? null), b, pe, `revenue ${b} vs ${pb} one year earlier`);
  put('grossProfitGrowthYoY', growth(inc?.grossProfit ?? null, prior?.income.grossProfit ?? null), b, pe, `gross profit ${b} YoY`);
  put('operatingIncomeGrowthYoY', growth(inc?.operatingIncome ?? null, prior?.income.operatingIncome ?? null), b, pe, `operating income ${b} YoY (null if prior ≤ 0)`);
  put('epsGrowthYoY', growth(inc?.epsDiluted ?? null, prior?.income.epsDiluted ?? null), b, pe, `diluted EPS ${b} YoY (null if prior ≤ 0)`);
  put('fcfGrowthYoY', growth(fcf, prior ? freeCashFlow(prior) : null), b, pe, `free cash flow ${b} YoY (null if prior ≤ 0)`);
  const qs = quarters(input.periods);
  const qYoY = quarterlyYoY(qs, (p) => p.income.revenue);
  const lastQ = qYoY[qYoY.length - 1];
  put('revenueGrowthQoQYoY', lastQ?.value ?? null, 'Q', lastQ?.periodEnd ?? null, 'latest quarter revenue vs same quarter a year earlier');

  const y3 = fyBack(input.periods, 3);
  const y5 = fyBack(input.periods, 5);
  put('revenueCagr3y', y3 ? cagr(y3.past.income.revenue, y3.latest.income.revenue, 3) : null, 'FY', y3?.latest.periodEnd ?? null, 'revenue CAGR over 3 fiscal years');
  put('revenueCagr5y', y5 ? cagr(y5.past.income.revenue, y5.latest.income.revenue, 5) : null, 'FY', y5?.latest.periodEnd ?? null, 'revenue CAGR over 5 fiscal years');
  put('epsCagr3y', y3 ? cagr(y3.past.income.epsDiluted, y3.latest.income.epsDiluted, 3) : null, 'FY', y3?.latest.periodEnd ?? null, 'diluted EPS CAGR over 3 fiscal years (positive EPS required)');

  // ---------- Margin trends ----------
  const gmPrior = prior ? safeDiv(prior.income.grossProfit, prior.income.revenue) : null;
  const omPrior = prior ? safeDiv(prior.income.operatingIncome, prior.income.revenue) : null;
  put('grossMarginChangeYoY', sub(out.grossMargin?.value ?? null, gmPrior), b, pe, `gross margin change vs one year earlier (percentage points as fraction)`);
  put('operatingMarginChangeYoY', sub(out.operatingMargin?.value ?? null, omPrior), b, pe, `operating margin change vs one year earlier`);

  // ---------- Dilution ----------
  const sharesNow = input.sharesOutstanding?.value ?? bal?.sharesOutstanding ?? inc?.sharesDilutedWeighted ?? null;
  put('sharesGrowthYoY', growth(inc?.sharesDilutedWeighted ?? null, prior?.income.sharesDilutedWeighted ?? null), b, pe, `diluted weighted shares ${b} YoY`);
  put('sharesGrowth3y', y3 ? growth(y3.latest.income.sharesDilutedWeighted, y3.past.income.sharesDilutedWeighted) : null, 'FY', y3?.latest.periodEnd ?? null, 'diluted weighted shares, change over 3 fiscal years');

  // ---------- Market & valuation ----------
  const q = input.quote;
  const fyCurrency = (view && input.periods.find((p) => p.periodEnd === view.periodEnd)?.currency) ?? annuals(input.periods).at(-1)?.currency ?? null;
  const currencyOk = q !== null && fyCurrency !== null && q.currency === fyCurrency;
  const mktReason = !q
    ? 'no price available'
    : !currencyOk
      ? `price currency (${q.currency}) differs from reporting currency (${fyCurrency ?? 'unknown'}); FX normalization not applied`
      : 'shares outstanding missing';
  put('price', q?.price ?? null, 'MARKET', q?.asOf ?? null, `last price from ${q?.provider ?? 'n/a'}`, 'no price available', 'reported');
  const marketCap = q && currencyOk && isNum(sharesNow) ? q.price * sharesNow : null;
  put('marketCap', marketCap, 'MARKET', q?.asOf ?? null, 'price × shares outstanding', mktReason);
  const ev = isNum(marketCap) && isNum(bal?.totalDebt) && isNum(cashAll) ? marketCap + bal!.totalDebt! - cashAll : null;
  put('enterpriseValue', ev, 'MARKET', q?.asOf ?? null, 'market cap + total debt − cash − short-term investments', isNum(marketCap) ? 'debt or cash missing' : mktReason);

  const positive = (v: Num) => (isNum(v) && v > 0 ? v : null);
  put('pe', safeDiv(marketCap, positive(inc?.netIncome ?? null)), 'MARKET', pe, `market cap / net income (${b}); null if earnings ≤ 0`, 'earnings missing or ≤ 0');
  const epsG = out.epsGrowthYoY?.value ?? null;
  put('peg', isNum(out.pe?.value) && isNum(epsG) && epsG > 0 ? out.pe!.value! / (epsG * 100) : null, 'MARKET', pe, 'P/E ÷ EPS growth (%) — trailing growth, not forecasts', 'P/E or positive EPS growth missing');
  put('priceToSales', safeDiv(marketCap, positive(rev)), 'MARKET', pe, `market cap / revenue (${b})`);
  put('priceToBook', safeDiv(marketCap, positive(bal?.shareholdersEquity ?? null)), 'MARKET', pe, "market cap / shareholders' equity", 'equity missing or ≤ 0');
  put('priceToFcf', safeDiv(marketCap, positive(fcf)), 'MARKET', pe, `market cap / free cash flow (${b})`, 'FCF missing or ≤ 0');
  put('evToSales', safeDiv(ev, positive(rev)), 'MARKET', pe, `EV / revenue (${b})`);
  put('evToEbitda', safeDiv(ev, positive(ebitdaV)), 'MARKET', pe, `EV / EBITDA (${b})`, 'EBITDA missing or ≤ 0');
  put('fcfYield', safeDiv(fcf, marketCap), 'MARKET', pe, `free cash flow (${b}) / market cap`);

  return out;
}

/** Flatten to key → number|null for storage in the screener table. */
export function metricValues(set: MetricSet): Partial<Record<MetricKey, Num>> {
  const out: Partial<Record<MetricKey, Num>> = {};
  for (const [k, v] of Object.entries(set)) out[k as MetricKey] = v?.value ?? null;
  return out;
}
