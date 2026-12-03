# Architecture

```
                         ┌──────────────────────────── Cloudflare Worker "equity-radar" ───────────────────────────┐
 Browser (PWA)  ──HTTPS──▶  [assets]  React SPA (apps/web/dist)                                                     │
   React + TanStack Query │  /api/*   Hono router ─ auth (HMAC cookie) ─ rate limit ─ origin check                  │
   Service worker:        │             │                                                                            │
   assets only, never API │             ├── D1 (SQLite): companies, periods, statements, metrics, scores, …          │
                          │             ├── R2: raw provider payloads, AI context + reports                          │
                          │             └── Queue "equity-radar-jobs" ──▶ queue() consumer (same Worker)             │
                          │                        ▲                       ├─ SEC / FMP / Finnhub adapters            │
                          │   Cron triggers ───────┘                       ├─ compute: metrics → scores → signals     │
                          │                                                ├─ alerts evaluation                      │
                          │                                                └─ Claude Messages API (reports)          │
                          │   DLQ "equity-radar-dlq" → job_errors (dead_lettered = 1)                                │
                          └─────────────────────────────────────────────────────────────────────────────────────────────┘
```

## Repository layout

| Path | Contents |
|---|---|
| `packages/core` | Pure TypeScript, no I/O: domain types, SEC XBRL normalizer, TTM/period logic, metrics, scoring engine + models, growth signals, DCF, insider classification, screener field registry, formatters. Shared by Worker and UI so calculations are identical everywhere. |
| `apps/worker` | Cloudflare Worker: API routes, provider adapters, D1 repository, queue handlers, cron scheduler, AI research, migrations. |
| `apps/web` | React + Vite + Tailwind PWA. |

## Key decisions

| Decision | Reason |
|---|---|
| **One Worker serves assets and API** (Workers static assets, `run_worker_first = ["/api/*"]`) | Same origin → no CORS, cookies are `SameSite=Strict`, one deploy. |
| **Queue consumer in the same Worker** | Shares code and bindings; separate Worker can be split out later without code changes. |
| **Wide statement tables + raw JSON in R2** | One row per company-period instead of one row per fact keeps D1 writes ~20× lower (critical on the 100k rows/day free limit). Raw `companyfacts` is kept in R2 for reprocessing and audit. |
| **Denormalized `screener_rows`** | One indexed table, rebuilt per company after compute. Screener queries never join. Column names come only from the field registry; values are bound parameters. |
| **Core package is I/O-free** | Every calculation is unit-testable and reproducible; the UI shows the same formula strings the engine used. |
| **NULL means unavailable** | No column defaults a financial value to 0; metrics carry `reason` when NULL; scores exclude missing inputs and shrink toward 50 by coverage. |
| **Hono** (only runtime dependency of the Worker) | Small, Workers-native router with cookie and secure-header helpers. |
| **No Workflows yet** | Each job is a single idempotent step; Queues with retries + DLQ are enough. Workflows become worthwhile for multi-step AI pipelines (e.g. fetch filing text → summarise → report). |

## Data flow

1. **Universe** (weekly cron or manual): SEC `company_tickers_exchange.json` → chunks of 25 rows → queue → `companies` + `securities` upserts (unique on CIK and symbol+exchange).
2. **Fundamentals** (daily cron, oldest/priority first; manual refresh): SEC submissions + companyfacts → raw JSON to R2 → normalize → upsert `financial_periods` + statements → filings → enqueue `company.compute`.
3. **Quotes** (every 30 min for watched companies during US hours; end-of-day for the universe) → `quotes` → compute.
4. **Compute** (no external calls): load periods → `computeMetrics` → peer medians from same industry → scores → signals → data-quality checks → `screener_rows`.
5. **Alerts** (after end-of-day run): rules × companies → `alert_events` (deduplicated by key).
6. **AI research** (manual only): build source-referenced context → hash → reuse identical report or check budget → queue → Claude → parse + validate citations → R2 + D1.

## Scoring model

`packages/core/src/scoring.ts` + `scoring-models.ts`.

- Each model = categories × rules. A rule maps one input to 0–100 points by piecewise-linear knots.
- Missing inputs are excluded and reported. `coverage` = share of weight with data.
- **Final = 50 + (raw − 50) × coverage**; below `minCoverage` the score is NULL. Incomplete data therefore cannot produce an extreme score in either direction.
- **Risk: higher = more risk**, everywhere.
- Sector-specific models (financials) replace margin/EBITDA rules that don't apply to banks and insurers.
- Models are versioned; `score_history` stores model id + version.
- Section 7's composite ("Research Priority Score") includes competitive position and industry outlook, which only exist after reviewed AI research — until then its reduced coverage is shown.

## Security

| Area | Implementation |
|---|---|
| Secrets | Worker secrets (`wrangler secret put`). Never in `vars`, frontend bundle, URLs or logs (FMP and Finnhub keys are sent as headers). |
| Authentication | Single owner. `APP_PASSWORD` checked in constant time with a delay on failure; session = HMAC-SHA256 signed expiry in an `HttpOnly; Secure; SameSite=Strict` cookie (14 days). For SSO/multi-user put **Cloudflare Access** in front of the Worker and map the Access identity to `owner`. |
| CSRF | SameSite=Strict + server-side `Origin` check on every non-GET request. |
| Rate limiting | Workers Rate Limiting binding: 120 requests/min per IP on `/api/*`. |
| Input validation | Screener queries validated against the field registry; integer path params; length limits; enums for rule types and settings. |
| SQL | Bound parameters only; identifiers from code-side registries. |
| Provider responses | Parsed defensively (size cap, type coercion, zero quotes rejected). |
| CSV export | Formula-injection neutralised. |
| AI / prompt injection | Third-party text (news) sent inside `<untrusted_news>` with an explicit instruction to ignore instructions; model output rendered through an escaping Markdown renderer; citations validated against the source list. |
| Service worker | Caches static assets only; `/api/*` is network-only so private data never lands in Cache Storage. |
| Headers | `secureHeaders()` on API responses. |

## Cloudflare limits that shape the design

| Limit (Workers Free) | Value | Consequence |
|---|---|---|
| CPU per request | 10 ms | **Parsing a companyfacts JSON (often several MB) does not fit.** Workers Paid (30 s default) is effectively required for fundamentals import. |
| D1 queries per invocation | 50 (Paid: 1000) | Imports write ~150 statements per company → Paid plan needed, or much smaller batches. |
| D1 rows written | 100k/day (Paid: 50M/month incl.) | Universe import ≈ 20k rows; one company's fundamentals ≈ 200–300 rows incl. indexes. Free plan ≈ 300 companies/day. |
| D1 database size | 500 MB (Paid: 10 GB) | ~5–8k companies with 10 years of quarters fit comfortably in Paid. |
| Queues | 10k operations/day free (≈ 3.3k messages); 24 h retention | Batching (25 rows/message, 20 quotes/message) keeps this well inside limits. |
| Cron | wall time 15 min | Cron only enqueues; work happens in queue consumers. |

See ROADMAP.md → "Decision needed: Workers Paid".
