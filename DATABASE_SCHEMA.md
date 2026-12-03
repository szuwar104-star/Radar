# Database schema (Cloudflare D1)

Source of truth: `apps/worker/migrations/*.sql`. Migrations are applied with `wrangler d1 migrations apply` and are exercised by the test suite on SQLite.

## Conventions

- `NULL` = unavailable. No financial column has a numeric default.
- Monetary values are stored in the row's reporting `currency` (original value). Normalized cross-currency values are computed at read time only when an FX source exists (none yet → multiples are withheld on currency mismatch).
- Provenance on every fact: `provider_id`, source reference (`accession`), `filed_at`, `retrieved_at`, plus `field_sources` mapping each normalized field to the XBRL concept used.
- Raw provider payloads: R2 (`companies.fundamentals_raw_r2_key`).
- Idempotency: natural unique keys + `INSERT … ON CONFLICT DO UPDATE` everywhere.

## Entities

| Group | Table | Key / uniqueness | Purpose |
|---|---|---|---|
| Ops | `data_providers` | `id` | Provider registry, plan limits, capability JSON, licence note, last success/error |
| | `provider_usage` | (`provider_id`, `day`) | Requests / errors / 429s per day — quota enforcement and admin view |
| | `data_import_jobs` | `id` | Job status, total/processed/failed, cursor for resume |
| | `job_errors` | `id` | Per-subject errors, dead-letter flag |
| | `settings` | `key` | AI budget, model id, sync volumes |
| Reference | `exchanges` | `code` | Exchange metadata (MIC, country, currency, tz) |
| | `companies` | `id`, unique `cik` | Issuer: classification, fiscal year end, reporting currency, cover-page shares, refresh priority |
| | `securities` | `id`, unique (`symbol`, `exchange_code`) | Listings / share classes; `is_primary` |
| Fundamentals | `financial_periods` | unique (`company_id`, `provider_id`, `period_type`, `period_end`) | One row per company × provider × fiscal period; fiscal labels, form, accession, restated flag, derived fields |
| | `income_statements`, `balance_sheets`, `cash_flow_statements` | `period_id` | Wide statement rows |
| | `field_sources` | (`company_id`, `provider_id`, `field`) | Which concept supplied each field |
| Market | `quotes` | `security_id` | Latest price with provider + as-of |
| | `historical_prices` | (`security_id`, `date`) `WITHOUT ROWID` | Daily bars |
| | `price_stats` | `security_id` | Performance windows, 52w high, volatility (NULL if history insufficient) |
| Derived | `financial_metrics` | (`company_id`, `metric_key`) | Latest metric with value, origin, basis (TTM/FY/Q/MRQ/MARKET), period, formula, reason when NULL |
| | `screener_rows` | `company_id` | Denormalized, indexed screener table |
| | `growth_signals` | unique (`company_id`, `signal_type`, `period_end`) | Signal with previous/current value, explanation, confidence, source |
| | `scoring_models` | (`id`, `version`) | Stored model configs (for custom models) |
| | `company_scores` | (`company_id`, `score_type`) | Latest score + full breakdown JSON |
| | `score_history` | (`company_id`, `score_type`, `day`) | Daily score snapshots |
| | `data_quality_checks` | unique (`company_id`, `period_id`, `check_type`, `field`) | Missing / implausible / restated / share-count jumps / provider conflicts (both values in `details_json`) |
| Documents | `company_filings` | unique (`provider_id`, `accession`) | Filing index with URLs |
| | `news_articles` | unique (`provider_id`, `external_id`) | Headlines |
| | `insider_transactions` | unique (`provider_id`, `external_id`) | Form 4 rows with normalized category and open-market flag |
| AI | `ai_research_reports` | `id`; index (`company_id`, `input_hash`) | Status, model, input hash (cache key), R2 keys, tokens, cost |
| | `research_sources` | `id` | Source list per report (S1…Sn) |
| | `ai_usage` | `day` | Daily tokens and cost for budget enforcement |
| Themes | `thematic_categories` | unique `slug` | Theme, thesis, value-chain segments, risks (20 seeded) |
| | `company_theme_exposures` | (`company_id`, `theme_id`) | Exposure **requires** `evidence` + `evidence_source`; status candidate/verified/rejected |
| User | `watchlists`, `watchlist_items` | unique (`owner`, `name`) / (`watchlist_id`, `company_id`) | Notes, price at time of adding |
| | `saved_screens` | unique (`owner`, `name`) | Validated query JSON |
| | `alerts`, `alert_events` | `id` / unique (`alert_id`, `company_id`, `dedupe_key`) | Rules and deduplicated events |
| | `portfolio_positions` | `id` | Manual positions |

## Size estimate (per company, 10 years)

~50 period rows × 4 tables ≈ 200 rows + ~45 metric rows + 1 screener row + ~10 scores/day history. ≈ 25–40 KB with indexes → 6,000 companies ≈ 150–250 MB.
