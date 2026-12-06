/**
 * Fundamentals import that runs outside the Worker (GitHub Actions, or locally).
 *
 * Parsing a multi-megabyte SEC companyfacts file does not fit the 10 ms CPU
 * limit of Workers Free, so this script runs the same handler code
 * (`company.fundamentals` + `company.compute`) in Node and talks to the
 * production D1 database through the Cloudflare REST API.
 *
 * Environment:
 *   D1_API_TOKEN      Cloudflare API token with "D1: Edit" permission (secret)
 *   CF_ACCOUNT_ID     Cloudflare account id
 *   D1_DATABASE_ID    D1 database id (defaults to the one in wrangler.toml)
 *   SEC_USER_AGENT    "AppName contact@email" (defaults to the one in wrangler.toml)
 *   LIMIT             companies per run (default 100; D1 Free allows 100k row writes/day)
 *   CIKS              optional comma-separated CIKs to import instead of the oldest ones
 *   ROW_BUDGET        stop once this many D1 rows were written (default 40000), leaving the rest of
 *                     the 100k/day D1 Free allowance for prices and the app itself
 *   D1_DAILY_BUDGET   rows all GitHub Actions jobs together may write per UTC day (default 85000),
 *                     shared with the price import (see write-budget.ts)
 */
import { handleMessage, isPermanent, logJobError } from '../src/jobs/handlers';
import { createJob } from '../src/jobs/scheduler';
import { scriptContext } from './script-env';
import { D1_FREE_DAILY_ROWS, allowance, envNumber, recordRowsWritten, rowsWrittenToday } from './write-budget';

const limit = Math.min(Math.max(Number(process.env.LIMIT || 100), 1), 1000);
const jobCap = envNumber('ROW_BUDGET', 40000, 1000);
const dailyBudget = Math.min(envNumber('D1_DAILY_BUDGET', 85000, 1000), D1_FREE_DAILY_ROWS);
const onlyCiks = (process.env.CIKS ?? '').split(',').map((s: string) => s.trim()).filter(Boolean);

/**
 * Bump when the SEC normalizer changes what it stores (e.g. new concepts). Companies imported
 * before this moment go first, so every stored company is re-read within a few daily runs.
 * 2026-12-07: D&A from DepreciationDepletionAndAmortization, more debt concepts, zero debt.
 */
const PARSER_CHANGED_AT = '2026-12-07 07:00:00';

const ctx = scriptContext();
const { db, env, pending } = ctx;

async function main() {
  const where = onlyCiks.length
    ? `cik IN (${onlyCiks.map((c: string) => `'${c.replace(/\D/g, '').padStart(10, '0')}'`).join(', ')})`
    : `cik IS NOT NULL AND (fundamentals_updated_at IS NULL OR fundamentals_updated_at < datetime('now', '-20 days') OR fundamentals_updated_at < ?2 OR priority > 0)
       -- Skip companies SEC has no XBRL data for (mostly foreign ADRs): retry them once a month, not every day.
       AND NOT EXISTS (SELECT 1 FROM job_errors e WHERE e.subject = CAST(companies.id AS TEXT)
                       AND e.message LIKE 'company.fundamentals: %404%' AND e.created_at > datetime('now', '-30 days'))`;
  const { results } = await db
    .prepare(`SELECT id, cik, name FROM companies WHERE ${where} ORDER BY priority DESC, (fundamentals_updated_at IS NOT NULL AND fundamentals_updated_at < ?2) DESC, fundamentals_updated_at IS NOT NULL, fundamentals_updated_at, id LIMIT ?1`)
    .bind(limit, PARSER_CHANGED_AT)
    .all<{ id: number; cik: string; name: string }>();
  if (results.length === 0) {
    console.log('Nothing to import. Import the company list in the app first, or every company is fresh.');
    return;
  }
  const today = await rowsWrittenToday(ctx);
  const rowBudget = allowance({ jobCap, dailyBudget, writtenToday: today.rows });
  console.log(
    `D1 rows written today: ${today.rows} (Cloudflare analytics: ${today.analytics ?? 'unavailable'}, ledger: ${today.ledger}). ` +
      `This run may write ${rowBudget} (job cap ${jobCap}, daily budget ${dailyBudget}).`,
  );
  if (rowBudget <= 0) {
    console.log('The daily D1 write budget is already used. Nothing imported; the next run continues.');
    return;
  }
  const jobId = await createJob(env, 'fundamentals', results.length, { limit, source: 'github-actions' });
  console.log(`Job ${jobId}: importing fundamentals for ${results.length} companies`);

  let ok = 0;
  let failed = 0;
  let skipped = 0;
  try {
    for (const [n, c] of results.entries()) {
      if (db.rowsWritten >= rowBudget) {
        console.log(`Stopping: ${db.rowsWritten} D1 rows written reached the daily budget of ${rowBudget}. The rest will be imported in the next run.`);
        break;
      }
      const started = Date.now();
      try {
        await handleMessage(env, { type: 'company.fundamentals', jobId, companyId: c.id, cik: c.cik });
        // Run follow-up messages (company.compute) here too, so nothing heavy reaches the Worker.
        while (pending.length) await handleMessage(env, pending.shift()!);
        ok++;
        console.log(`[${n + 1}/${results.length}] ✓ ${c.name} (CIK ${c.cik}) in ${((Date.now() - started) / 1000).toFixed(1)}s, ${db.rowsWritten} rows written so far`);
      } catch (e) {
        pending.length = 0;
        failed++;
        await logJobError(env, 'sec', String(c.id), `company.fundamentals: ${String(e)}`).catch(() => undefined);
        if (isPermanent(e)) skipped++;
        console.log(`[${n + 1}/${results.length}] ✗ ${c.name} (CIK ${c.cik}): ${String(e).slice(0, 300)}`);
      }
    }
  } finally {
    await recordRowsWritten(db, 'fundamentals', db.rowsWritten).catch((e) => console.log(`Could not record rows written: ${String(e)}`));
  }
  console.log(`Done: ${ok} imported, ${failed} failed (${skipped} without SEC data, skipped for 30 days), ${db.calls} D1 API calls, ${db.rowsWritten} rows written.`);
  if (ok === 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
