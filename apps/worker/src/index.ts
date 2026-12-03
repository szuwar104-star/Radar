import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import type { AppVariables, Env } from './env';
import { api } from './routes/api';
import { login, logout, requireAuth } from './lib/auth';
import { handleMessage, isPermanent, logJobError } from './jobs/handlers';
import type { JobMessage } from './jobs/messages';
import { runScheduled } from './jobs/scheduler';

const app = new Hono<{ Bindings: Env; Variables: AppVariables }>();

app.use('/api/*', secureHeaders());

// Same-origin in production (assets + API on one Worker). CORS only for explicitly allowed dev origins.
app.use('/api/*', async (c, next) => {
  const allowed = (c.env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!allowed.length) return next();
  return cors({ origin: allowed, credentials: true, allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] })(c, next);
});

// Request rate limiting (Workers Rate Limiting binding, if configured).
app.use('/api/*', async (c, next) => {
  if (c.env.RATE_LIMITER) {
    const key = c.req.header('cf-connecting-ip') ?? 'unknown';
    const { success } = await c.env.RATE_LIMITER.limit({ key });
    if (!success) return c.json({ error: 'Zbyt wiele zapytań' }, 429);
  }
  await next();
});

// Reject cross-site state-changing requests (defence in depth on top of SameSite=Strict).
app.use('/api/*', async (c, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) {
    const origin = c.req.header('origin');
    const allowed = (c.env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim());
    if (origin && origin !== new URL(c.req.url).origin && !allowed.includes(origin)) return c.json({ error: 'Odrzucono zapytanie z innej domeny' }, 403);
  }
  await next();
});

app.get('/api/health', (c) =>
  c.json({
    ok: true,
    time: new Date().toISOString(),
    configured: {
      auth: Boolean(c.env.APP_PASSWORD && c.env.SESSION_SECRET),
      secUserAgent: Boolean(c.env.SEC_USER_AGENT && /@/.test(c.env.SEC_USER_AGENT)),
      anthropic: Boolean(c.env.ANTHROPIC_API_KEY),
      fmp: Boolean(c.env.FMP_API_KEY),
      finnhub: Boolean(c.env.FINNHUB_API_KEY),
    },
  }),
);
app.post('/api/auth/login', login);
app.post('/api/auth/logout', logout);
app.use('/api/*', requireAuth);
app.get('/api/auth/me', (c) => c.json({ owner: c.get('owner') }));
app.route('/api', api);
app.all('/api/*', (c) => c.json({ error: 'Nie znaleziono' }, 404));

// Static assets (built PWA) are served by the [assets] binding; SPA fallback handled there.
app.all('*', async (c) => (c.env.ASSETS ? c.env.ASSETS.fetch(c.req.raw) : c.text('Nie znaleziono', 404)));

export default {
  fetch: app.fetch,

  async queue(batch: MessageBatch<JobMessage>, env: Env): Promise<void> {
    const isDlq = batch.queue.endsWith('-dlq');
    for (const msg of batch.messages) {
      if (isDlq) {
        await logJobError(env, null, msg.body.type, `Przeniesiono do kolejki błędów po ponownych próbach: ${JSON.stringify(msg.body).slice(0, 500)}`, true);
        msg.ack();
        continue;
      }
      try {
        await handleMessage(env, msg.body);
        msg.ack();
      } catch (e) {
        const subject = 'companyId' in msg.body ? String(msg.body.companyId) : msg.body.type;
        await logJobError(env, null, subject, `${msg.body.type}: ${String(e)}`).catch(() => undefined);
        // Never auto-retry paid AI calls; never retry permanent errors.
        if (msg.body.type === 'report.generate' || isPermanent(e)) msg.ack();
        else msg.retry({ delaySeconds: Math.min(30 * 2 ** msg.attempts, 3600) });
      }
    }
  },

  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runScheduled(env, controller.cron));
  },
} satisfies ExportedHandler<Env, JobMessage>;

export { app };
