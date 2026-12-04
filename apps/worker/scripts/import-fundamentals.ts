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
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Env } from '../src/env';
import type { JobMessage } from '../src/jobs/messages';
import { handleMessage, isPermanent, logJobError } from '../src/jobs/handlers';
import { createJob } from '../src/jobs/scheduler';
import { RemoteD1 } from './remote-d1';

const here = dirname(fileURLToPath(import.meta.url));
const toml = readFileSync(join(here, '..', 'wrangler.toml'), 'utf8');
const fromToml = (key: string) => toml.match(new RegExp(`^${key}\\s*=\\s*"([^"]+)"`, 'm'))?.[1];

const apiToken = process.env.D1_API_TOKEN;
const accountId = process.env.CF_ACCOUNT_ID;
const databaseId = process.env.D1_DATABASE_ID || fromToml('database_id');
const userAgent = process.env.SEC_USER_AGENT || fromToml('SEC_USER_AGENT');
const limit = Math.min(Math.max(Number(process.env.LIMIT || 100), 1), 1000);
const rowBudget = Math.max(Number(process.env.ROW_BUDGET || 40000), 1000);
const onlyCiks = (process.env.CIKS ?? '').split(',').map((s: string) => s.trim()).filter(Boolean);

if (!apiToken || !accountId || !databaseId || !userAgent) {
  console.error('Missing configuration: D1_API_TOKEN, CF_ACCOUNT_ID, D1_DATABASE_ID and SEC_USER_AGENT are required.');
  process.exit(1);
}

const db = new RemoteD1({ accountId, databaseId, apiToken });
const pending: JobMessage[] = [];
const env = {
  DB: db as unknown as D1Database,
  // No raw archive from here: the companyfacts file is parsed and discarded.
  BUCKET: { put: async () => null, get: async () => null } as unknown as R2Bucket,
  JOBS: {
    send: async (body: JobMessage) => void pending.push(body),
    sendBatch: async (msgs: Array<{ body: JobMessage }>) => void pending.push(...msgs.map((m) => m.body)),
  } as unknown as Queue<JobMessage>,
  SEC_USER_AGENT: userAgent,
} as unknown as Env;

async function main() {
  const where = onlyCiks.length
    ? `cik IN (${onlyCiks.map((c: string) => `'${c.replace(/\D/g, '').padStart(10, '0')}'`).join(', ')})`
    : `cik IS NOT NULL AND (fundamentals_updated_at IS NULL OR fundamentals_updated_at < datetime('now', '-20 days') OR priority > 0)
       -- Skip companies SEC has no XBRL data for (mostly foreign ADRs): retry them once a month, not every day.
       AND NOT EXISTS (SELECT 1 FROM job_errors e WHERE e.subject = CAST(companies.id AS TEXT)
                       AND e.message LIKE 'company.fundamentals: %404%' AND e.created_at > datetime('now', '-30 days'))`;
  const { results } = await db
    .prepare(`SELECT id, cik, name FROM companies WHERE ${where} ORDER BY priority DESC, fundamentals_updated_at IS NOT NULL, fundamentals_updated_at, id LIMIT ?1`)
    .bind(limit)
    .all<{ id: number; cik: string; name: string }>();
  if (results.length === 0) {
    console.log('Nothing to import. Import the company list in the app first, or every company is fresh.');
    return;
  }
  const jobId = await createJob(env, 'fundamentals', results.length, { limit, source: 'github-actions' });
  console.log(`Job ${jobId}: importing fundamentals for ${results.length} companies`);

  let ok = 0;
  let failed = 0;
  let skipped = 0;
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
  console.log(`Done: ${ok} imported, ${failed} failed (${skipped} without SEC data, skipped for 30 days), ${db.calls} D1 API calls, ${db.rowsWritten} rows written.`);
  if (ok === 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
