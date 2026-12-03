import type { Env } from '../env';
import { BaseProvider } from './base';
import { FinnhubProvider } from './finnhub';
import { FmpProvider } from './fmp';
import { SecProvider } from './sec';
import type { Capability, MarketDataProvider } from './types';

/**
 * Providers that are documented but not yet integrated. They are listed so the
 * Data Sources page is honest about what exists; every capability is unavailable.
 */
class DocumentedOnly extends BaseProvider {
  protected supported = {};
  constructor(
    readonly id: string,
    readonly name: string,
    configured: boolean,
  ) {
    super();
    this.configured = configured;
  }
}

export function getProviders(env: Env): MarketDataProvider[] {
  return [
    new SecProvider(env),
    new FmpProvider(env),
    new FinnhubProvider(env),
    new DocumentedOnly('alphavantage', 'Alpha Vantage', Boolean(env.ALPHAVANTAGE_API_KEY)),
    new DocumentedOnly('twelvedata', 'Twelve Data', Boolean(env.TWELVEDATA_API_KEY)),
    new DocumentedOnly('eodhd', 'EODHD', Boolean(env.EODHD_API_KEY)),
  ];
}

/** Ordered provider preference per capability (first available wins). */
const PREFERENCE: Record<Capability, string[]> = {
  universe: ['sec'],
  profile: ['fmp', 'finnhub', 'sec'],
  quote: ['finnhub', 'fmp'],
  historicalPrices: ['fmp'],
  financials: ['sec', 'fmp'],
  ratios: ['finnhub'],
  news: ['finnhub', 'fmp'],
  insider: ['finnhub'],
  filings: ['sec'],
  peers: ['finnhub', 'fmp'],
};

export function providersFor(env: Env, cap: Capability): MarketDataProvider[] {
  const all = getProviders(env);
  return PREFERENCE[cap]
    .map((id) => all.find((p) => p.id === id))
    .filter((p): p is MarketDataProvider => {
      if (!p) return false;
      const s = p.capabilities()[cap].status;
      return s === 'available' || s === 'unverified';
    });
}

export function getProvider<T extends MarketDataProvider = MarketDataProvider>(env: Env, id: string): T {
  const p = getProviders(env).find((x) => x.id === id);
  if (!p) throw new Error(`Unknown provider ${id}`);
  return p as T;
}
