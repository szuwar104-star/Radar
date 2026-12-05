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
      ...(ok ? {} : { reason: reason ?? 'za mało danych' }),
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

  put('grossMargin', safeDiv(inc?.grossProfit ?? null, rev), b, pe, `zysk brutto / przychody (${b})`);
  put('operatingMargin', safeDiv(inc?.operatingIncome ?? null, rev), b, pe, `zysk operacyjny / przychody (${b})`);
  put('netMargin', safeDiv(inc?.netIncome ?? null, rev), b, pe, `zysk netto / przychody (${b})`);
  put('fcfMargin', safeDiv(fcf, rev), b, pe, `(przepływy operacyjne − capex) / przychody (${b})`);
  put('operatingCashFlow', cf?.operatingCashFlow ?? null, b, pe, `przepływy operacyjne (${b})`, undefined, 'reported');
  put('freeCashFlow', fcf, b, pe, `przepływy operacyjne − capex (${b})`);
  put('sbc', cf?.stockBasedCompensation ?? null, b, pe, `wynagrodzenia w akcjach (${b})`, undefined, 'reported');
  put('sbcToRevenue', safeDiv(cf?.stockBasedCompensation ?? null, rev), b, pe, `SBC / przychody (${b})`);
  put('sbcToOcf', (cf?.operatingCashFlow ?? 0) > 0 ? safeDiv(cf?.stockBasedCompensation ?? null, cf?.operatingCashFlow ?? null) : null, b, pe, `SBC / przepływy operacyjne (${b})`, 'brak przepływów operacyjnych lub ≤ 0');

  // Return ratios use average of opening and closing balances where possible.
  const avgBal = (k: 'shareholdersEquity' | 'totalAssets'): Num => {
    const now = bal?.[k] ?? null;
    const then = prior?.balance[k] ?? null;
    if (isNum(now) && isNum(then)) return (now + then) / 2;
    return now;
  };
  const equityAvg = avgBal('shareholdersEquity');
  put('roe', isNum(equityAvg) && equityAvg > 0 ? safeDiv(inc?.netIncome ?? null, equityAvg) : null, b, pe, `zysk netto / średni kapitał własny (${b})`, 'brak kapitału własnego lub wartość ujemna');
  put('roa', safeDiv(inc?.netIncome ?? null, avgBal('totalAssets')), b, pe, `zysk netto / średnie aktywa (${b})`);

  const tax = view ? effectiveTaxRate(view) : null;
  const nopat = isNum(inc?.operatingIncome) && isNum(tax) ? inc!.operatingIncome! * (1 - tax) : null;
  const cashAll = isNum(bal?.cashAndEquivalents) ? bal!.cashAndEquivalents! + (bal!.shortTermInvestments ?? 0) : null;
  const investedCapital =
    isNum(bal?.totalDebt) && isNum(bal?.shareholdersEquity) && isNum(cashAll)
      ? bal!.totalDebt! + bal!.shareholdersEquity! - cashAll
      : null;
  put('roic', isNum(investedCapital) && investedCapital > 0 ? safeDiv(nopat, investedCapital) : null, b, pe, `zysk operacyjny × (1 − efektywna stopa podatku) / (dług + kapitał własny − gotówka) (${b})`, 'brak stopy podatku, długu, kapitału lub gotówki albo kapitał zainwestowany ≤ 0');

  // ---------- Financial health ----------
  put('cash', cashAll, 'MRQ', pe, 'gotówka i ekwiwalenty + inwestycje krótkoterminowe', undefined, 'reported');
  put('totalDebt', bal?.totalDebt ?? null, 'MRQ', pe, 'dług krótko- i długoterminowy', undefined, 'reported');
  const netDebt = sub(bal?.totalDebt ?? null, cashAll);
  put('netDebt', netDebt, 'MRQ', pe, 'zadłużenie − gotówka − inwestycje krótkoterminowe');
  put('debtToEbitda', isNum(ebitdaV) && ebitdaV > 0 ? safeDiv(bal?.totalDebt ?? null, ebitdaV) : null, b, pe, `zadłużenie / EBITDA (${b})`, 'brak EBITDA lub ≤ 0');
  put('netDebtToEbitda', isNum(ebitdaV) && ebitdaV > 0 ? safeDiv(netDebt, ebitdaV) : null, b, pe, `dług netto / EBITDA (${b})`, 'brak EBITDA lub ≤ 0');
  put('currentRatio', safeDiv(bal?.totalCurrentAssets ?? null, bal?.totalCurrentLiabilities ?? null), 'MRQ', pe, 'aktywa obrotowe / zobowiązania krótkoterminowe');
  put('interestCoverage', isNum(inc?.interestExpense) && inc!.interestExpense! > 0 ? safeDiv(inc?.operatingIncome ?? null, inc!.interestExpense) : null, b, pe, `zysk operacyjny / koszty odsetek (${b})`, 'brak raportowanych kosztów odsetek');

  // ---------- Growth ----------
  const pb = prior?.basis ?? b;
  put('revenueGrowthYoY', growth(rev, prior?.income.revenue ?? null), b, pe, `przychody ${b} wobec ${pb} sprzed roku`);
  put('grossProfitGrowthYoY', growth(inc?.grossProfit ?? null, prior?.income.grossProfit ?? null), b, pe, `zysk brutto ${b} r/r`);
  put('operatingIncomeGrowthYoY', growth(inc?.operatingIncome ?? null, prior?.income.operatingIncome ?? null), b, pe, `zysk operacyjny ${b} r/r (brak, gdy baza ≤ 0)`);
  put('epsGrowthYoY', growth(inc?.epsDiluted ?? null, prior?.income.epsDiluted ?? null), b, pe, `rozwodniony EPS ${b} r/r (brak, gdy baza ≤ 0)`);
  put('fcfGrowthYoY', growth(fcf, prior ? freeCashFlow(prior) : null), b, pe, `wolne przepływy ${b} r/r (brak, gdy baza ≤ 0)`);
  put(
    'rpoGrowthYoY',
    growth(bal?.remainingPerformanceObligation ?? null, prior?.balance.remainingPerformanceObligation ?? null),
    'MRQ',
    pe,
    'pozostałe zobowiązania do wykonania (RPO, zakontraktowany backlog) wobec stanu sprzed roku',
    'spółka nie raportuje RPO w SEC albo brak stanu sprzed roku',
  );
  const qs = quarters(input.periods);
  const qYoY = quarterlyYoY(qs, (p) => p.income.revenue);
  const lastQ = qYoY[qYoY.length - 1];
  put('revenueGrowthQoQYoY', lastQ?.value ?? null, 'Q', lastQ?.periodEnd ?? null, 'przychody ostatniego kwartału wobec tego samego kwartału sprzed roku');

  const y3 = fyBack(input.periods, 3);
  const y5 = fyBack(input.periods, 5);
  put('revenueCagr3y', y3 ? cagr(y3.past.income.revenue, y3.latest.income.revenue, 3) : null, 'FY', y3?.latest.periodEnd ?? null, 'CAGR przychodów w ciągu 3 lat obrotowych');
  put('revenueCagr5y', y5 ? cagr(y5.past.income.revenue, y5.latest.income.revenue, 5) : null, 'FY', y5?.latest.periodEnd ?? null, 'CAGR przychodów w ciągu 5 lat obrotowych');
  put('epsCagr3y', y3 ? cagr(y3.past.income.epsDiluted, y3.latest.income.epsDiluted, 3) : null, 'FY', y3?.latest.periodEnd ?? null, 'CAGR rozwodnionego EPS w ciągu 3 lat obrotowych (wymaga dodatniego EPS)');

  // ---------- Margin trends ----------
  const gmPrior = prior ? safeDiv(prior.income.grossProfit, prior.income.revenue) : null;
  const omPrior = prior ? safeDiv(prior.income.operatingIncome, prior.income.revenue) : null;
  put('grossMarginChangeYoY', sub(out.grossMargin?.value ?? null, gmPrior), b, pe, `zmiana marży brutto wobec roku wcześniej (punkty procentowe)`);
  put('operatingMarginChangeYoY', sub(out.operatingMargin?.value ?? null, omPrior), b, pe, `zmiana marży operacyjnej wobec roku wcześniej`);

  // ---------- Dilution ----------
  const sharesNow = input.sharesOutstanding?.value ?? bal?.sharesOutstanding ?? inc?.sharesDilutedWeighted ?? null;
  put('sharesGrowthYoY', growth(inc?.sharesDilutedWeighted ?? null, prior?.income.sharesDilutedWeighted ?? null), b, pe, `średnia ważona liczba akcji (rozwodniona) ${b} r/r`);
  put('sharesGrowth3y', y3 ? growth(y3.latest.income.sharesDilutedWeighted, y3.past.income.sharesDilutedWeighted) : null, 'FY', y3?.latest.periodEnd ?? null, 'średnia ważona liczba akcji (rozwodniona), zmiana w ciągu 3 lat obrotowych');

  // ---------- Market & valuation ----------
  const q = input.quote;
  const fyCurrency = (view && input.periods.find((p) => p.periodEnd === view.periodEnd)?.currency) ?? annuals(input.periods).at(-1)?.currency ?? null;
  const currencyOk = q !== null && fyCurrency !== null && q.currency === fyCurrency;
  const mktReason = !q
    ? 'brak ceny'
    : !currencyOk
      ? `waluta ceny (${q.currency}) różni się od waluty sprawozdań (${fyCurrency ?? 'nieznana'}); nie stosujemy przeliczenia kursowego`
      : 'brak liczby akcji w obrocie';
  put('price', q?.price ?? null, 'MARKET', q?.asOf ?? null, `ostatnia cena z ${q?.provider ?? 'b.d.'}`, 'brak ceny', 'reported');
  const marketCap = q && currencyOk && isNum(sharesNow) ? q.price * sharesNow : null;
  put('marketCap', marketCap, 'MARKET', q?.asOf ?? null, 'cena × liczba akcji w obrocie', mktReason);
  const ev = isNum(marketCap) && isNum(bal?.totalDebt) && isNum(cashAll) ? marketCap + bal!.totalDebt! - cashAll : null;
  put('enterpriseValue', ev, 'MARKET', q?.asOf ?? null, 'kapitalizacja + zadłużenie − gotówka − inwestycje krótkoterminowe', isNum(marketCap) ? 'brak długu lub gotówki' : mktReason);

  const positive = (v: Num) => (isNum(v) && v > 0 ? v : null);
  put('pe', safeDiv(marketCap, positive(inc?.netIncome ?? null)), 'MARKET', pe, `kapitalizacja / zysk netto (${b}); brak, gdy zysk ≤ 0`, 'brak zysku lub zysk ≤ 0');
  const epsG = out.epsGrowthYoY?.value ?? null;
  put('peg', isNum(out.pe?.value) && isNum(epsG) && epsG > 0 ? out.pe!.value! / (epsG * 100) : null, 'MARKET', pe, 'C/Z ÷ wzrost EPS (%) — wzrost historyczny, nie prognozy', 'brak C/Z lub dodatniego wzrostu EPS');
  put('priceToSales', safeDiv(marketCap, positive(rev)), 'MARKET', pe, `kapitalizacja / przychody (${b})`);
  put('priceToBook', safeDiv(marketCap, positive(bal?.shareholdersEquity ?? null)), 'MARKET', pe, 'kapitalizacja / kapitał własny', 'brak kapitału własnego lub ≤ 0');
  put('priceToFcf', safeDiv(marketCap, positive(fcf)), 'MARKET', pe, `kapitalizacja / wolne przepływy (${b})`, 'brak FCF lub ≤ 0');
  put('evToSales', safeDiv(ev, positive(rev)), 'MARKET', pe, `EV / przychody (${b})`);
  put('evToEbitda', safeDiv(ev, positive(ebitdaV)), 'MARKET', pe, `EV / EBITDA (${b})`, 'brak EBITDA lub ≤ 0');
  put('fcfYield', safeDiv(fcf, marketCap), 'MARKET', pe, `wolne przepływy (${b}) / kapitalizacja`);

  return out;
}

/** Flatten to key → number|null for storage in the screener table. */
export function metricValues(set: MetricSet): Partial<Record<MetricKey, Num>> {
  const out: Partial<Record<MetricKey, Num>> = {};
  for (const [k, v] of Object.entries(set)) out[k as MetricKey] = v?.value ?? null;
  return out;
}
