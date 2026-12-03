-- EQUITY RADAR — initial schema (Cloudflare D1 / SQLite)
-- Conventions:
--   * NULL means "unavailable". No column defaults a financial value to 0.
--   * Monetary values are stored in the reporting currency of the row (see `currency`).
--   * Raw provider payloads live in R2; `raw_r2_key` points to them.
--   * Every fact row carries provider_id + source reference + retrieved_at.

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------- providers & ops
CREATE TABLE data_providers (
  id TEXT PRIMARY KEY,                -- 'sec', 'fmp', 'finnhub', 'alphavantage', 'twelvedata', 'eodhd'
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  plan TEXT,                          -- 'free', 'starter', ...
  daily_limit INTEGER,
  minute_limit INTEGER,
  capabilities_json TEXT NOT NULL DEFAULT '{}',
  licence_note TEXT,
  last_success_at TEXT,
  last_error_at TEXT,
  last_error TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE provider_usage (
  provider_id TEXT NOT NULL REFERENCES data_providers(id),
  day TEXT NOT NULL,                  -- UTC date
  requests INTEGER NOT NULL DEFAULT 0,
  errors INTEGER NOT NULL DEFAULT 0,
  throttled INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (provider_id, day)
);

CREATE TABLE data_import_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,                 -- 'universe', 'fundamentals', 'prices', 'signals', 'scores', 'alerts', 'report'
  status TEXT NOT NULL DEFAULT 'queued', -- queued | running | done | failed | partial
  params_json TEXT,
  cursor TEXT,                        -- resume point
  total INTEGER,
  processed INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at TEXT
);
CREATE INDEX idx_jobs_kind_status ON data_import_jobs(kind, status);

CREATE TABLE job_errors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER REFERENCES data_import_jobs(id),
  provider_id TEXT,
  subject TEXT,                       -- e.g. CIK or symbol
  message TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 1,
  dead_lettered INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ---------------------------------------------------------------- reference
CREATE TABLE exchanges (
  code TEXT PRIMARY KEY,              -- provider-neutral code, e.g. 'NASDAQ', 'NYSE', 'XETRA'
  name TEXT,
  mic TEXT,
  country TEXT,
  currency TEXT,
  timezone TEXT
);

CREATE TABLE companies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cik TEXT UNIQUE,                    -- SEC CIK (10-digit), NULL for non-SEC companies
  lei TEXT,
  name TEXT NOT NULL,
  country TEXT,
  sector TEXT,
  industry TEXT,
  sic TEXT,
  sic_description TEXT,
  description TEXT,
  website TEXT,
  fiscal_year_end TEXT,               -- 'MMDD'
  ipo_date TEXT,
  reporting_currency TEXT,
  taxonomy TEXT,                      -- 'us-gaap' | 'ifrs-full' | provider-specific
  profile_provider TEXT,
  profile_updated_at TEXT,
  fundamentals_updated_at TEXT,
  fundamentals_raw_r2_key TEXT,
  shares_outstanding REAL,            -- latest cover-page (dei) share count
  shares_outstanding_as_of TEXT,
  priority INTEGER NOT NULL DEFAULT 0, -- watched / signalled companies are refreshed first
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_companies_name ON companies(name);
CREATE INDEX idx_companies_sector ON companies(sector, industry);
CREATE INDEX idx_companies_refresh ON companies(priority DESC, fundamentals_updated_at);

CREATE TABLE securities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  exchange_code TEXT,
  currency TEXT,
  share_class TEXT,
  is_primary INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  figi TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (symbol, exchange_code)
);
CREATE INDEX idx_securities_company ON securities(company_id);
CREATE INDEX idx_securities_symbol ON securities(symbol);

-- ---------------------------------------------------------------- fundamentals
CREATE TABLE financial_periods (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  provider_id TEXT NOT NULL REFERENCES data_providers(id),
  period_type TEXT NOT NULL CHECK (period_type IN ('Q', 'FY')),
  fiscal_year INTEGER,
  fiscal_period TEXT,                 -- 'Q1'..'Q4' | 'FY'  (fiscal, not calendar)
  period_start TEXT,
  period_end TEXT NOT NULL,
  filed_at TEXT,
  form TEXT,
  accession TEXT,                     -- source reference (SEC accession or provider id)
  currency TEXT NOT NULL,
  restated INTEGER NOT NULL DEFAULT 0,
  derived_fields TEXT NOT NULL DEFAULT '[]', -- JSON array of fields that were derived, e.g. Q4
  quality_status TEXT NOT NULL DEFAULT 'ok', -- ok | warning | error
  retrieved_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (company_id, provider_id, period_type, period_end)
);
CREATE INDEX idx_periods_company ON financial_periods(company_id, period_type, period_end);

CREATE TABLE income_statements (
  period_id INTEGER PRIMARY KEY REFERENCES financial_periods(id) ON DELETE CASCADE,
  revenue REAL, cost_of_revenue REAL, gross_profit REAL, operating_expenses REAL,
  research_and_development REAL, selling_general_admin REAL, operating_income REAL,
  interest_expense REAL, pretax_income REAL, income_tax REAL, net_income REAL,
  eps_basic REAL, eps_diluted REAL, shares_basic_weighted REAL, shares_diluted_weighted REAL,
  depreciation_amortization REAL
);

CREATE TABLE balance_sheets (
  period_id INTEGER PRIMARY KEY REFERENCES financial_periods(id) ON DELETE CASCADE,
  cash_and_equivalents REAL, short_term_investments REAL, total_current_assets REAL,
  total_assets REAL, total_current_liabilities REAL, total_liabilities REAL,
  short_term_debt REAL, long_term_debt REAL, total_debt REAL,
  shareholders_equity REAL, shares_outstanding REAL
);

CREATE TABLE cash_flow_statements (
  period_id INTEGER PRIMARY KEY REFERENCES financial_periods(id) ON DELETE CASCADE,
  operating_cash_flow REAL, capital_expenditure REAL, stock_based_compensation REAL,
  share_repurchase REAL, share_issuance REAL, dividends_paid REAL, depreciation_amortization REAL
);

-- Concept used for each normalized field (traceability), per company & provider.
CREATE TABLE field_sources (
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  provider_id TEXT NOT NULL,
  field TEXT NOT NULL,                -- e.g. 'income.revenue'
  source_concept TEXT NOT NULL,       -- e.g. 'us-gaap:Revenues'
  PRIMARY KEY (company_id, provider_id, field)
);

-- ---------------------------------------------------------------- market data
CREATE TABLE quotes (
  security_id INTEGER PRIMARY KEY REFERENCES securities(id) ON DELETE CASCADE,
  price REAL NOT NULL,
  currency TEXT,
  change_pct REAL,
  as_of TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  retrieved_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE historical_prices (
  security_id INTEGER NOT NULL REFERENCES securities(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  open REAL, high REAL, low REAL, close REAL NOT NULL, adj_close REAL, volume REAL,
  provider_id TEXT NOT NULL,
  PRIMARY KEY (security_id, date)
) WITHOUT ROWID;

-- Price-derived statistics (computed from historical_prices; NULL when history is insufficient).
CREATE TABLE price_stats (
  security_id INTEGER PRIMARY KEY REFERENCES securities(id) ON DELETE CASCADE,
  last_date TEXT,
  avg_volume REAL,
  perf1m REAL, perf3m REAL, perf6m REAL, perf12m REAL,
  high_52w REAL,
  dist_high REAL,
  volatility_1y REAL,
  provider_id TEXT,
  computed_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ---------------------------------------------------------------- derived
-- Latest computed metrics per company with provenance (method, basis, period).
CREATE TABLE financial_metrics (
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  metric_key TEXT NOT NULL,
  value REAL,
  origin TEXT NOT NULL,               -- reported | derived | calculated | estimate | unavailable
  basis TEXT NOT NULL,                -- TTM | FY | Q | MRQ | MARKET
  period_end TEXT,
  method TEXT NOT NULL,
  reason TEXT,                        -- why NULL
  computed_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (company_id, metric_key)
) WITHOUT ROWID;

-- Denormalized, indexed table the screener queries. Rebuilt per company after compute.
CREATE TABLE screener_rows (
  company_id INTEGER PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  security_id INTEGER REFERENCES securities(id),
  symbol TEXT NOT NULL,
  name TEXT NOT NULL,
  exchange TEXT,
  country TEXT,
  sector TEXT,
  industry TEXT,
  currency TEXT,
  market_cap REAL,
  price REAL,
  avg_volume REAL,
  perf1m REAL,
  perf3m REAL,
  perf6m REAL,
  perf12m REAL,
  dist_from52w_high REAL,
  revenue_growth_yoy REAL,
  revenue_growth_lastq REAL,
  revenue_cagr3y REAL,
  revenue_cagr5y REAL,
  eps_growth_yoy REAL,
  eps_cagr3y REAL,
  gross_profit_growth_yoy REAL,
  operating_income_growth_yoy REAL,
  fcf_growth_yoy REAL,
  gross_margin REAL,
  operating_margin REAL,
  net_margin REAL,
  fcf_margin REAL,
  roic REAL,
  roe REAL,
  roa REAL,
  gross_margin_change_yoy REAL,
  operating_margin_change_yoy REAL,
  cash REAL,
  total_debt REAL,
  net_debt REAL,
  debt_to_ebitda REAL,
  net_debt_to_ebitda REAL,
  current_ratio REAL,
  interest_coverage REAL,
  operating_cash_flow REAL,
  free_cash_flow REAL,
  pe REAL,
  peg REAL,
  price_to_sales REAL,
  price_to_book REAL,
  price_to_fcf REAL,
  ev_to_sales REAL,
  ev_to_ebitda REAL,
  fcf_yield REAL,
  shares_growth_yoy REAL,
  shares_growth3y REAL,
  sbc REAL,
  sbc_to_revenue REAL,
  sbc_to_ocf REAL,
  quality_score REAL,
  growth_score REAL,
  valuation_score REAL,
  risk_score REAL,
  fundamentals_as_of TEXT,
  price_as_of TEXT,
  metric_coverage REAL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_screener_symbol ON screener_rows(symbol);
CREATE INDEX idx_screener_sector ON screener_rows(sector, industry);
CREATE INDEX idx_screener_market_cap ON screener_rows(market_cap);
CREATE INDEX idx_screener_revenue_growth_yoy ON screener_rows(revenue_growth_yoy);
CREATE INDEX idx_screener_gross_margin ON screener_rows(gross_margin);
CREATE INDEX idx_screener_fcf_margin ON screener_rows(fcf_margin);
CREATE INDEX idx_screener_ev_to_sales ON screener_rows(ev_to_sales);
CREATE INDEX idx_screener_growth_score ON screener_rows(growth_score);
CREATE INDEX idx_screener_quality_score ON screener_rows(quality_score);

CREATE TABLE growth_signals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  signal_type TEXT NOT NULL,
  polarity TEXT NOT NULL,             -- positive | warning
  metric TEXT NOT NULL,
  period_end TEXT NOT NULL,
  previous_value REAL NOT NULL,
  current_value REAL NOT NULL,
  explanation TEXT NOT NULL,
  confidence REAL NOT NULL,
  source TEXT NOT NULL,
  detected_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (company_id, signal_type, period_end)
);
CREATE INDEX idx_signals_detected ON growth_signals(detected_at DESC);

CREATE TABLE scoring_models (
  id TEXT NOT NULL,
  version INTEGER NOT NULL,
  score_type TEXT NOT NULL,
  config_json TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (id, version)
);

CREATE TABLE company_scores (
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  score_type TEXT NOT NULL,           -- quality | growth | valuation | risk | composite
  model_id TEXT NOT NULL,
  model_version INTEGER NOT NULL,
  value REAL,                         -- NULL = insufficient data
  coverage REAL NOT NULL,
  confidence TEXT NOT NULL,
  breakdown_json TEXT NOT NULL,
  computed_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (company_id, score_type)
);

CREATE TABLE score_history (
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  score_type TEXT NOT NULL,
  day TEXT NOT NULL,
  model_id TEXT NOT NULL,
  model_version INTEGER NOT NULL,
  value REAL,
  coverage REAL NOT NULL,
  PRIMARY KEY (company_id, score_type, day)
) WITHOUT ROWID;

CREATE TABLE data_quality_checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  period_id INTEGER REFERENCES financial_periods(id) ON DELETE CASCADE,
  check_type TEXT NOT NULL,           -- missing | duplicate | currency | unit | period | restated | shares | implausible | stale | provider_conflict
  severity TEXT NOT NULL,             -- info | warning | error
  field TEXT,
  message TEXT NOT NULL,
  details_json TEXT,                  -- e.g. both provider values for conflicts
  detected_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT,
  UNIQUE (company_id, period_id, check_type, field)
);

-- ---------------------------------------------------------------- documents
CREATE TABLE company_filings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  provider_id TEXT NOT NULL,
  accession TEXT NOT NULL,
  form TEXT NOT NULL,
  filed_at TEXT NOT NULL,
  report_date TEXT,
  url TEXT NOT NULL,
  description TEXT,
  UNIQUE (provider_id, accession)
);
CREATE INDEX idx_filings_company ON company_filings(company_id, filed_at DESC);

CREATE TABLE news_articles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  provider_id TEXT NOT NULL,
  external_id TEXT NOT NULL,
  headline TEXT NOT NULL,
  summary TEXT,
  url TEXT NOT NULL,
  source TEXT,
  published_at TEXT NOT NULL,
  retrieved_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (provider_id, external_id)
);
CREATE INDEX idx_news_company ON news_articles(company_id, published_at DESC);

CREATE TABLE insider_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  provider_id TEXT NOT NULL,
  external_id TEXT NOT NULL,
  insider_name TEXT NOT NULL,
  position TEXT,
  transaction_date TEXT,
  filing_date TEXT,
  transaction_code TEXT,
  category TEXT NOT NULL,             -- open_market_buy | open_market_sell | option_exercise | tax_withholding | grant_award | gift | other
  is_open_market INTEGER NOT NULL,
  plan_10b5_1 INTEGER,
  shares REAL,
  price REAL,
  value REAL,
  source_url TEXT,
  UNIQUE (provider_id, external_id)
);
CREATE INDEX idx_insider_company ON insider_transactions(company_id, transaction_date DESC);

-- ---------------------------------------------------------------- AI research
CREATE TABLE ai_research_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'queued', -- queued | running | done | failed | cancelled
  model TEXT NOT NULL,
  input_hash TEXT NOT NULL,           -- hash of the structured context; identical hash → reuse
  context_r2_key TEXT,
  report_r2_key TEXT,
  summary TEXT,
  conclusion TEXT,
  input_tokens INTEGER,
  output_tokens INTEGER,
  cost_usd REAL,
  error TEXT,
  requested_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT
);
CREATE INDEX idx_reports_company ON ai_research_reports(company_id, requested_at DESC);
CREATE INDEX idx_reports_hash ON ai_research_reports(company_id, input_hash);

CREATE TABLE research_sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  report_id INTEGER NOT NULL REFERENCES ai_research_reports(id) ON DELETE CASCADE,
  ref TEXT NOT NULL,                  -- citation key used in the report, e.g. 'S3'
  kind TEXT NOT NULL,                 -- financials | filing | news | metric
  label TEXT NOT NULL,
  url TEXT,
  period TEXT,
  provider_id TEXT
);

CREATE TABLE ai_usage (
  day TEXT PRIMARY KEY,
  reports INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0
);

-- ---------------------------------------------------------------- themes
CREATE TABLE thematic_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  thesis TEXT,                        -- underlying economic trend
  value_chain_json TEXT NOT NULL DEFAULT '[]', -- segments of the supply chain
  risks TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE company_theme_exposures (
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  theme_id INTEGER NOT NULL REFERENCES thematic_categories(id) ON DELETE CASCADE,
  segment TEXT,                       -- value-chain segment
  exposure TEXT NOT NULL,             -- candidate | low | medium | high
  evidence TEXT NOT NULL,             -- required: why we believe exposure exists
  evidence_source TEXT NOT NULL,      -- filing URL / accession / report id
  status TEXT NOT NULL DEFAULT 'candidate', -- candidate (unverified) | verified | rejected
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (company_id, theme_id)
);

-- ---------------------------------------------------------------- user data
CREATE TABLE watchlists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (owner, name)
);

CREATE TABLE watchlist_items (
  watchlist_id INTEGER NOT NULL REFERENCES watchlists(id) ON DELETE CASCADE,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  notes TEXT,
  added_at TEXT NOT NULL DEFAULT (datetime('now')),
  added_price REAL,
  added_price_currency TEXT,
  PRIMARY KEY (watchlist_id, company_id)
);

CREATE TABLE saved_screens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL,
  name TEXT NOT NULL,
  query_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (owner, name)
);

CREATE TABLE alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL,
  company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  watchlist_id INTEGER REFERENCES watchlists(id) ON DELETE CASCADE,
  rule_type TEXT NOT NULL,            -- metric_threshold | metric_change | signal | new_filing | score_change
  params_json TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_evaluated_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (company_id IS NOT NULL OR watchlist_id IS NOT NULL)
);

CREATE TABLE alert_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  alert_id INTEGER NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  dedupe_key TEXT NOT NULL,
  message TEXT NOT NULL,
  payload_json TEXT,
  triggered_at TEXT NOT NULL DEFAULT (datetime('now')),
  read_at TEXT,
  UNIQUE (alert_id, company_id, dedupe_key)
);

CREATE TABLE portfolio_positions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  shares REAL NOT NULL,
  cost_basis REAL,
  currency TEXT,
  opened_at TEXT,
  notes TEXT
);

-- ---------------------------------------------------------------- seed: providers (no keys here)
INSERT INTO data_providers (id, name, enabled, plan, daily_limit, minute_limit, capabilities_json, licence_note) VALUES
 ('sec', 'SEC EDGAR', 1, 'public', NULL, 600,
  '{"universe":true,"profile":true,"financials":true,"filings":true,"insider":false,"prices":false,"news":false}',
  'Publiczne dane rządu USA. Fair access: maks. 10 zapytań/s, wymagany zadeklarowany User-Agent.'),
 ('fmp', 'Financial Modeling Prep', 0, 'free', 250, NULL,
  '{"profile":true,"financials":true,"prices":true,"peers":"unverified","screener":"unverified"}',
  'Plan darmowy: licencja osobista, 250 zapytań/dzień, głównie USA, ok. 5 lat historii. Pokazywanie danych innym wymaga planu komercyjnego.'),
 ('finnhub', 'Finnhub', 0, 'free', NULL, 60,
  '{"quote":true,"profile":true,"news":true,"insider":"unverified","financials":"basic metrics only","candles":false}',
  'Plan darmowy: użytek osobisty, niekomercyjny, tylko USA, 60 zapytań/min. Historia cen (świece) jest płatna.'),
 ('alphavantage', 'Alpha Vantage', 0, 'free', 25, 5,
  '{"prices":true,"financials":true}',
  'Plan darmowy: 25 zapytań/dzień. Tylko jako zapas.'),
 ('twelvedata', 'Twelve Data', 0, 'free', 800, 8,
  '{"prices":true,"exchanges":true}',
  'Plan Basic: 800 kredytów/dzień, rynki USA, tylko użytek wewnętrzny bez prezentowania danych.'),
 ('eodhd', 'EODHD', 0, 'free', 20, NULL,
  '{"evaluation":true}',
  'Plan darmowy: 20 zapytań/dzień, 1 rok notowań EOD. Tylko do oceny; użytek komercyjny wymaga indywidualnego planu.');

INSERT INTO settings (key, value) VALUES
 ('ai.monthly_budget_usd', '10'),
 ('ai.model', 'claude-sonnet-5-5'),
 ('ai.max_output_tokens', '8000');
