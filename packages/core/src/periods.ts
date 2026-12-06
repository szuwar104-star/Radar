import { avg, daysBetween, isNum, strictSum } from './math';
import type {
  BalanceSheet,
  CashFlowStatement,
  FinancialPeriod,
  IncomeStatement,
  Num,
} from './types';

/** A flow-statement view over 12 months (either a fiscal year or four summed quarters). */
export interface TwelveMonthView {
  basis: 'TTM' | 'FY';
  periodEnd: string;
  periodStart: string | null;
  income: IncomeStatement;
  cashFlow: CashFlowStatement;
  /** Balance sheet at periodEnd */
  balance: BalanceSheet;
  sources: string[]; // accession numbers used
}

export function sortByEnd(periods: FinancialPeriod[]): FinancialPeriod[] {
  return [...periods].sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
}

export const quarters = (ps: FinancialPeriod[]) => sortByEnd(ps.filter((p) => p.periodType === 'Q'));
export const annuals = (ps: FinancialPeriod[]) => sortByEnd(ps.filter((p) => p.periodType === 'FY'));

/** Gap between consecutive fiscal quarter ends must be roughly one quarter. */
const QUARTER_GAP_MIN = 77;
const QUARTER_GAP_MAX = 105;

/**
 * Return the four consecutive quarters ending at `endIdx` (inclusive), or null
 * if any gap is missing. We never stitch non-adjacent quarters into a TTM.
 */
export function fourConsecutive(qs: FinancialPeriod[], endIdx: number): FinancialPeriod[] | null {
  if (endIdx < 3 || endIdx >= qs.length) return null;
  const window = qs.slice(endIdx - 3, endIdx + 1);
  for (let i = 1; i < window.length; i++) {
    const gap = daysBetween(window[i - 1]!.periodEnd, window[i]!.periodEnd);
    if (gap < QUARTER_GAP_MIN || gap > QUARTER_GAP_MAX) return null;
  }
  return window;
}

function sumFields<T extends object>(rows: T[], keys: (keyof T)[]): T {
  const out = {} as T;
  for (const k of keys) {
    (out as Record<keyof T, Num>)[k] = strictSum(rows.map((r) => r[k] as unknown as Num));
  }
  return out;
}

const INCOME_FLOW_KEYS: (keyof IncomeStatement)[] = [
  'revenue',
  'costOfRevenue',
  'grossProfit',
  'operatingExpenses',
  'researchAndDevelopment',
  'sellingGeneralAdmin',
  'operatingIncome',
  'interestExpense',
  'pretaxIncome',
  'incomeTax',
  'netIncome',
  'epsBasic',
  'epsDiluted',
  'depreciationAmortization',
];

const CASH_KEYS: (keyof CashFlowStatement)[] = [
  'operatingCashFlow',
  'capitalExpenditure',
  'stockBasedCompensation',
  'shareRepurchase',
  'shareIssuance',
  'dividendsPaid',
  'depreciationAmortization',
];

const perShare = (value: Num, shares: Num): Num => (isNum(value) && isNum(shares) && shares > 0 ? value / shares : null);

export function ttmAt(qs: FinancialPeriod[], endIdx: number): TwelveMonthView | null {
  const window = fourConsecutive(qs, endIdx);
  if (!window) return null;
  const income = sumFields(
    window.map((w) => w.income),
    INCOME_FLOW_KEYS,
  );
  income.sharesBasicWeighted = avg(window.map((w) => w.income.sharesBasicWeighted));
  income.sharesDilutedWeighted = avg(window.map((w) => w.income.sharesDilutedWeighted));
  // EPS is not additive, so a quarter derived as FY − 9M (usually Q4) has none and the
  // sum above is null. Fall back to TTM net income / average weighted shares.
  if (!isNum(income.epsDiluted)) income.epsDiluted = perShare(income.netIncome, income.sharesDilutedWeighted ?? income.sharesBasicWeighted);
  if (!isNum(income.epsBasic)) income.epsBasic = perShare(income.netIncome, income.sharesBasicWeighted ?? income.sharesDilutedWeighted);
  const cashFlow = sumFields(
    window.map((w) => w.cashFlow),
    CASH_KEYS,
  );
  const last = window[3]!;
  return {
    basis: 'TTM',
    periodEnd: last.periodEnd,
    periodStart: window[0]!.periodStart,
    income,
    cashFlow,
    balance: last.balance,
    sources: window.map((w) => w.accession ?? '').filter(Boolean),
  };
}

export function fyView(p: FinancialPeriod): TwelveMonthView {
  return {
    basis: 'FY',
    periodEnd: p.periodEnd,
    periodStart: p.periodStart,
    income: p.income,
    cashFlow: p.cashFlow,
    balance: p.balance,
    sources: p.accession ? [p.accession] : [],
  };
}

/**
 * Latest 12-month view: TTM from quarters if four consecutive quarters exist
 * and are at least as recent as the last fiscal year, otherwise the last FY.
 */
export function latestTwelveMonths(periods: FinancialPeriod[]): TwelveMonthView | null {
  const qs = quarters(periods);
  const fys = annuals(periods);
  const ttm = qs.length ? ttmAt(qs, qs.length - 1) : null;
  const lastFy = fys.length ? fyView(fys[fys.length - 1]!) : null;
  if (ttm && (!lastFy || ttm.periodEnd >= lastFy.periodEnd)) return ttm;
  return lastFy;
}

/**
 * The 12-month view ending roughly one year before `view` (same basis).
 * Returns null rather than comparing TTM with FY of a different length.
 */
export function yearAgoView(periods: FinancialPeriod[], view: TwelveMonthView): TwelveMonthView | null {
  if (view.basis === 'TTM') {
    const qs = quarters(periods);
    const idx = qs.findIndex((q) => q.periodEnd === view.periodEnd);
    if (idx < 4) return null;
    const prior = ttmAt(qs, idx - 4);
    if (!prior) return null;
    const gap = daysBetween(prior.periodEnd, view.periodEnd);
    return gap >= 350 && gap <= 380 ? prior : null;
  }
  const fys = annuals(periods);
  const idx = fys.findIndex((f) => f.periodEnd === view.periodEnd);
  if (idx < 1) return null;
  const prior = fys[idx - 1]!;
  const gap = daysBetween(prior.periodEnd, view.periodEnd);
  return gap >= 350 && gap <= 380 ? fyView(prior) : null;
}

/** Fiscal year `n` years before the latest fiscal year (strictly by FY rows). */
export function fyBack(periods: FinancialPeriod[], years: number): { latest: FinancialPeriod; past: FinancialPeriod } | null {
  const fys = annuals(periods);
  if (fys.length <= years) return null;
  const latest = fys[fys.length - 1]!;
  const past = fys[fys.length - 1 - years]!;
  const gap = daysBetween(past.periodEnd, latest.periodEnd);
  if (Math.abs(gap - 365 * years) > 20 * years) return null; // fiscal-year change → refuse
  return { latest, past };
}

/** Same-quarter-last-year YoY revenue growth series for quarters (asc). */
export function quarterlyYoY(qs: FinancialPeriod[], field: (p: FinancialPeriod) => Num): Array<{ periodEnd: string; value: Num }> {
  const out: Array<{ periodEnd: string; value: Num }> = [];
  for (let i = 0; i < qs.length; i++) {
    const cur = qs[i]!;
    const prior = qs
      .slice(0, i)
      .reverse()
      .find((p) => {
        const g = daysBetween(p.periodEnd, cur.periodEnd);
        return g >= 350 && g <= 380;
      });
    const c = field(cur);
    const pv = prior ? field(prior) : null;
    out.push({
      periodEnd: cur.periodEnd,
      value: isNum(c) && isNum(pv) && pv > 0 ? c / pv - 1 : null,
    });
  }
  return out;
}
