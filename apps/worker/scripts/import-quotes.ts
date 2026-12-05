/**
 * Daily price import that runs outside the Worker (GitHub Actions, or locally), so the
 * KUPUJ / OBSERWUJ / UNIKAJ signal stays current without clicking "Pobierz ceny".
 *
 * Runs the same handler as the Worker (`quotes.batch`: quote + score recompute) in Node,
 * against the production D1 database through the Cloudflare REST API. It shares one
 * daily D1 write budget with the fundamentals import (write-budget.ts): it writes only
 * what the morning import left, so together they stay under the D1 Free limit.
 *
 * Environment (besides the ones in script-env.ts):
 *   FINNHUB_API_KEY / FMP_API_KEY   quote providers (secrets; at least one is required)
 *   LIMIT              companies per run (default 1000), stalest prices first, watched companies first
 *   ROW_BUDGET         rows this job may write per run (default 45000)
 *   D1_DAILY_BUDGET    rows all GitHub Actions jobs together may write per UTC day (default 85000)
 *   MAX_MINUTES        stop cleanly after this long (default 100), before the workflow's 120-minute timeout
 */
import { handleMessage, logJobError } from '../src/jobs/handlers';
import { createJob } from '../src/jobs/scheduler';
import { providersFor } from '../src/providers/registry';
import { scriptContext } from './script-env';
import { D1_FREE_DAILY_ROWS, allowance, envNumber, recordRowsWritten, rowsWrittenToday } from './write-budget';

const limit = Math.min(Math.max(Number(process.env.LIMIT || 1000), 1), 5000);
const jobCap = envNumber('ROW_BUDGET', 45000, 100);
const dailyBudget = Math.min(envNumber('D1_DAILY_BUDGET', 85000, 1000), D1_FREE_DAILY_ROWS);
const deadline = Date.now() + envNumber('MAX_MINUTES', 100, 1) * 60_000;

const ctx = scriptContext();
const { db, env, pending } = ctx;

async function main() {
  const providers = providersFor(env, 'quote');
  if (providers.length === 0) {
    console.error('No quote provider: add the FINNHUB_API_KEY (or FMP_API_KEY) repository secret.');
    process.exit(1);
  }
  const today = await rowsWrittenToday(ctx);
  const rowBudget = allowance({ jobCap, dailyBudget, writtenToday: today.rows });
  console.log(
    `D1 rows written today: ${today.rows} (Cloudflare analytics: ${today.analytics ?? 'unavailable'}, ledger: ${today.ledger}). ` +
      `This run may write ${rowBudget} (job cap ${jobCap}, daily budget ${dailyBudget}).`,
  );
  if (rowBudget <= 0) {
    console.log('The daily D1 write budget is already used. No prices fetched; the next run continues.');
    return;
  }

  // Companies with fundamentals (the ones that can get a signal), watched first, stalest price first.
  // Skip prices fetched in the last 12 hours, e.g. by a click in the app after the close.
  const { results } = await db
    .prepare(
      `SELECT c.id AS companyId, s.id AS securityId, s.symbol, c.name FROM companies c
         JOIN securities s ON s.company_id = c.id AND s.is_primary = 1
         LEFT JOIN quotes q ON q.security_id = s.id
        WHERE c.fundamentals_updated_at IS NOT NULL AND (q.retrieved_at IS NULL OR q.retrieved_at < datetime('now', '-12 hours'))
        ORDER BY c.priority DESC, q.retrieved_at IS NOT NULL, q.retrieved_at
        LIMIT ?1`,
    )
    .bind(limit)
    .all<{ companyId: number; securityId: number; symbol: string; name: string }>();
  if (results.length === 0) {
    console.log('Nothing to do: every company with fundamentals already has a price from the last 12 hours.');
    return;
  }
  const jobId = await createJob(env, 'quotes', results.length, { limit, source: 'github-actions' });
  console.log(`Job ${jobId}: fetching prices for ${results.length} companies via ${providers.map((p) => p.id).join(', ')}`);

  let done = 0;
  let stoppedEarly = false;
  let recorded = 0;
  // Add to the shared ledger as the run goes, so a cancelled run still counts what it wrote.
  const flush = async () => {
    const rows = db.rowsWritten - recorded;
    if (rows <= 0) return;
    recorded += rows;
    await recordRowsWritten(db, 'quotes', rows).catch((e) => console.log(`Could not record rows written: ${String(e)}`));
  };
  try {
    for (const [n, c] of results.entries()) {
      if (db.rowsWritten >= rowBudget) {
        stoppedEarly = true;
        console.log(`Stopping: ${db.rowsWritten} D1 rows written reached this run's budget of ${rowBudget}. The rest get prices in the next run.`);
        break;
      }
      if (Date.now() > deadline) {
        stoppedEarly = true;
        console.log('Stopping: time limit of this run reached. The rest get prices in the next run.');
        break;
      }
      try {
        // The handler records success or failure in the job itself and never throws for a missing quote.
        await handleMessage(env, { type: 'quotes.batch', jobId, items: [{ companyId: c.companyId, securityId: c.securityId, symbol: c.symbol }] });
        while (pending.length) await handleMessage(env, pending.shift()!);
      } catch (e) {
        pending.length = 0;
        await logJobError(env, null, c.symbol, `quotes.batch: ${String(e)}`).catch(() => undefined);
        console.log(`[${n + 1}/${results.length}] ✗ ${c.symbol}: ${String(e).slice(0, 300)}`);
      }
      done++;
      if (done % 25 === 0) {
        await flush();
        console.log(`[${done}/${results.length}] ${db.rowsWritten} rows written so far`);
      }
    }
    if (stoppedEarly) {
      // Close the job at what was done, so the app does not show it as still running.
      await db
        .prepare(
          `UPDATE data_import_jobs SET total = processed + failed, finished_at = datetime('now'), updated_at = datetime('now'),
             status = CASE WHEN failed > 0 THEN 'partial' ELSE 'done' END
           WHERE id = ?1 AND status IN ('queued', 'running')`,
        )
        .bind(jobId)
        .run();
    }
  } finally {
    await flush();
  }
  const job = await db.prepare(`SELECT processed, failed FROM data_import_jobs WHERE id = ?1`).bind(jobId).first<{ processed: number; failed: number }>();
  const perQuote = done ? Math.round(db.rowsWritten / done) : 0;
  console.log(
    `Done: ${job?.processed ?? '?'} prices saved, ${job?.failed ?? '?'} without a price, ${results.length - done} left for the next run. ` +
      `${db.calls} D1 API calls, ${db.rowsWritten} rows written (~${perQuote} per company).`,
  );
  if ((job?.processed ?? 0) === 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
