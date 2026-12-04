import { classifyInsiderCode, parseSubmissions } from '@equity-radar/core';
import type { Env } from '../env';
import { compareProviders, loadPeriods, savePeriods, universeStatements } from '../db/repo';
import { CapabilityUnavailableError, QuotaExhaustedError } from '../lib/http';
import { getProvider, providersFor } from '../providers/registry';
import type { SecProvider } from '../providers/sec';
import { generateReport } from '../ai/research';
import { evaluateAlerts } from './alerts';
import { computeCompany, computePriceStats } from './compute';
import type { JobMessage } from './messages';

export const UNIVERSE_CHUNK = 25;

async function jobProgress(env: Env, jobId: number | undefined, ok: boolean, error?: string) {
  if (!jobId) return;
  await env.DB.prepare(
    `UPDATE data_import_jobs SET processed = processed + ?2, failed = failed + ?3, updated_at = datetime('now'),
       status = CASE WHEN total IS NOT NULL AND processed + failed + 1 >= total THEN (CASE WHEN failed + ?3 > 0 THEN 'partial' ELSE 'done' END) ELSE 'running' END,
       finished_at = CASE WHEN total IS NOT NULL AND processed + failed + 1 >= total THEN datetime('now') ELSE finished_at END,
       error = COALESCE(?4, error)
     WHERE id = ?1`,
  )
    .bind(jobId, ok ? 1 : 0, ok ? 0 : 1, error ?? null)
    .run();
}

export async function handleMessage(env: Env, msg: JobMessage): Promise<void> {
  switch (msg.type) {
    case 'universe.import': {
      const sec = getProvider<SecProvider>(env, 'sec');
      const rows = (await sec.getCompanyUniverse()).filter((r) => r.cik);
      const chunks: JobMessage[] = [];
      for (let i = 0; i < rows.length; i += UNIVERSE_CHUNK) {
        chunks.push({ type: 'universe.chunk', jobId: msg.jobId, rows: rows.slice(i, i + UNIVERSE_CHUNK).map((r) => ({ cik: r.cik!, name: r.name, symbol: r.symbol, exchange: r.exchange })) });
      }
      await env.DB.prepare(`UPDATE data_import_jobs SET total = ?2, status = 'running', updated_at = datetime('now') WHERE id = ?1`).bind(msg.jobId, chunks.length).run();
      for (let i = 0; i < chunks.length; i += 100) await env.JOBS.sendBatch(chunks.slice(i, i + 100).map((body) => ({ body })));
      return;
    }
    case 'universe.chunk': {
      const stmts = universeStatements(env.DB, msg.rows);
      await env.DB.batch(stmts);
      await jobProgress(env, msg.jobId, true);
      return;
    }
    case 'company.fundamentals': {
      const sec = getProvider<SecProvider>(env, 'sec');
      try {
        const subs = await sec.getSubmissions(msg.cik);
        const parsed = parseSubmissions(subs);
        const fin = await sec.getFinancials(msg.cik);
        const rawKey = `raw/sec/companyfacts/${msg.cik}/${new Date().toISOString().slice(0, 10)}.json`;
        await env.BUCKET.put(rawKey, JSON.stringify(fin.raw), { httpMetadata: { contentType: 'application/json' } });
        await savePeriods(env.DB, msg.companyId, 'sec', fin.periods, fin.conceptsUsed);
        const filingStmts = parsed.filings.slice(0, 20).map((f) =>
          env.DB.prepare(
            `INSERT INTO company_filings (company_id, provider_id, accession, form, filed_at, report_date, url, description) VALUES (?1, 'sec', ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(provider_id, accession) DO NOTHING`,
          ).bind(msg.companyId, f.accession, f.form, f.filedAt, f.reportDate, f.url, f.description),
        );
        filingStmts.push(
          env.DB.prepare(
            `UPDATE companies SET sic = ?2, sic_description = ?3, fiscal_year_end = ?4, country = COALESCE(country, ?5),
               industry = COALESCE(industry, ?3), reporting_currency = ?6, taxonomy = 'sec-xbrl', fundamentals_updated_at = datetime('now'),
               fundamentals_raw_r2_key = ?7, shares_outstanding = ?8, shares_outstanding_as_of = ?9, updated_at = datetime('now') WHERE id = ?1`,
          ).bind(msg.companyId, parsed.sic, parsed.sicDescription, parsed.fiscalYearEnd, parsed.country, fin.currency, rawKey, fin.sharesOutstanding?.value ?? null, fin.sharesOutstanding?.asOf ?? null),
        );
        for (let i = 0; i < filingStmts.length; i += 90) await env.DB.batch(filingStmts.slice(i, i + 90));
        await env.JOBS.send({ type: 'company.compute', companyId: msg.companyId });
        await jobProgress(env, msg.jobId, true);
      } catch (e) {
        await jobProgress(env, msg.jobId, false, String(e).slice(0, 300));
        throw e;
      }
      return;
    }
    case 'company.compute':
      await computeCompany(env, msg.companyId);
      return;
    case 'quotes.batch': {
      const providers = providersFor(env, 'quote');
      if (!providers.length) throw new CapabilityUnavailableError('any', 'quote', 'no quote provider configured');
      for (const item of msg.items) {
        let done = false;
        let lastError: string | undefined;
        for (const p of providers) {
          try {
            const q = await p.getQuote(item.symbol);
            await env.DB.prepare(
              `INSERT INTO quotes (security_id, price, currency, change_pct, as_of, provider_id, retrieved_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, datetime('now'))
               ON CONFLICT(security_id) DO UPDATE SET price = excluded.price, currency = excluded.currency, change_pct = excluded.change_pct,
                 as_of = excluded.as_of, provider_id = excluded.provider_id, retrieved_at = excluded.retrieved_at`,
            )
              .bind(item.securityId, q.price, q.currency, q.changePct, q.asOf, p.id)
              .run();
            await computeCompany(env, item.companyId);
            done = true;
            break;
          } catch (e) {
            lastError = `${item.symbol}: ${String(e)}`.slice(0, 300);
            if (e instanceof QuotaExhaustedError) continue;
            await logJobError(env, p.id, item.symbol, String(e));
          }
        }
        await jobProgress(env, msg.jobId, done, done ? undefined : lastError ?? `${item.symbol}: brak notowania`);
      }
      return;
    }
    case 'company.prices': {
      const [p] = providersFor(env, 'historicalPrices');
      if (!p) throw new CapabilityUnavailableError('any', 'historicalPrices', 'no provider configured');
      const bars = await p.getHistoricalPrices(msg.symbol, '5y');
      const stmts = bars.map((b) =>
        env.DB.prepare(
          `INSERT INTO historical_prices (security_id, date, open, high, low, close, adj_close, volume, provider_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
           ON CONFLICT(security_id, date) DO UPDATE SET close = excluded.close, adj_close = excluded.adj_close, volume = excluded.volume`,
        ).bind(msg.securityId, b.date, b.open, b.high, b.low, b.close, b.adjClose, b.volume, p.id),
      );
      for (let i = 0; i < stmts.length; i += 90) await env.DB.batch(stmts.slice(i, i + 90));
      await computePriceStats(env, msg.securityId, p.id);
      await computeCompany(env, msg.companyId);
      return;
    }
    case 'company.news': {
      const [p] = providersFor(env, 'news');
      if (!p) return;
      const to = new Date().toISOString().slice(0, 10);
      const from = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
      const items = await p.getCompanyNews(msg.symbol, from, to);
      const stmts = items.map((n) =>
        env.DB.prepare(
          `INSERT INTO news_articles (company_id, provider_id, external_id, headline, summary, url, source, published_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
           ON CONFLICT(provider_id, external_id) DO NOTHING`,
        ).bind(msg.companyId, p.id, n.externalId, n.headline.slice(0, 500), n.summary?.slice(0, 2000) ?? null, n.url, n.source, n.publishedAt),
      );
      if (stmts.length) await env.DB.batch(stmts);
      return;
    }
    case 'company.insider': {
      const [p] = providersFor(env, 'insider');
      if (!p) return;
      const items = await p.getInsiderTransactions(msg.symbol);
      const stmts = items.slice(0, 200).map((t) => {
        const cls = classifyInsiderCode(t.code);
        return env.DB.prepare(
          `INSERT INTO insider_transactions (company_id, provider_id, external_id, insider_name, position, transaction_date, filing_date, transaction_code, category, is_open_market, shares, price, value, source_url)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14) ON CONFLICT(provider_id, external_id) DO NOTHING`,
        ).bind(msg.companyId, p.id, t.externalId, t.insiderName, t.position, t.transactionDate, t.filingDate, t.code, cls.category, cls.isOpenMarket ? 1 : 0, t.shares, t.price, t.shares !== null && t.price !== null ? Math.abs(t.shares * t.price) : null, t.sourceUrl);
      });
      for (let i = 0; i < stmts.length; i += 90) await env.DB.batch(stmts.slice(i, i + 90));
      return;
    }
    case 'company.crosscheck': {
      const fmp = getProvider(env, 'fmp');
      const st = fmp.capabilities().financials.status;
      if (st !== 'available' && st !== 'unverified') return;
      const fin = await fmp.getFinancials(msg.symbol);
      await savePeriods(env.DB, msg.companyId, 'fmp', fin.periods, {});
      const issues = compareProviders(await loadPeriods(env.DB, msg.companyId, 'sec'), fin.periods);
      for (const i of issues) {
        await env.DB.prepare(
          `INSERT INTO data_quality_checks (company_id, period_id, check_type, severity, field, message, details_json)
           VALUES (?1, (SELECT id FROM financial_periods WHERE company_id = ?1 AND provider_id = 'sec' AND period_end = ?2 AND period_type = 'FY'), ?3, ?4, ?5, ?6, ?7)
           ON CONFLICT DO UPDATE SET message = excluded.message, details_json = excluded.details_json`,
        )
          .bind(msg.companyId, i.periodEnd, i.checkType, i.severity, i.field ?? '', i.message, JSON.stringify(i.details ?? null))
          .run();
      }
      return;
    }
    case 'alerts.evaluate':
      await evaluateAlerts(env);
      return;
    case 'report.generate':
      await generateReport(env, msg.reportId);
      return;
  }
}

export async function logJobError(env: Env, provider: string | null, subject: string, message: string, deadLettered = false) {
  await env.DB.prepare(`INSERT INTO job_errors (provider_id, subject, message, dead_lettered) VALUES (?1, ?2, ?3, ?4)`)
    .bind(provider, subject, message.slice(0, 1000), deadLettered ? 1 : 0)
    .run();
}

/** Errors that will never succeed on retry. */
export function isPermanent(e: unknown): boolean {
  return e instanceof CapabilityUnavailableError || (e instanceof Error && /\b(400|401|403|404)\b/.test(e.message));
}
