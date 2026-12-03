# Roadmap

Status as of 3 December 2026. ✅ built and tested · 🟡 built, needs live verification · ⬜ not started.

## Decision needed: Workers Paid ($5/month)

The Workers Free plan allows 10 ms CPU per invocation and 50 D1 queries per invocation. Parsing one SEC companyfacts document and writing its ~150 statements does not fit. **Recommendation: Workers Paid ($5/month)**, which also raises D1 to 10 GB per DB and includes 50M rows written/month. Everything else (R2, Queues, Cron) stays within included allowances at the planned volumes. Without it, the app runs but fundamentals import will fail for most companies.

## Phase 0 — Research & architecture ✅
README, ARCHITECTURE, DATA_SOURCES, DATABASE_SCHEMA, ROADMAP, `.env.example`.

## Phase 1 — Foundation ✅ (deploy 🟡)
React/Vite/Tailwind PWA (manifest, service worker, icons, offline page, online/offline indicator), design system (dark/light, dense tables), routing for all sections, Hono Worker, D1 migrations, R2, Queues + DLQ, Cron, auth, rate limiting, CI. Verified locally with `wrangler dev` (real workerd + local D1). Not yet deployed — needs your Cloudflare account.

## Phase 2 — Market data integration ✅ / 🟡
- ✅ Provider abstraction with capability detection; quota tracking; retries with backoff; pacing.
- 🟡 SEC EDGAR (universe, submissions, companyfacts) — normalizer tested on a synthetic fixture; **must be run against real filings** and the concept map extended where gaps appear.
- 🟡 FMP (profile, quote, EOD prices, annual statements, peers, news) and Finnhub (quote, profile, news, peers, insider).
- ✅ Data provenance (`field_sources`, accession, derived fields, restatement flags), quality checks, provider-conflict rule.
- ⬜ Profile enrichment job (sector/description from FMP for screened companies) — adapter exists, not yet scheduled.

## Phase 3 — Stock screener ✅
Database-driven filtering (any number of AND conditions, all fields configurable), sorting, pagination, search, saved screens, CSV export, compare (up to 6), freshness columns, NULL-safe filtering.

## Phase 4 — Financial analysis ✅
Fundamentals (annual/quarterly, 3/5/10y, values / YoY / sequential), charts, valuation lab (trailing multiples, bear/base/bull DCF from history, editable assumptions, peer table), Quality/Growth/Valuation/Risk scores with full breakdown, dilution & SBC page.
- ⬜ Historical valuation multiples (needs price history aligned to periods).
- ⬜ Forward P/E — deliberately unavailable until an estimates source is chosen.

## Phase 5 — Growth radar ✅ (themes partial)
Signal engine: revenue/earnings acceleration, gross/operating margin expansion, FCF turned positive, became profitable, capex increase, dilution warning. Themes: 20 seeded categories, evidence-required exposure linking, theme pages with metrics.
- ⬜ Assisted theme discovery: candidate generation from SIC codes + filing text search, then evidence review (optionally Claude-assisted on selected candidates only).
- ⬜ Backlog, guidance, contracts signals — require filing-text extraction (8-K / MD&A), not available in XBRL facts.

## Phase 6 — AI research ✅ / 🟡
Structured source-referenced context, 20-section report, citation validation, input-hash caching, monthly budget, cost tracking, async queue, report history, Markdown/print export. 🟡 needs a live run with your API key to tune `max_output_tokens` and the prompt.
- ⬜ Report comparison view (diff of two reports) — history exists, side-by-side not yet.
- ⬜ Filing-text excerpts in context (MD&A, risk factors) so reports can cover business model and risks from primary sources.
- ⬜ Batch API for scheduled re-research of watchlists (50% cheaper; only if you want automatic refreshes).

## Phase 7 — Watchlists & alerts ✅
Multiple watchlists, notes, performance since added, metrics, new-signal counts; alert rules (threshold, change, new signal, new filing, score change) on companies or watchlists, cron evaluation, deduplicated in-app events. Manual portfolio with per-currency totals and sector exposure.
- ⬜ E-mail / push notifications (in-app only today).

## Phase 8 — Global expansion ⬜
IFRS (`ifrs-full`) facts for 20-F filers are already normalized. Next: choose a paid international provider (Twelve Data Grow or EODHD), add exchange metadata and FX, enable currency-normalized multiples. No global coverage is claimed until verified.

## Phase 9 — Polish ⬜
Performance (screener virtualization above ~500 rows/page), accessibility audit, error-state review, production security review, load test of imports.

## Next concrete steps once keys exist
1. `wrangler d1 create`, `r2 bucket create`, `queues create` ×2, set secrets, deploy (README).
2. Import universe → fundamentals for 50 companies → inspect Data Quality tab for concept-map gaps → extend `companyfacts.ts` candidates.
3. Verify FMP/Finnhub "unverified" endpoints; update `supported` maps and `DATA_SOURCES.md`.
4. Generate one AI report; review citations and cost.
