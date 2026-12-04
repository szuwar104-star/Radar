/**
 * Core domain types shared by the Worker and the web app.
 *
 * Convention: a missing value is always `null`, never 0. Every function in this
 * package propagates `null` instead of guessing.
 */

export type Num = number | null;

export type PeriodType = 'Q' | 'FY';
export type FiscalPeriod = 'Q1' | 'Q2' | 'Q3' | 'Q4' | 'FY';

/** How a value came to exist. Shown in the UI next to numbers. */
export type ValueOrigin =
  | 'reported' // taken directly from a filing / provider statement
  | 'derived' // arithmetic on reported values from the same filing (e.g. Q4 = FY − 9M)
  | 'calculated' // a ratio / metric we compute (margins, growth, multiples)
  | 'estimate' // analyst or provider estimate
  | 'unavailable';

export interface IncomeStatement {
  revenue: Num;
  costOfRevenue: Num;
  grossProfit: Num;
  operatingExpenses: Num;
  researchAndDevelopment: Num;
  sellingGeneralAdmin: Num;
  operatingIncome: Num;
  interestExpense: Num;
  pretaxIncome: Num;
  incomeTax: Num;
  netIncome: Num;
  epsBasic: Num;
  epsDiluted: Num;
  sharesBasicWeighted: Num;
  sharesDilutedWeighted: Num;
  depreciationAmortization: Num;
}

export interface BalanceSheet {
  cashAndEquivalents: Num;
  shortTermInvestments: Num;
  totalCurrentAssets: Num;
  totalAssets: Num;
  totalCurrentLiabilities: Num;
  totalLiabilities: Num;
  shortTermDebt: Num;
  longTermDebt: Num;
  totalDebt: Num;
  shareholdersEquity: Num;
  sharesOutstanding: Num;
  /** Remaining performance obligations (contracted backlog not yet recognised as revenue). */
  remainingPerformanceObligation: Num;
}

export interface CashFlowStatement {
  operatingCashFlow: Num;
  capitalExpenditure: Num; // reported as a positive outflow amount
  stockBasedCompensation: Num;
  shareRepurchase: Num; // positive amount spent
  shareIssuance: Num; // positive proceeds
  dividendsPaid: Num; // positive amount paid
  depreciationAmortization: Num;
}

export interface FinancialPeriod {
  periodType: PeriodType;
  fiscalYear: number | null;
  fiscalPeriod: FiscalPeriod | null;
  periodStart: string | null; // ISO date
  periodEnd: string; // ISO date
  filedAt: string | null;
  form: string | null;
  accession: string | null;
  currency: string;
  provider: string;
  /** true if a later filing reported a different value for any field in this period */
  restated: boolean;
  /** fields that were derived rather than reported (e.g. Q4 values) */
  derivedFields: string[];
  income: IncomeStatement;
  balance: BalanceSheet;
  cashFlow: CashFlowStatement;
}

export interface Quote {
  price: number;
  currency: string;
  asOf: string; // ISO datetime
  provider: string;
}

export interface MetricValue {
  key: MetricKey;
  value: Num;
  origin: ValueOrigin;
  basis: 'TTM' | 'FY' | 'Q' | 'MRQ' | 'MARKET';
  periodEnd: string | null;
  /** Short, human-readable formula, e.g. "grossProfit / revenue (TTM)" */
  method: string;
  /** Why the value is null, when it is null */
  reason?: string;
}

export const METRIC_KEYS = [
  // size & market
  'price',
  'marketCap',
  'enterpriseValue',
  // growth
  'revenueGrowthYoY',
  'revenueGrowthQoQYoY',
  'revenueCagr3y',
  'revenueCagr5y',
  'epsGrowthYoY',
  'epsCagr3y',
  'grossProfitGrowthYoY',
  'operatingIncomeGrowthYoY',
  'fcfGrowthYoY',
  // profitability
  'grossMargin',
  'operatingMargin',
  'netMargin',
  'fcfMargin',
  'roe',
  'roa',
  'roic',
  // financial health
  'cash',
  'totalDebt',
  'netDebt',
  'debtToEbitda',
  'netDebtToEbitda',
  'currentRatio',
  'interestCoverage',
  'operatingCashFlow',
  'freeCashFlow',
  // valuation
  'pe',
  'peg',
  'priceToSales',
  'priceToBook',
  'priceToFcf',
  'evToSales',
  'evToEbitda',
  'fcfYield',
  // dilution
  'sharesGrowthYoY',
  'sharesGrowth3y',
  // backlog
  'rpoGrowthYoY',
  'sbc',
  'sbcToRevenue',
  'sbcToOcf',
  // trend
  'grossMarginChangeYoY',
  'operatingMarginChangeYoY',
] as const;

export type MetricKey = (typeof METRIC_KEYS)[number];

export type MetricSet = Partial<Record<MetricKey, MetricValue>>;

export function emptyIncome(): IncomeStatement {
  return {
    revenue: null,
    costOfRevenue: null,
    grossProfit: null,
    operatingExpenses: null,
    researchAndDevelopment: null,
    sellingGeneralAdmin: null,
    operatingIncome: null,
    interestExpense: null,
    pretaxIncome: null,
    incomeTax: null,
    netIncome: null,
    epsBasic: null,
    epsDiluted: null,
    sharesBasicWeighted: null,
    sharesDilutedWeighted: null,
    depreciationAmortization: null,
  };
}

export function emptyBalance(): BalanceSheet {
  return {
    cashAndEquivalents: null,
    shortTermInvestments: null,
    totalCurrentAssets: null,
    totalAssets: null,
    totalCurrentLiabilities: null,
    totalLiabilities: null,
    shortTermDebt: null,
    longTermDebt: null,
    totalDebt: null,
    shareholdersEquity: null,
    sharesOutstanding: null,
    remainingPerformanceObligation: null,
  };
}

export function emptyCashFlow(): CashFlowStatement {
  return {
    operatingCashFlow: null,
    capitalExpenditure: null,
    stockBasedCompensation: null,
    shareRepurchase: null,
    shareIssuance: null,
    dividendsPaid: null,
    depreciationAmortization: null,
  };
}
