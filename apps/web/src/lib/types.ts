import type { FinancialPeriod, ScoreResult, ScreenerField } from '@equity-radar/core';

export type Row = Record<string, unknown>;

export interface MetricRow {
  metric_key: string;
  value: number | null;
  origin: string;
  basis: string;
  period_end: string | null;
  method: string;
  reason: string | null;
  computed_at: string;
}

export interface ScoreRow {
  score_type: 'quality' | 'growth' | 'valuation' | 'risk' | 'composite';
  value: number | null;
  coverage: number;
  confidence: string;
  model_id: string;
  model_version: number;
  computed_at: string;
  breakdown: ScoreResult;
}

export interface SignalRow {
  id: number;
  company_id: number;
  signal_type: string;
  polarity: 'positive' | 'warning';
  metric: string;
  period_end: string;
  previous_value: number;
  current_value: number;
  explanation: string;
  confidence: number;
  source: string;
  detected_at: string;
  symbol?: string;
  name?: string;
  sector?: string | null;
  market_cap?: number | null;
}

export interface CompanyDetail {
  company: Row & { id: number; name: string; cik: string | null; sector: string | null; industry: string | null; country: string | null; description: string | null; fiscal_year_end: string | null; reporting_currency: string | null; fundamentals_updated_at: string | null; website: string | null; sic_description: string | null; shares_outstanding: number | null; shares_outstanding_as_of: string | null };
  securities: Array<{ id: number; symbol: string; exchange_code: string | null; is_primary: number }>;
  quote: { price: number; currency: string | null; change_pct: number | null; as_of: string; provider_id: string } | null;
  priceStats: Row | null;
  metrics: MetricRow[];
  scores: ScoreRow[];
  signals: SignalRow[];
  filings: Array<{ form: string; filed_at: string; report_date: string | null; url: string; description: string | null }>;
  news: Array<{ headline: string; summary: string | null; url: string; source: string | null; published_at: string; provider_id: string }>;
  insider: Array<Row & { insider_name: string; transaction_date: string | null; category: string; is_open_market: number; shares: number | null; price: number | null; value: number | null; transaction_code: string | null; provider_id: string; filing_date: string | null; position: string | null }>;
  dataQuality: Array<{ check_type: string; severity: string; field: string | null; message: string; detected_at: string }>;
  fieldSources: Array<{ provider_id: string; field: string; source_concept: string }>;
  verdict: { code: 'buy' | 'watch' | 'avoid' | null; reasons: string[]; notes: string[]; computedAt: string } | null;
}

export type { FinancialPeriod, ScreenerField };
