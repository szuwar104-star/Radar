import type { JobMessage } from './jobs/messages';

export interface Env {
  DB: D1Database;
  /** Optional: without R2, AI report documents are stored in D1 and raw SEC files are not archived. */
  BUCKET?: R2Bucket;
  JOBS: Queue<JobMessage>;
  ASSETS?: Fetcher;
  RATE_LIMITER?: RateLimit;

  // vars (wrangler.toml)
  SEC_USER_AGENT: string; // "AppName contact@example.com" — required by SEC fair-access policy
  ALLOWED_ORIGINS?: string; // comma-separated, for local dev only
  AI_MODEL?: string; // default model id; overridable in settings table

  // secrets (wrangler secret put …) — never sent to the browser
  APP_PASSWORD?: string;
  SESSION_SECRET?: string;
  ANTHROPIC_API_KEY?: string;
  FMP_API_KEY?: string;
  FINNHUB_API_KEY?: string;
  ALPHAVANTAGE_API_KEY?: string;
  TWELVEDATA_API_KEY?: string;
  EODHD_API_KEY?: string;
}

export interface AppVariables {
  owner: string;
}
