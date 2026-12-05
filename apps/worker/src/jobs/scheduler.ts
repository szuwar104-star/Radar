import type { Env } from '../env';
import type { JobMessage } from './messages';

/**
 * Cron schedule (see wrangler.toml). All times UTC.
 *   "15 6 * * *"        daily fundamentals refresh (oldest / highest-priority first)
 *   "0 7 * * SUN"       weekly universe re-import (new listings, delistings)
 *   "*\/30 14-21 * * MON-FRI" quotes for watched companies during US market hours
 *   "30 22 * * MON-FRI" end-of-day quotes for the broader universe + alert evaluation
 */
export async function runScheduled(env: Env, cron: string): Promise<void> {
  const setting = async (k: string, d: number) =>
    Number((await env.DB.prepare(`SELECT value FROM settings WHERE key = ?1`).bind(k).first<{ value: string }>())?.value ?? d);

  if (cron === '0 7 * * SUN') {
    await startUniverseImport(env);
    return;
  }

  if (cron === '15 6 * * *') {
    if (env.FUNDAMENTALS_SOURCE === 'github') return; // done by the GitHub Actions workflow
    const limit = await setting('sync.fundamentals_per_day', 300);
    // Refresh companies whose fundamentals are oldest, watched/signalled first. Skip ones refreshed in the last 20 days.
    const { results } = await env.DB.prepare(
      `SELECT id, cik FROM companies
        WHERE cik IS NOT NULL AND (fundamentals_updated_at IS NULL OR fundamentals_updated_at < datetime('now', '-20 days') OR priority > 0)
        ORDER BY priority DESC, fundamentals_updated_at IS NOT NULL, fundamentals_updated_at
        LIMIT ?1`,
    )
      .bind(limit)
      .all<{ id: number; cik: string }>();
    if (results.length === 0) return;
    const job = await createJob(env, 'fundamentals', results.length);
    await sendAll(env, results.map((r) => ({ type: 'company.fundamentals', jobId: job, companyId: r.id, cik: r.cik })));
    return;
  }

  if (cron === '*/30 14-21 * * MON-FRI') {
    await enqueueQuotes(env, `c.priority > 0`, 30); // 16 runs a day: keep within the D1 Free write limit
    return;
  }

  if (cron === '30 22 * * MON-FRI') {
    // 'github': end-of-day prices come from the GitHub Actions workflow, within the shared D1 write budget.
    if (env.QUOTES_SOURCE !== 'github') {
      const limit = await setting('sync.eod_quotes_per_day', 400);
      await enqueueQuotes(env, `c.fundamentals_updated_at IS NOT NULL`, limit, { trackJob: true });
    }
    await env.JOBS.send({ type: 'alerts.evaluate' });
  }
}

// Small batches: each quote also recomputes the company's scores, and Workers Free allows only 10 ms CPU per message.
const QUOTES_PER_MESSAGE = 5;

export async function enqueueQuotes(env: Env, where: string, limit: number, opts: { trackJob?: boolean } = {}): Promise<number> {
  const { results } = await env.DB.prepare(
    `SELECT c.id AS companyId, s.id AS securityId, s.symbol FROM companies c
       JOIN securities s ON s.company_id = c.id AND s.is_primary = 1
       LEFT JOIN quotes q ON q.security_id = s.id
      WHERE ${where}
      ORDER BY c.priority DESC, q.retrieved_at IS NOT NULL, q.retrieved_at LIMIT ?1`,
  )
    .bind(limit)
    .all<{ companyId: number; securityId: number; symbol: string }>();
  if (results.length === 0) return 0;
  const jobId = opts.trackJob ? await createJob(env, 'quotes', results.length, { limit }) : undefined;
  const msgs: JobMessage[] = [];
  for (let i = 0; i < results.length; i += QUOTES_PER_MESSAGE) msgs.push({ type: 'quotes.batch', jobId, items: results.slice(i, i + QUOTES_PER_MESSAGE) });
  await sendAll(env, msgs);
  return results.length;
}

export async function createJob(env: Env, kind: string, total: number | null, params?: unknown): Promise<number> {
  const r = await env.DB.prepare(`INSERT INTO data_import_jobs (kind, status, total, params_json) VALUES (?1, 'queued', ?2, ?3) RETURNING id`)
    .bind(kind, total, params ? JSON.stringify(params) : null)
    .first<{ id: number }>();
  return r!.id;
}

export async function startUniverseImport(env: Env): Promise<number> {
  const jobId = await createJob(env, 'universe', null);
  await env.JOBS.send({ type: 'universe.import', jobId });
  return jobId;
}

export async function sendAll(env: Env, msgs: JobMessage[]): Promise<void> {
  for (let i = 0; i < msgs.length; i += 100) await env.JOBS.sendBatch(msgs.slice(i, i + 100).map((body) => ({ body })));
}
