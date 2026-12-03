import type { Env } from '../env';

/**
 * Document storage that uses R2 when the BUCKET binding exists and falls back to
 * the D1 `blobs` table otherwise, so the app runs without enabling R2.
 * D1 rows are limited to ~2 MB, so only small documents (AI report context and
 * output, tens of KB) belong here; large raw archives are R2-only (see hasR2).
 */
export const hasR2 = (env: Env): boolean => Boolean(env.BUCKET);

export async function putBlob(env: Env, key: string, body: string, contentType = 'application/json'): Promise<void> {
  if (env.BUCKET) {
    await env.BUCKET.put(key, body, { httpMetadata: { contentType } });
    return;
  }
  await env.DB.prepare(
    `INSERT INTO blobs (key, body, content_type) VALUES (?1, ?2, ?3)
     ON CONFLICT(key) DO UPDATE SET body = excluded.body, content_type = excluded.content_type, created_at = datetime('now')`,
  ).bind(key, body, contentType).run();
}

export async function getBlob(env: Env, key: string): Promise<string | null> {
  if (env.BUCKET) {
    const obj = await env.BUCKET.get(key);
    return obj ? await obj.text() : null;
  }
  const row = await env.DB.prepare(`SELECT body FROM blobs WHERE key = ?1`).bind(key).first<{ body: string }>();
  return row?.body ?? null;
}
