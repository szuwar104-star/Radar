/**
 * Single-owner authentication.
 *
 * Login compares the submitted password with the APP_PASSWORD secret (constant
 * time) and sets an HttpOnly, Secure, SameSite=Strict cookie containing an
 * HMAC-signed expiry. No user data is stored client-side.
 *
 * For multi-user or SSO, put Cloudflare Access in front of the Worker and map
 * the Access identity to `owner` here (see ARCHITECTURE.md → Security).
 */
import type { Context, MiddlewareHandler } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import type { AppVariables, Env } from '../env';

const COOKIE = 'er_session';
const TTL_SECONDS = 60 * 60 * 24 * 14;
export const OWNER = 'owner';

const enc = new TextEncoder();

async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(data));
  return btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function timingSafeEqual(a: string, b: string): boolean {
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < Math.max(ab.length, bb.length); i++) diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  return diff === 0;
}

export async function createSession(secret: string, now = Date.now()): Promise<string> {
  const exp = Math.floor(now / 1000) + TTL_SECONDS;
  const payload = `${OWNER}.${exp}`;
  return `${payload}.${await hmac(secret, payload)}`;
}

export async function verifySession(secret: string, token: string | undefined, now = Date.now()): Promise<string | null> {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [owner, exp, sig] = parts as [string, string, string];
  if (!timingSafeEqual(sig, await hmac(secret, `${owner}.${exp}`))) return null;
  if (Number(exp) * 1000 < now) return null;
  return owner;
}

export async function login(c: Context<{ Bindings: Env; Variables: AppVariables }>): Promise<Response> {
  const { APP_PASSWORD, SESSION_SECRET } = c.env;
  if (!APP_PASSWORD || !SESSION_SECRET) return c.json({ error: 'Logowanie nie jest skonfigurowane (sekrety APP_PASSWORD / SESSION_SECRET).' }, 503);
  const body = (await c.req.json().catch(() => ({}))) as { password?: unknown };
  if (typeof body.password !== 'string' || !timingSafeEqual(body.password, APP_PASSWORD)) {
    await new Promise((r) => setTimeout(r, 400)); // slow brute force
    return c.json({ error: 'Nieprawidłowe hasło' }, 401);
  }
  setCookie(c, COOKIE, await createSession(SESSION_SECRET), {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === 'https:',
    sameSite: 'Strict',
    path: '/',
    maxAge: TTL_SECONDS,
  });
  return c.json({ ok: true });
}

export function logout(c: Context): Response {
  deleteCookie(c, COOKIE, { path: '/' });
  return c.json({ ok: true });
}

export const requireAuth: MiddlewareHandler<{ Bindings: Env; Variables: AppVariables }> = async (c, next) => {
  const secret = c.env.SESSION_SECRET;
  if (!secret) return c.json({ error: 'Logowanie nie jest skonfigurowane' }, 503);
  const owner = await verifySession(secret, getCookie(c, COOKIE));
  if (!owner) return c.json({ error: 'Brak autoryzacji' }, 401);
  c.set('owner', owner);
  await next();
};
