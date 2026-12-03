import { FIELD_BY_KEY, fmtByUnit } from '@equity-radar/core';
import type { Env } from '../env';

/**
 * Alert rule types (params_json):
 *  metric_threshold: { metric: 'revenueGrowthYoY', op: 'gt'|'lt', value: 0.25 }
 *  metric_change:    { metric: 'grossMargin', minChange: 0.05 }   — vs value at last evaluation
 *  signal:           { signalTypes?: string[] }                    — any new growth signal
 *  new_filing:       { forms?: string[] }                          — e.g. ['10-Q','10-K','8-K']
 *  score_change:     { scoreType: 'growth', minChange: 10 }
 * Rules apply to a single company or to every company in a watchlist.
 */
interface AlertRow {
  id: number;
  company_id: number | null;
  watchlist_id: number | null;
  rule_type: string;
  params_json: string;
  last_evaluated_at: string | null;
}

const SCORE_PL: Record<string, string> = { growth: 'wzrost', quality: 'jakość', valuation: 'wycena', risk: 'ryzyko', composite: 'priorytet' };

export async function evaluateAlerts(env: Env): Promise<number> {
  const db = env.DB;
  const { results: alerts } = await db.prepare(`SELECT * FROM alerts WHERE enabled = 1`).all<AlertRow>();
  let fired = 0;
  for (const a of alerts) {
    const params = JSON.parse(a.params_json) as Record<string, unknown>;
    const companyIds = a.company_id
      ? [a.company_id]
      : (await db.prepare(`SELECT company_id FROM watchlist_items WHERE watchlist_id = ?1`).bind(a.watchlist_id).all<{ company_id: number }>()).results.map((r) => r.company_id);
    const since = a.last_evaluated_at ?? '1970-01-01';
    const events: Array<{ companyId: number; key: string; message: string; payload: unknown }> = [];

    for (const cid of companyIds) {
      if (a.rule_type === 'metric_threshold') {
        const metric = String(params.metric);
        const m = await db.prepare(`SELECT value, period_end FROM financial_metrics WHERE company_id = ?1 AND metric_key = ?2`).bind(cid, metric).first<{ value: number | null; period_end: string | null }>();
        if (m?.value == null) continue; // unavailable → never fires
        const v = Number(params.value);
        const hit = params.op === 'lt' ? m.value < v : m.value > v;
        const unit = FIELD_BY_KEY.get(metric)?.unit ?? 'number';
        if (hit) events.push({ companyId: cid, key: `${metric}|${m.period_end}`, message: `${FIELD_BY_KEY.get(metric)?.label ?? metric}: ${fmtByUnit(m.value, unit)} (${params.op === 'lt' ? '<' : '>'} ${fmtByUnit(v, unit)}) za okres kończący się ${m.period_end}`, payload: { value: m.value } });
      } else if (a.rule_type === 'signal') {
        const types = Array.isArray(params.signalTypes) ? (params.signalTypes as string[]) : null;
        const { results } = await db.prepare(`SELECT id, signal_type, explanation, period_end FROM growth_signals WHERE company_id = ?1 AND detected_at > ?2`).bind(cid, since).all<{ id: number; signal_type: string; explanation: string; period_end: string }>();
        for (const s of results) if (!types || types.includes(s.signal_type)) events.push({ companyId: cid, key: `signal|${s.id}`, message: s.explanation, payload: s });
      } else if (a.rule_type === 'new_filing') {
        const forms = Array.isArray(params.forms) ? (params.forms as string[]) : ['10-K', '10-Q', '8-K'];
        const { results } = await db.prepare(`SELECT accession, form, filed_at, url FROM company_filings WHERE company_id = ?1 AND filed_at > ?2`).bind(cid, since.slice(0, 10)).all<{ accession: string; form: string; filed_at: string; url: string }>();
        for (const f of results) if (forms.includes(f.form)) events.push({ companyId: cid, key: `filing|${f.accession}`, message: `Nowy raport ${f.form} złożony ${f.filed_at}`, payload: f });
      } else if (a.rule_type === 'score_change') {
        const t = String(params.scoreType);
        const { results } = await db.prepare(`SELECT day, value FROM score_history WHERE company_id = ?1 AND score_type = ?2 ORDER BY day DESC LIMIT 2`).bind(cid, t).all<{ day: string; value: number | null }>();
        const [now, prev] = results;
        if (now?.value != null && prev?.value != null && Math.abs(now.value - prev.value) >= Number(params.minChange ?? 10))
          events.push({ companyId: cid, key: `score|${t}|${now.day}`, message: `Ocena (${SCORE_PL[t] ?? t}) zmieniła się z ${prev.value} na ${now.value}`, payload: { prev, now } });
      } else if (a.rule_type === 'metric_change') {
        const metric = String(params.metric);
        const field = FIELD_BY_KEY.get(metric);
        if (!field) continue;
        // Compare current value with the value stored in the alert's own state.
        const state = (params.state as Record<string, number> | undefined) ?? {};
        const m = await db.prepare(`SELECT value FROM financial_metrics WHERE company_id = ?1 AND metric_key = ?2`).bind(cid, metric).first<{ value: number | null }>();
        if (m?.value == null) continue;
        const prev = state[String(cid)];
        if (prev !== undefined && Math.abs(m.value - prev) >= Number(params.minChange))
          events.push({ companyId: cid, key: `${metric}|${m.value}`, message: `${field.label}: zmiana z ${fmtByUnit(prev, field.unit)} na ${fmtByUnit(m.value, field.unit)}`, payload: { prev, now: m.value } });
        state[String(cid)] = m.value;
        params.state = state;
      }
    }
    const stmts = events.map((e) =>
      db.prepare(`INSERT INTO alert_events (alert_id, company_id, dedupe_key, message, payload_json) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT DO NOTHING RETURNING id`).bind(a.id, e.companyId, e.key, e.message, JSON.stringify(e.payload)),
    );
    stmts.push(db.prepare(`UPDATE alerts SET last_evaluated_at = datetime('now'), params_json = ?2 WHERE id = ?1`).bind(a.id, JSON.stringify(params)));
    const res = await db.batch(stmts);
    fired += res.slice(0, events.length).reduce((n, r) => n + r.results.length, 0);
  }
  return fired;
}
