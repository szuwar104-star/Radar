/**
 * Outbound HTTP with retries, exponential backoff, per-provider pacing and
 * usage accounting. All provider adapters go through `providerFetch`.
 */
import type { Env } from '../env';

export class ProviderError extends Error {
  constructor(
    public provider: string,
    public status: number,
    message: string,
    public retryable: boolean,
  ) {
    super(`[${provider}] ${status}: ${message}`);
  }
}

/** Raised when a provider/plan does not support a capability. Never replaced by invented data. */
export class CapabilityUnavailableError extends Error {
  constructor(
    public provider: string,
    public capability: string,
    reason: string,
  ) {
    super(`${provider} nie dostarcza: ${capability} (${reason})`);
  }
}

export class QuotaExhaustedError extends Error {
  constructor(public provider: string) {
    super(`${provider}: wyczerpano dzienny limit zapytań`);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Minimum spacing between requests per provider within one isolate. */
const lastCall = new Map<string, number>();
export async function pace(provider: string, minIntervalMs: number): Promise<void> {
  const now = Date.now();
  const prev = lastCall.get(provider) ?? 0;
  const wait = prev + minIntervalMs - now;
  lastCall.set(provider, Math.max(now, prev + minIntervalMs));
  if (wait > 0) await sleep(wait);
}

export function backoffMs(attempt: number, base = 500, cap = 15_000): number {
  const exp = Math.min(cap, base * 2 ** attempt);
  return Math.round(exp / 2 + Math.random() * (exp / 2)); // "equal jitter"
}

export const today = () => new Date().toISOString().slice(0, 10);

/** Record a request against the provider's daily usage. */
export async function recordUsage(env: Env, provider: string, kind: 'ok' | 'error' | 'throttled'): Promise<void> {
  const col = kind === 'ok' ? 'requests' : kind === 'error' ? 'errors' : 'throttled';
  await env.DB.prepare(
    `INSERT INTO provider_usage (provider_id, day, requests, errors, throttled) VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT(provider_id, day) DO UPDATE SET ${col} = ${col} + 1${kind !== 'ok' ? ', requests = requests + 1' : ''}`,
  )
    .bind(provider, today(), 1, kind === 'error' ? 1 : 0, kind === 'throttled' ? 1 : 0)
    .run();
  if (kind === 'ok') {
    await env.DB.prepare(`UPDATE data_providers SET last_success_at = datetime('now') WHERE id = ?1`).bind(provider).run();
  }
}

/** Throws QuotaExhaustedError if the provider's daily limit has been reached. */
export async function assertQuota(env: Env, provider: string): Promise<void> {
  const row = await env.DB.prepare(
    `SELECT p.daily_limit AS lim, COALESCE(u.requests, 0) AS used
       FROM data_providers p LEFT JOIN provider_usage u ON u.provider_id = p.id AND u.day = ?2
      WHERE p.id = ?1`,
  )
    .bind(provider, today())
    .first<{ lim: number | null; used: number }>();
  if (row?.lim != null && row.used >= row.lim) throw new QuotaExhaustedError(provider);
}

export interface ProviderFetchOptions {
  provider: string;
  minIntervalMs: number;
  headers?: Record<string, string>;
  maxAttempts?: number;
  /** Redact secrets from URLs in error messages */
  redact?: string[];
  checkQuota?: boolean;
}

export async function providerFetch(env: Env, url: string, opts: ProviderFetchOptions): Promise<Response> {
  const maxAttempts = opts.maxAttempts ?? 4;
  if (opts.checkQuota !== false) await assertQuota(env, opts.provider);
  const safeUrl = (opts.redact ?? []).reduce((u, s) => (s ? u.split(s).join('***') : u), url);
  let lastErr: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    await pace(opts.provider, opts.minIntervalMs);
    let res: Response;
    try {
      res = await fetch(url, { headers: { Accept: 'application/json', ...opts.headers } });
    } catch (e) {
      lastErr = e;
      await recordUsage(env, opts.provider, 'error');
      await sleep(backoffMs(attempt));
      continue;
    }
    if (res.ok) {
      await recordUsage(env, opts.provider, 'ok');
      return res;
    }
    if (res.status === 429 || res.status >= 500) {
      await recordUsage(env, opts.provider, res.status === 429 ? 'throttled' : 'error');
      const retryAfter = Number(res.headers.get('retry-after'));
      lastErr = new ProviderError(opts.provider, res.status, safeUrl, true);
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 30_000) : backoffMs(attempt));
      continue;
    }
    await recordUsage(env, opts.provider, 'error');
    const body = (await res.text()).slice(0, 300);
    await env.DB.prepare(`UPDATE data_providers SET last_error_at = datetime('now'), last_error = ?2 WHERE id = ?1`)
      .bind(opts.provider, `${res.status} ${body}`.slice(0, 500))
      .run();
    throw new ProviderError(opts.provider, res.status, `${safeUrl} → ${body}`, false);
  }
  throw lastErr instanceof Error ? lastErr : new ProviderError(opts.provider, 0, safeUrl, true);
}

/** Parse JSON defensively: provider responses are untrusted input. */
export async function readJson<T>(res: Response, maxBytes = 50_000_000): Promise<T> {
  const len = Number(res.headers.get('content-length') ?? '0');
  if (len > maxBytes) throw new Error(`Response too large: ${len} bytes`);
  const text = await res.text();
  if (text.length > maxBytes) throw new Error(`Response too large: ${text.length} bytes`);
  return JSON.parse(text) as T;
}
