import type { Env } from '../env';
import { providerFetch, readJson } from '../lib/http';
import { BaseProvider, num, str } from './base';
import type { CompanyProfile, InsiderItem, NewsItem, QuoteData } from './types';

/**
 * Finnhub — free plan: 60 calls/min, US coverage, personal use.
 * Stock candles (historical prices) are premium → declared unavailable.
 * Standardized financial statements are not on the free plan → unavailable.
 */
const BASE = 'https://finnhub.io/api/v1';
type Row = Record<string, unknown>;

export class FinnhubProvider extends BaseProvider {
  readonly id = 'finnhub';
  readonly name = 'Finnhub';
  protected supported = {
    quote: { status: 'available' as const, note: 'Real-time US quote on free plan' },
    profile: { status: 'available' as const, note: 'profile2: industry (Finnhub classification), IPO date, website' },
    news: { status: 'available' as const, note: 'Company news, ~1 year' },
    insider: { status: 'unverified' as const, note: 'Form 4 derived; confirm availability on your plan' },
    peers: { status: 'available' as const },
    ratios: { status: 'unverified' as const, note: 'basic financials (/stock/metric) — snapshot metrics' },
  };

  constructor(private env: Env) {
    super();
    this.configured = Boolean(env.FINNHUB_API_KEY);
  }

  private async get<T>(path: string): Promise<T> {
    // Finnhub accepts the X-Finnhub-Token header, so the key never appears in URLs or logs.
    const res = await providerFetch(this.env, `${BASE}${path}`, {
      provider: this.id,
      minIntervalMs: 1100,
      headers: { 'X-Finnhub-Token': this.env.FINNHUB_API_KEY ?? '' },
      checkQuota: false,
    });
    return readJson<T>(res);
  }

  override async getQuote(symbol: string): Promise<QuoteData> {
    this.require('quote');
    const q = await this.get<Row>(`/quote?symbol=${encodeURIComponent(symbol)}`);
    const price = num(q.c);
    const t = num(q.t);
    // Finnhub returns c=0 / t=0 for unknown symbols — treat as unavailable, never as a price of 0.
    if (price === null || price <= 0 || !t) throw new Error(`finnhub: brak notowania dla ${symbol}`);
    const dp = num(q.dp);
    return { symbol, price, changePct: dp === null ? null : dp / 100, currency: null, asOf: new Date(t * 1000).toISOString() };
  }

  override async getCompanyProfile(symbol: string): Promise<CompanyProfile> {
    this.require('profile');
    const p = await this.get<Row>(`/stock/profile2?symbol=${encodeURIComponent(symbol)}`);
    if (!str(p.name)) throw new Error(`finnhub: brak profilu dla ${symbol}`);
    return {
      symbol,
      name: str(p.name)!,
      exchange: str(p.exchange),
      country: str(p.country),
      currency: str(p.currency),
      sector: null,
      industry: str(p.finnhubIndustry),
      description: null,
      website: str(p.weburl),
      ipoDate: str(p.ipo),
      cik: null,
    };
  }

  override async getCompanyNews(symbol: string, fromDate: string, toDate: string): Promise<NewsItem[]> {
    this.require('news');
    const rows = await this.get<Row[]>(`/company-news?symbol=${encodeURIComponent(symbol)}&from=${fromDate}&to=${toDate}`);
    return rows
      .filter((r) => str(r.url) && str(r.headline))
      .slice(0, 50)
      .map((r) => ({
        externalId: String(r.id ?? r.url),
        headline: str(r.headline)!,
        summary: str(r.summary),
        url: str(r.url)!,
        source: str(r.source),
        publishedAt: num(r.datetime) ? new Date(num(r.datetime)! * 1000).toISOString() : '',
      }));
  }

  override async getInsiderTransactions(symbol: string): Promise<InsiderItem[]> {
    this.require('insider');
    const body = await this.get<{ data?: Row[] }>(`/stock/insider-transactions?symbol=${encodeURIComponent(symbol)}`);
    return (body.data ?? []).map((r) => ({
      externalId: String(r.id ?? `${r.name}|${r.transactionDate}|${r.change}|${r.transactionCode}`),
      insiderName: str(r.name) ?? 'Unknown',
      position: null,
      transactionDate: str(r.transactionDate),
      filingDate: str(r.filingDate),
      code: str(r.transactionCode),
      shares: num(r.change),
      price: num(r.transactionPrice),
      sourceUrl: null,
    }));
  }

  override async getPeers(symbol: string): Promise<string[]> {
    this.require('peers');
    const rows = await this.get<string[]>(`/stock/peers?symbol=${encodeURIComponent(symbol)}`);
    return rows.filter((s) => typeof s === 'string' && s !== symbol);
  }
}
