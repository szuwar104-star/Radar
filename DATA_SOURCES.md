# Data sources

Researched 3 December 2026 against each provider's public documentation and pricing pages. Plans change — re-verify before relying on a limit. **Nothing in this table has been tested live from this repository yet** (the build environment could not reach provider hosts); every adapter is unit-tested against documented response shapes with mocked HTTP.

## Summary

| Provider | Free-plan limits | What we use it for | Status in code | Licence notes |
|---|---|---|---|---|
| **SEC EDGAR** | No key. Fair access ≤ 10 req/s per user across all machines; declared `User-Agent` with contact e-mail required | Company universe (US registrants), filings list, **XBRL fundamentals** (10-K/10-Q/20-F) | **Primary** for fundamentals. Implemented | US government data; free to use. Must respect rate policy or IP is throttled |
| **Financial Modeling Prep** | 250 requests/day, end-of-day data, ~5 years of history, many endpoints restricted to a symbol subset; 500 MB/30-day bandwidth | Profile (sector/industry/description), EOD quote, daily price history, annual statements (cross-check) | Implemented; `financials`, `peers`, `news` marked **unverified** | Free plan is a **personal licence**. Displaying data to others needs a commercial plan |
| **Finnhub** | 60 calls/min, US coverage. Stock candles are premium (HTTP 403 on free). No standardized financial statements on free | Real-time US quote, company profile, company news, peers, insider transactions (unverified) | Implemented | Free key: personal / non-commercial. Global fundamentals are an enterprise product |
| **Alpha Vantage** | 25 requests/day, 5/min | Fallback only | Listed, **not integrated** (all capabilities unavailable) | — |
| **Twelve Data** | Basic: 8 credits/min, 800/day, US markets only (3 markets) | Future: international prices once on a paid tier | Listed, **not integrated** | Basic plan = internal, non-display usage |
| **EODHD** | 20 calls/day, 1 year EOD; fundamentals cost 10 calls each | Future global coverage evaluation | Listed, **not integrated** | Commercial use requires a custom plan |

## Why SEC is the backbone

It is the only free source with **full multi-year statements for thousands of companies**:

- `company_tickers_exchange.json` → ~10k listed US registrants (CIK, ticker, exchange) in one request.
- `companyfacts/CIK##########.json` → every XBRL fact the company ever filed, in one request per company.
- At 8 req/s, 2 requests per company (submissions + companyfacts) → the whole universe can be refreshed in well under a day of request budget. The binding constraint is Cloudflare D1 writes, not SEC.

FMP's 250 calls/day cannot cover a universe; it is used for profile enrichment (sector, description) and price history on watched or screened companies only.

## Prices: the main free-tier gap

| Need | Free option | Limitation |
|---|---|---|
| Latest price, US | Finnhub `/quote` (60/min) | Personal use only |
| Daily history | FMP `/historical-price-eod/full` | 250 calls/day shared with all FMP calls |
| International prices | — | No adequate free source verified. Twelve Data Grow ($29/mo, 27 markets) or EODHD (from $19.99/mo) are the realistic options |
| Index levels | — | Not available on configured free plans → Overview shows "unavailable" |
| Earnings calendar | Finnhub `/calendar/earnings` | Not yet verified on free plan → shown as unavailable |

**Market cap** is computed as `price × cover-page shares outstanding (dei:EntityCommonStockSharesOutstanding)`. If the quote currency differs from the reporting currency the value is withheld (no silent FX conversion).

## SEC XBRL normalization rules

Implemented in `packages/core/src/sec/companyfacts.ts`, tested with a synthetic fixture.

| Topic | Rule |
|---|---|
| Concept selection | Ordered candidate list per field (e.g. revenue: `RevenueFromContractWithCustomerExcludingAssessedTax` → `Revenues` → `SalesRevenueNet` …). First concept with facts wins; choice stored in `field_sources` |
| Taxonomy | `us-gaap` or `ifrs-full` — whichever has more concepts |
| Currency | The monetary unit with the most facts; a warning is recorded if several exist |
| Forms | Only 10-K, 10-Q, 20-F, 40-F (and amendments). 8-K exhibits and registration statements are ignored |
| Fiscal calendar | Fiscal years = ~365-day facts. Quarter boundaries = end dates of YTD or 3-month facts. 52/53-week calendars handled with a ±4-day tolerance |
| Quarterly flows | Use the reported 3-month fact. If missing (cash flow statements are YTD in 10-Qs) → **derived** as YTD(n) − YTD(n−1) |
| Q4 | **Derived** as FY − 9M YTD. Marked in `derived_fields`, shown in italics, lowers signal confidence |
| Non-additive items | EPS and share counts are never differenced; Q4 values stay NULL unless reported |
| Restatements | The latest-filed value wins; `restated = 1` if any filing reported a different value for that period |
| Fiscal labels | `fy`/`fp` from the **earliest** filing reporting that period (later filings repeat it as a comparative with their own `fy`) |
| Gross profit | Derived as revenue − cost of revenue when not tagged |
| Total debt | `LongTermDebtNoncurrent` + current portion (`DebtCurrent`, or `LongTermDebtCurrent` + `ShortTermBorrowings`). If no current-debt tag exists the flag `totalDebt:no-current-debt-tagged` is recorded. If no debt tags exist at all, debt is **NULL**, not zero — a known limitation for debt-free companies that tag nothing |
| Total liabilities | Derived as assets − equity when not tagged (flagged) |

## Provider disagreement rule

When FMP and SEC both report an annual figure and differ by more than 2%, both values are stored in `data_quality_checks.details_json`, the check is flagged `provider_conflict`, and **the SEC value is used** (documented rule: the regulatory filing takes precedence over a vendor's restatement or re-classification).

## Capability detection

Every adapter declares each capability as `available`, `unverified`, `not_configured` (no key) or `unavailable`. Calling an unavailable capability throws `CapabilityUnavailableError`; nothing is ever substituted. The Data Sources page renders this matrix live.

## Open items to verify with real keys

1. FMP free: which of `income-statement?period=quarter`, `stock-peers`, `news/stock` return data vs. 402/403.
2. Finnhub free: `/stock/insider-transactions` availability and history depth; `/calendar/earnings`.
3. FMP `historical-price-eod/full` depth on free (documented as ~5 years).
4. Whether Finnhub `/stock/profile2` returns `currency` reliably for ADRs.

## Licensing questions (need your decision)

- **Personal use vs. public display.** FMP and Finnhub free keys are licensed for personal use. If EQUITY RADAR will be shown to anyone else (team, clients, public), commercial data licences are required. SEC data has no such restriction.
- **AI reports containing provider data.** Sending FMP/Finnhub data to the Claude API and storing the generated text is processing for your own use; redistributing those reports may fall under the providers' redistribution clauses.
