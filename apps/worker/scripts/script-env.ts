/**
 * Shared setup for the jobs that run outside the Worker (GitHub Actions, or locally):
 * configuration from the environment, a RemoteD1 connection, and an Env whose queue
 * collects follow-up messages so the script can run them itself.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Env } from '../src/env';
import type { JobMessage } from '../src/jobs/messages';
import { RemoteD1 } from './remote-d1';

const here = dirname(fileURLToPath(import.meta.url));
const toml = readFileSync(join(here, '..', 'wrangler.toml'), 'utf8');
const fromToml = (key: string) => toml.match(new RegExp(`^${key}\\s*=\\s*"([^"]+)"`, 'm'))?.[1];

export interface ScriptContext {
  db: RemoteD1;
  env: Env;
  /** Messages the handlers queued (e.g. company.compute); run them in the script. */
  pending: JobMessage[];
  accountId: string;
  databaseId: string;
  apiToken: string;
}

export function scriptContext(): ScriptContext {
  const apiToken = process.env.D1_API_TOKEN;
  const accountId = process.env.CF_ACCOUNT_ID;
  const databaseId = process.env.D1_DATABASE_ID || fromToml('database_id');
  const userAgent = process.env.SEC_USER_AGENT || fromToml('SEC_USER_AGENT');
  if (!apiToken || !accountId || !databaseId || !userAgent) {
    console.error('Missing configuration: D1_API_TOKEN, CF_ACCOUNT_ID, D1_DATABASE_ID and SEC_USER_AGENT are required.');
    process.exit(1);
  }
  const db = new RemoteD1({ accountId, databaseId, apiToken });
  const pending: JobMessage[] = [];
  const env = {
    DB: db as unknown as D1Database,
    // No raw archive from here: downloaded files are parsed and discarded.
    BUCKET: { put: async () => null, get: async () => null } as unknown as R2Bucket,
    JOBS: {
      send: async (body: JobMessage) => void pending.push(body),
      sendBatch: async (msgs: Array<{ body: JobMessage }>) => void pending.push(...msgs.map((m) => m.body)),
    } as unknown as Queue<JobMessage>,
    SEC_USER_AGENT: userAgent,
    FMP_API_KEY: process.env.FMP_API_KEY || undefined,
    FINNHUB_API_KEY: process.env.FINNHUB_API_KEY || undefined,
  } as unknown as Env;
  return { db, env, pending, accountId, databaseId, apiToken };
}
