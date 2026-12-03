# EQUITY RADAR

Global stock discovery and AI equity research platform: a database-driven screener, growth-signal radar, fundamental and valuation analysis, transparent scores, dilution monitor, watchlists, alerts and Claude-generated research reports — on Cloudflare Workers, D1, R2, Queues and Cron.

> Research and analysis tool. Not an investment adviser. Scores describe historical data; they are not predictions or buy/sell instructions.

## What works today

| Area | State |
|---|---|
| SEC EDGAR universe + XBRL fundamentals (10-K/10-Q/20-F), filings | Implemented, tested on a synthetic fixture; needs first live import |
| FMP / Finnhub adapters (profile, quotes, prices, news, peers, insider) | Implemented; some endpoints "unverified" until tested with your keys |
| Metrics (TTM/FY, growth, margins, returns, leverage, multiples, dilution) | Implemented + tested |
| Quality / Growth / Valuation / Risk scores (+ research-priority composite) | Implemented + tested; sector-specific models for financials |
| Growth signals | Implemented + tested |
| Screener (any filters, sort, pages, saved screens, CSV, compare) | Implemented + tested |
| Company page (financials, valuation lab + DCF, dilution, insider, filings, news, research, data quality) | Implemented |
| Watchlists, alerts (cron), manual portfolio | Implemented + tested |
| AI research (Claude, cited, cached, budgeted, async) | Implemented + tested with mocked API; needs your key |
| Themes (evidence-required exposure) | Implemented; automated discovery not yet |
| PWA (installable, offline page, no API caching) | Implemented |
| Global (non-US) coverage | Not yet — requires a paid provider |

Deliberately **unavailable** (shown as such in the UI, never approximated): index levels, earnings calendar, market news, forward P/E, historical valuation multiples, convertible debt, backlog/guidance signals.

## Requirements

- Node 20+ and npm
- A Cloudflare account (Workers Paid, $5/month, strongly recommended — see ROADMAP.md)
- Optional keys: Anthropic API, FMP, Finnhub

## Local development

```bash
npm install
cp .env.example apps/worker/.dev.vars          # set APP_PASSWORD and SESSION_SECRET at minimum
# edit apps/worker/wrangler.toml → SEC_USER_AGENT = "EquityRadar you@yourdomain.com"
npm run db:migrate:local
npm run build                                   # builds the PWA into apps/web/dist
npm run dev:worker                              # http://localhost:8787 (API + built UI)
# optional hot-reload UI: npm run dev:web       # http://localhost:5173, proxies /api to :8787
```

Sign in with `APP_PASSWORD`, open **Data Sources → Import SEC company universe**, then **Import fundamentals** for a small batch (e.g. 50). Locally the queue runs inside `wrangler dev`.

## Tests

```bash
npm test         # core (50) + worker integration (21) + web (6)
npm run typecheck
```

Worker integration tests apply the real migrations to SQLite and run real SQL; provider HTTP is mocked. Test fixtures (`packages/core/test/fixtures`) are synthetic and labelled as such; they are never loaded into a deployed database.

## Deploy

```bash
cd apps/worker
npx wrangler login
npx wrangler d1 create equity-radar             # copy database_id into wrangler.toml
npx wrangler r2 bucket create equity-radar-data
npx wrangler queues create equity-radar-jobs
npx wrangler queues create equity-radar-dlq
npx wrangler secret put APP_PASSWORD
npx wrangler secret put SESSION_SECRET          # e.g. openssl rand -base64 48
npx wrangler secret put ANTHROPIC_API_KEY       # optional
npx wrangler secret put FMP_API_KEY             # optional
npx wrangler secret put FINNHUB_API_KEY         # optional
npm run db:migrate:remote
cd ../.. && npm run deploy
```

GitHub Actions (`.github/workflows/ci.yml`) runs typecheck, tests and build on every push/PR, and deploys `main` when the repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` exist.

## Cost estimate

| Item | Expected cost |
|---|---|
| Cloudflare Workers Paid | $5/month (includes D1 25B reads + 50M writes/month, 10 GB DB) |
| R2 | Within the free allowance for a few thousand companies if old raw snapshots are expired with an R2 lifecycle rule (raw companyfacts files are typically 0.5–5 MB each) |
| Queues, Cron | Within included allowances |
| SEC EDGAR | Free |
| FMP / Finnhub | Free plans (personal use) |
| Claude API | Pay per report, capped by the monthly budget setting (default $10) |

### Claude API cost control

- Reports run **only when you click Generate**; nothing is sent to Claude automatically.
- Context is assembled from stored data only (5 fiscal years, 8 quarters, metrics, scores, signals, filing list, insider summary, ≤15 headlines).
- The context is hashed together with the model and prompt; an identical request reuses the stored report at no cost. "Regenerate" forces a new one.
- A monthly budget (Settings) is checked before each request against recorded spend plus a worst-case estimate.
- Failed generations are never auto-retried.
- Model is configurable (Settings → `ai.model`), defaulting to `claude-sonnet-5-5`.

Rough per-report estimate (≈30–40k input tokens, ≤8k output), at December 2026 list prices: Sonnet 5.5 ≈ $0.15, Opus 5.5 ≈ $0.30, Haiku 5.5 ≈ $0.01. The Batch API (50% off) is a good fit for future scheduled watchlist re-research.

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md) — components, data flow, security, Cloudflare limits
- [DATA_SOURCES.md](DATA_SOURCES.md) — provider comparison, free-plan limits, normalization rules, licensing
- [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) — tables and conventions
- [ROADMAP.md](ROADMAP.md) — phase status and next steps
