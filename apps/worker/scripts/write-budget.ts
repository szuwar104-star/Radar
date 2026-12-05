/**
 * One daily D1 write budget shared by the jobs that run in GitHub Actions
 * (fundamentals in the morning, prices after the US close).
 *
 * D1 Free allows 100k rows written per day (reset at 00:00 UTC). Each job asks how
 * many rows were already written today and stops once the shared budget is used,
 * leaving the rest for the app itself (intraday quotes of watched companies, clicks).
 *
 * "Written today" is the larger of:
 *  - Cloudflare's own D1 analytics (counts every writer, the Worker included); needs
 *    the token to also have "Account Analytics: Read", otherwise it is skipped;
 *  - a ledger in the settings table (keys d1_writes.<day>.<job>) that these jobs keep.
 */
import type { RemoteD1 } from './remote-d1';

export const D1_FREE_DAILY_ROWS = 100_000;

export const utcDay = (d = new Date()) => d.toISOString().slice(0, 10);

export interface UsageSource {
  db: RemoteD1;
  accountId: string;
  databaseId: string;
  apiToken: string;
  fetchImpl?: typeof fetch;
}

/** Rows written today according to Cloudflare analytics, or null if unavailable (token permission, outage). */
export async function analyticsRowsWritten(o: UsageSource, day = utcDay()): Promise<number | null> {
  const query = `query ($account: string!, $db: string!, $day: Date!) {
    viewer { accounts(filter: { accountTag: $account }) {
      d1AnalyticsAdaptiveGroups(limit: 10000, filter: { databaseId: $db, date_geq: $day, date_leq: $day }) { sum { rowsWritten } }
    } } }`;
  try {
    const res = await (o.fetchImpl ?? fetch)('https://api.cloudflare.com/client/v4/graphql', {
      method: 'POST',
      headers: { authorization: `Bearer ${o.apiToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ query, variables: { account: o.accountId, db: o.databaseId, day } }),
    });
    const json = (await res.json()) as {
      data?: { viewer?: { accounts?: Array<{ d1AnalyticsAdaptiveGroups?: Array<{ sum?: { rowsWritten?: number } }> }> } };
      errors?: unknown[] | null;
    };
    const groups = json.data?.viewer?.accounts?.[0]?.d1AnalyticsAdaptiveGroups;
    if (!res.ok || (json.errors && json.errors.length) || !groups) return null;
    return groups.reduce((s, g) => s + Number(g.sum?.rowsWritten ?? 0), 0);
  } catch {
    return null;
  }
}

/** Rows these jobs recorded for today in the settings-table ledger. */
export async function ledgerRowsWritten(db: RemoteD1, day = utcDay()): Promise<number> {
  const r = await db
    .prepare(`SELECT COALESCE(SUM(CAST(value AS INTEGER)), 0) AS rows FROM settings WHERE key LIKE ?1`)
    .bind(`d1_writes.${day}.%`)
    .first<{ rows: number }>();
  return Number(r?.rows ?? 0);
}

export async function rowsWrittenToday(o: UsageSource): Promise<{ rows: number; analytics: number | null; ledger: number }> {
  const [analytics, ledger] = await Promise.all([analyticsRowsWritten(o), ledgerRowsWritten(o.db)]);
  return { rows: Math.max(analytics ?? 0, ledger), analytics, ledger };
}

/** Add this run's rows to today's ledger and drop entries older than a week. */
export async function recordRowsWritten(db: RemoteD1, job: string, rows: number, day = utcDay()): Promise<void> {
  const weekAgo = utcDay(new Date(Date.now() - 7 * 86_400_000));
  await db.batch([
    db
      .prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(settings.value AS INTEGER) + ?3 AS TEXT), updated_at = datetime('now')`,
      )
      .bind(`d1_writes.${day}.${job}`, String(rows), rows),
    db.prepare(`DELETE FROM settings WHERE key LIKE 'd1_writes.%' AND key < ?1`).bind(`d1_writes.${weekAgo}`),
  ]);
}

/**
 * How many rows a job may write in this run: its own cap, but never past the shared
 * daily budget (default 85k of the 100k D1 Free allowance) minus what is already written today.
 */
export function allowance(opts: { jobCap: number; dailyBudget: number; writtenToday: number }): number {
  return Math.max(0, Math.min(opts.jobCap, opts.dailyBudget - opts.writtenToday));
}

export function envNumber(name: string, fallback: number, min = 0): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && process.env[name] !== '' && process.env[name] !== undefined ? Math.max(v, min) : fallback;
}
