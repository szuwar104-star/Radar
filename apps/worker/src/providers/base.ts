import { CapabilityUnavailableError } from '../lib/http';
import type {
  Capability,
  CapabilityInfo,
  CompanyProfile,
  FilingItem,
  FinancialsResult,
  InsiderItem,
  MarketDataProvider,
  NewsItem,
  PriceBar,
  PricePeriod,
  QuoteData,
  UniverseEntry,
} from './types';

export const ALL_CAPABILITIES: Capability[] = [
  'universe',
  'profile',
  'quote',
  'historicalPrices',
  'financials',
  'ratios',
  'news',
  'insider',
  'filings',
  'peers',
];

/** Default implementation: every capability unavailable. Adapters override what they really support. */
export abstract class BaseProvider implements MarketDataProvider {
  abstract readonly id: string;
  abstract readonly name: string;
  protected abstract supported: Partial<Record<Capability, CapabilityInfo>>;
  protected configured = true;

  capabilities(): Record<Capability, CapabilityInfo> {
    const out = {} as Record<Capability, CapabilityInfo>;
    for (const c of ALL_CAPABILITIES) {
      const s = this.supported[c];
      if (!s) out[c] = { status: 'unavailable' };
      else if (!this.configured) out[c] = { status: 'not_configured', note: 'API key not set' };
      else out[c] = s;
    }
    return out;
  }

  protected unavailable(cap: Capability): never {
    const info = this.capabilities()[cap];
    throw new CapabilityUnavailableError(this.id, cap, info.note ?? info.status);
  }

  protected require(cap: Capability): void {
    const s = this.capabilities()[cap].status;
    if (s !== 'available' && s !== 'unverified') this.unavailable(cap);
  }

  async getCompanyUniverse(): Promise<UniverseEntry[]> {
    return this.unavailable('universe');
  }
  async getCompanyProfile(_s: string): Promise<CompanyProfile> {
    return this.unavailable('profile');
  }
  async getQuote(_s: string): Promise<QuoteData> {
    return this.unavailable('quote');
  }
  async getHistoricalPrices(_s: string, _p: PricePeriod): Promise<PriceBar[]> {
    return this.unavailable('historicalPrices');
  }
  async getFinancials(_s: string): Promise<FinancialsResult> {
    return this.unavailable('financials');
  }
  async getCompanyNews(_s: string, _f: string, _t: string): Promise<NewsItem[]> {
    return this.unavailable('news');
  }
  async getInsiderTransactions(_s: string): Promise<InsiderItem[]> {
    return this.unavailable('insider');
  }
  async getCompanyFilings(_s: string): Promise<FilingItem[]> {
    return this.unavailable('filings');
  }
  async getPeers(_s: string): Promise<string[]> {
    return this.unavailable('peers');
  }
}

export const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
export const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);
