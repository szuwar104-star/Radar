import type { FinancialPeriod } from '@equity-radar/core';

/**
 * Provider abstraction. Each adapter declares what it can REALLY supply under
 * the configured plan; unsupported calls throw CapabilityUnavailableError.
 */
export type Capability =
  | 'universe'
  | 'profile'
  | 'quote'
  | 'historicalPrices'
  | 'financials'
  | 'ratios'
  | 'news'
  | 'insider'
  | 'filings'
  | 'peers';

export type CapabilityStatus = 'available' | 'unavailable' | 'unverified' | 'not_configured';

export interface CapabilityInfo {
  status: CapabilityStatus;
  note?: string;
}

export interface UniverseEntry {
  symbol: string;
  name: string;
  exchange: string | null;
  cik: string | null;
  country: string | null;
}

export interface CompanyProfile {
  symbol: string;
  name: string;
  exchange: string | null;
  country: string | null;
  currency: string | null;
  sector: string | null;
  industry: string | null;
  description: string | null;
  website: string | null;
  ipoDate: string | null;
  cik: string | null;
  fiscalYearEnd?: string | null;
  sic?: string | null;
  sicDescription?: string | null;
}

export interface PriceBar {
  date: string;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number;
  adjClose: number | null;
  volume: number | null;
}

export interface QuoteData {
  symbol: string;
  price: number;
  changePct: number | null;
  currency: string | null;
  asOf: string;
}

export interface NewsItem {
  externalId: string;
  headline: string;
  summary: string | null;
  url: string;
  source: string | null;
  publishedAt: string;
}

export interface InsiderItem {
  externalId: string;
  insiderName: string;
  position: string | null;
  transactionDate: string | null;
  filingDate: string | null;
  code: string | null;
  shares: number | null;
  price: number | null;
  sourceUrl: string | null;
}

export interface FilingItem {
  accession: string;
  form: string;
  filedAt: string;
  reportDate: string | null;
  url: string;
  description: string | null;
}

export interface FinancialsResult {
  periods: FinancialPeriod[];
  currency: string;
  conceptsUsed: Record<string, string>;
  sharesOutstanding: { value: number; asOf: string } | null;
  raw?: unknown; // original payload, stored in R2
  warnings: string[];
}

export type PricePeriod = '1y' | '5y' | 'max';

export interface MarketDataProvider {
  readonly id: string;
  readonly name: string;
  capabilities(): Record<Capability, CapabilityInfo>;
  getCompanyUniverse(): Promise<UniverseEntry[]>;
  getCompanyProfile(symbolOrCik: string): Promise<CompanyProfile>;
  getQuote(symbol: string): Promise<QuoteData>;
  getHistoricalPrices(symbol: string, period: PricePeriod): Promise<PriceBar[]>;
  getFinancials(symbolOrCik: string): Promise<FinancialsResult>;
  getCompanyNews(symbol: string, fromDate: string, toDate: string): Promise<NewsItem[]>;
  getInsiderTransactions(symbol: string): Promise<InsiderItem[]>;
  getCompanyFilings(symbolOrCik: string): Promise<FilingItem[]>;
  getPeers(symbol: string): Promise<string[]>;
}
