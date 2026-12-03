import { emptyBalance, emptyCashFlow, emptyIncome, type FinancialPeriod, type FiscalPeriod } from '@equity-radar/core';
import type { Env } from '../env';
import { providerFetch, readJson } from '../lib/http';
import { BaseProvider, num, str } from './base';
import type { CompanyProfile, FinancialsResult, NewsItem, PriceBar, PricePeriod, QuoteData } from './types';

/**
 * Financial Modeling Prep — "stable" API. Key sent as a header, never in URLs.
 * Free plan: 250 requests/day, ~5 years of history, personal licence; some
 * endpoints are restricted to a symbol subset. Endpoints marked "unverified"
 * must be confirmed against the account's plan (see DATA_SOURCES.md).
 */
const BASE = 'https://financialmodelingprep.com/stable';

type Row = Record<string, unknown>;

export class FmpProvider extends BaseProvider {
  readonly id = 'fmp';
  readonly name = 'Financial Modeling Prep';
  protected supported = {
    profile: { status: 'available' as const, note: 'Includes sector, industry, description' },
    quote: { status: 'available' as const, note: 'End-of-day / delayed on free plan' },
    historicalPrices: { status: 'available' as const, note: 'EOD; free plan history depth limited' },
    financials: { status: 'unverified' as const, note: 'Annual statements on free plan; quarterly may require paid plan' },
    peers: { status: 'unverified' as const },
    news: { status: 'unverified' as const },
  };

  constructor(private env: Env) {
    super();
    this.configured = Boolean(env.FMP_API_KEY);
  }

  private async get<T>(path: string): Promise<T> {
    const res = await providerFetch(this.env, `${BASE}${path}`, {
      provider: this.id,
      minIntervalMs: 250,
      headers: { apikey: this.env.FMP_API_KEY ?? '' },
    });
    const body = await readJson<unknown>(res);
    if (body && typeof body === 'object' && !Array.isArray(body) && 'Error Message' in (body as Row)) {
      throw new Error(`fmp: ${String((body as Row)['Error Message'])}`);
    }
    return body as T;
  }

  override async getCompanyProfile(symbol: string): Promise<CompanyProfile> {
    this.require('profile');
    const [p] = await this.get<Row[]>(`/profile?symbol=${encodeURIComponent(symbol)}`);
    if (!p) throw new Error(`fmp: brak profilu dla ${symbol}`);
    return {
      symbol: str(p.symbol) ?? symbol,
      name: str(p.companyName) ?? symbol,
      exchange: str(p.exchange) ?? str(p.exchangeShortName),
      country: str(p.country),
      currency: str(p.currency),
      sector: str(p.sector),
      industry: str(p.industry),
      description: str(p.description),
      website: str(p.website),
      ipoDate: str(p.ipoDate),
      cik: str(p.cik),
    };
  }

  override async getQuote(symbol: string): Promise<QuoteData> {
    this.require('quote');
    const [q] = await this.get<Row[]>(`/quote?symbol=${encodeURIComponent(symbol)}`);
    const price = num(q?.price);
    if (!q || price === null) throw new Error(`fmp: brak notowania dla ${symbol}`);
    const ts = num(q.timestamp);
    return { symbol, price, changePct: num(q.changePercentage) !== null ? num(q.changePercentage)! / 100 : null, currency: null, asOf: ts ? new Date(ts * 1000).toISOString() : new Date().toISOString() };
  }

  override async getHistoricalPrices(symbol: string, period: PricePeriod): Promise<PriceBar[]> {
    this.require('historicalPrices');
    const from = new Date();
    from.setUTCFullYear(from.getUTCFullYear() - (period === '1y' ? 1 : period === '5y' ? 5 : 30));
    const rows = await this.get<Row[]>(`/historical-price-eod/full?symbol=${encodeURIComponent(symbol)}&from=${from.toISOString().slice(0, 10)}`);
    return rows
      .map((r) => ({ date: str(r.date)!, open: num(r.open), high: num(r.high), low: num(r.low), close: num(r.close)!, adjClose: num(r.adjClose), volume: num(r.volume) }))
      .filter((b) => b.date && b.close !== null)
      .sort((a, b) => a.date.localeCompare(b.date));
  }

  override async getPeers(symbol: string): Promise<string[]> {
    this.require('peers');
    const rows = await this.get<Row[]>(`/stock-peers?symbol=${encodeURIComponent(symbol)}`);
    return rows.map((r) => str(r.symbol)).filter((s): s is string => Boolean(s));
  }

  override async getCompanyNews(symbol: string, fromDate: string, toDate: string): Promise<NewsItem[]> {
    this.require('news');
    const rows = await this.get<Row[]>(`/news/stock?symbols=${encodeURIComponent(symbol)}&from=${fromDate}&to=${toDate}&limit=50`);
    return rows
      .filter((r) => str(r.url) && str(r.title))
      .map((r) => ({ externalId: str(r.url)!, headline: str(r.title)!, summary: str(r.text), url: str(r.url)!, source: str(r.publisher) ?? str(r.site), publishedAt: str(r.publishedDate) ?? '' }));
  }

  /** Annual statements (3 calls). Used as an independent cross-check and for non-SEC issuers. */
  override async getFinancials(symbol: string): Promise<FinancialsResult> {
    this.require('financials');
    const q = `symbol=${encodeURIComponent(symbol)}&period=annual&limit=10`;
    const [inc, bal, cf] = await Promise.all([
      this.get<Row[]>(`/income-statement?${q}`),
      this.get<Row[]>(`/balance-sheet-statement?${q}`),
      this.get<Row[]>(`/cash-flow-statement?${q}`),
    ]);
    return mapFmpStatements(inc, bal, cf, this.id);
  }
}

export function mapFmpStatements(inc: Row[], bal: Row[], cf: Row[], provider = 'fmp'): FinancialsResult {
  const byDate = <T extends Row>(rows: T[]) => new Map(rows.map((r) => [String(r.date), r]));
  const balM = byDate(bal);
  const cfM = byDate(cf);
  const periods: FinancialPeriod[] = [];
  let currency = 'USD';
  for (const i of inc) {
    const date = str(i.date);
    if (!date) continue;
    const b = balM.get(date) ?? {};
    const c = cfM.get(date) ?? {};
    currency = str(i.reportedCurrency) ?? currency;
    const income = emptyIncome();
    income.revenue = num(i.revenue);
    income.costOfRevenue = num(i.costOfRevenue);
    income.grossProfit = num(i.grossProfit);
    income.operatingExpenses = num(i.operatingExpenses);
    income.researchAndDevelopment = num(i.researchAndDevelopmentExpenses);
    income.sellingGeneralAdmin = num(i.sellingGeneralAndAdministrativeExpenses);
    income.operatingIncome = num(i.operatingIncome);
    income.interestExpense = num(i.interestExpense);
    income.pretaxIncome = num(i.incomeBeforeTax);
    income.incomeTax = num(i.incomeTaxExpense);
    income.netIncome = num(i.netIncome);
    income.epsBasic = num(i.eps);
    income.epsDiluted = num(i.epsDiluted) ?? num(i.epsdiluted);
    income.sharesBasicWeighted = num(i.weightedAverageShsOut);
    income.sharesDilutedWeighted = num(i.weightedAverageShsOutDil);
    income.depreciationAmortization = num(i.depreciationAndAmortization);
    const balance = emptyBalance();
    balance.cashAndEquivalents = num(b.cashAndCashEquivalents);
    balance.shortTermInvestments = num(b.shortTermInvestments);
    balance.totalCurrentAssets = num(b.totalCurrentAssets);
    balance.totalAssets = num(b.totalAssets);
    balance.totalCurrentLiabilities = num(b.totalCurrentLiabilities);
    balance.totalLiabilities = num(b.totalLiabilities);
    balance.shortTermDebt = num(b.shortTermDebt);
    balance.longTermDebt = num(b.longTermDebt);
    balance.totalDebt = num(b.totalDebt);
    balance.shareholdersEquity = num(b.totalStockholdersEquity);
    const cashFlow = emptyCashFlow();
    cashFlow.operatingCashFlow = num(c.operatingCashFlow) ?? num(c.netCashProvidedByOperatingActivities);
    const capex = num(c.capitalExpenditure);
    cashFlow.capitalExpenditure = capex === null ? null : Math.abs(capex); // FMP reports capex as negative
    cashFlow.stockBasedCompensation = num(c.stockBasedCompensation);
    const buyback = num(c.commonStockRepurchased);
    cashFlow.shareRepurchase = buyback === null ? null : Math.abs(buyback);
    cashFlow.shareIssuance = num(c.commonStockIssued);
    const div = num(c.dividendsPaid) ?? num(c.commonDividendsPaid);
    cashFlow.dividendsPaid = div === null ? null : Math.abs(div);
    cashFlow.depreciationAmortization = num(c.depreciationAndAmortization);
    const fp = (str(i.period) ?? 'FY') as FiscalPeriod;
    periods.push({
      periodType: fp === 'FY' ? 'FY' : 'Q',
      fiscalYear: num(i.fiscalYear) ?? num(i.calendarYear),
      fiscalPeriod: fp,
      periodStart: null,
      periodEnd: date,
      filedAt: str(i.filingDate) ?? str(i.fillingDate),
      form: null,
      accession: str(i.accessionNumber) ?? str(i.link),
      currency: str(i.reportedCurrency) ?? currency,
      provider,
      restated: false,
      derivedFields: [],
      income,
      balance,
      cashFlow,
    });
  }
  return { periods, currency, conceptsUsed: {}, sharesOutstanding: null, raw: { inc, bal, cf }, warnings: [] };
}
