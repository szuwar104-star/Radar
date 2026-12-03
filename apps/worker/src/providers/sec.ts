import {
  normalizeCompanyFacts,
  padCik,
  parseSubmissions,
  parseTickerExchange,
  type SecCompanyFacts,
  type SecSubmissions,
  type TickerExchangeFile,
} from '@equity-radar/core';
import type { Env } from '../env';
import { providerFetch, readJson } from '../lib/http';
import { BaseProvider } from './base';
import type { CompanyProfile, FilingItem, FinancialsResult, UniverseEntry } from './types';

/**
 * SEC EDGAR — official US regulatory data. No API key.
 * Fair access: ≤ 10 requests/second, declared User-Agent with contact e-mail.
 * We pace at 8 req/s per isolate and run at most 2 consumer isolates.
 */
export class SecProvider extends BaseProvider {
  readonly id = 'sec';
  readonly name = 'SEC EDGAR';
  protected supported = {
    universe: { status: 'available' as const, note: 'company_tickers_exchange.json — US-listed SEC registrants' },
    profile: { status: 'available' as const, note: 'Name, SIC industry, fiscal year end, address. No sector, description or market data.' },
    financials: { status: 'available' as const, note: 'XBRL companyfacts (10-K/10-Q/20-F). Quarterly cash flow and Q4 derived from YTD/FY.' },
    filings: { status: 'available' as const },
  };

  constructor(private env: Env) {
    super();
    this.configured = Boolean(env.SEC_USER_AGENT && /@/.test(env.SEC_USER_AGENT));
  }

  private async get<T>(url: string): Promise<T> {
    if (!this.configured) throw new Error('SEC_USER_AGENT musi mieć postać "NazwaAplikacji kontakt@email" (zasady fair access SEC)');
    const res = await providerFetch(this.env, url, {
      provider: this.id,
      minIntervalMs: 125,
      headers: { 'User-Agent': this.env.SEC_USER_AGENT, 'Accept-Encoding': 'gzip, deflate' },
      checkQuota: false,
    });
    return readJson<T>(res);
  }

  override async getCompanyUniverse(): Promise<UniverseEntry[]> {
    const file = await this.get<TickerExchangeFile>('https://www.sec.gov/files/company_tickers_exchange.json');
    return parseTickerExchange(file).map((r) => ({ symbol: r.ticker, name: r.name, exchange: r.exchange, cik: r.cik, country: null }));
  }

  async getSubmissions(cik: string): Promise<SecSubmissions> {
    return this.get<SecSubmissions>(`https://data.sec.gov/submissions/CIK${padCik(cik)}.json`);
  }

  override async getCompanyProfile(cik: string): Promise<CompanyProfile> {
    const s = parseSubmissions(await this.getSubmissions(cik), 0);
    const t = s.tickers[0];
    return {
      symbol: t?.symbol ?? '',
      name: s.name,
      exchange: t?.exchange ?? null,
      country: s.country,
      currency: null,
      sector: null,
      industry: s.sicDescription,
      description: null,
      website: null,
      ipoDate: null,
      cik: s.cik,
      fiscalYearEnd: s.fiscalYearEnd,
      sic: s.sic,
      sicDescription: s.sicDescription,
    };
  }

  override async getCompanyFilings(cik: string): Promise<FilingItem[]> {
    return parseSubmissions(await this.getSubmissions(cik)).filings;
  }

  override async getFinancials(cik: string): Promise<FinancialsResult> {
    const raw = await this.get<SecCompanyFacts>(`https://data.sec.gov/api/xbrl/companyfacts/CIK${padCik(cik)}.json`);
    const r = normalizeCompanyFacts(raw, this.id);
    return { periods: r.periods, currency: r.currency, conceptsUsed: r.conceptsUsed, sharesOutstanding: r.sharesOutstandingDei, raw, warnings: r.warnings };
  }
}
