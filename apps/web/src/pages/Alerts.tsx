import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { SCREENER_FIELDS, METRIC_KEYS } from '@equity-radar/core';
import { api } from '../lib/api';
import { scaleFor } from '../lib/screener';
import { Badge, Button, Empty, ErrorBox, Input, Loading, Panel, Select } from '../components/ui';

const METRIC_FIELDS = SCREENER_FIELDS.filter((f) => (METRIC_KEYS as readonly string[]).includes(f.key) && f.unit !== 'text');

interface AlertsResp {
  alerts: Array<{ id: number; rule_type: string; params: Record<string, unknown>; enabled: number; symbol: string | null; watchlist_name: string | null; last_evaluated_at: string | null }>;
  events: Array<{ id: number; message: string; triggered_at: string; read_at: string | null; symbol: string | null }>;
}

function describe(a: AlertsResp['alerts'][number]): string {
  const p = a.params;
  const f = SCREENER_FIELDS.find((x) => x.key === p.metric);
  const s = f ? scaleFor(f.key) : { factor: 1, suffix: '' };
  switch (a.rule_type) {
    case 'metric_threshold':
      return `${f?.label ?? p.metric} ${p.op === 'lt' ? '<' : '>'} ${+(Number(p.value) / s.factor).toPrecision(6)}${s.suffix}`;
    case 'metric_change':
      return `${f?.label ?? p.metric} moves by ≥ ${+(Number(p.minChange) / s.factor).toPrecision(6)}${s.suffix}`;
    case 'signal':
      return 'New growth signal';
    case 'new_filing':
      return `New filing (${((p.forms as string[]) ?? ['10-K', '10-Q', '8-K']).join(', ')})`;
    case 'score_change':
      return `${String(p.scoreType)} score changes by ≥ ${String(p.minChange)}`;
    default:
      return a.rule_type;
  }
}

export default function Alerts() {
  const qc = useQueryClient();
  const { data, error } = useQuery({ queryKey: ['alerts'], queryFn: () => api<AlertsResp>('/alerts') });
  const wls = useQuery({ queryKey: ['watchlists'], queryFn: () => api<{ watchlists: Array<{ id: number; name: string }> }>('/watchlists') });
  const [target, setTarget] = useState<'watchlist' | 'company'>('watchlist');
  const [q, setQ] = useState('');
  const search = useQuery({ queryKey: ['search', q], enabled: q.length > 0, queryFn: () => api<{ results: Array<{ id: number; symbol: string; name: string }> }>(`/companies/search?q=${encodeURIComponent(q)}`) });
  const [f, setF] = useState({ targetId: 0, ruleType: 'metric_threshold', metric: 'revenueGrowthYoY', op: 'gt', value: '', scoreType: 'growth', minChange: '' });

  const markRead = useMutation({ mutationFn: () => api('/alerts/events/read', { method: 'POST' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['alerts'] }) });
  useEffect(() => {
    if (data?.events.some((e) => !e.read_at)) {
      const t = setTimeout(() => markRead.mutate(), 3000);
      return () => clearTimeout(t);
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const create = useMutation({
    mutationFn: () => {
      const s = scaleFor(f.metric);
      const params: Record<string, unknown> =
        f.ruleType === 'metric_threshold'
          ? { metric: f.metric, op: f.op, value: Number(f.value) * s.factor }
          : f.ruleType === 'metric_change'
            ? { metric: f.metric, minChange: Number(f.minChange) * s.factor }
            : f.ruleType === 'score_change'
              ? { scoreType: f.scoreType, minChange: Number(f.minChange) }
              : {};
      return api('/alerts', { method: 'POST', json: { ruleType: f.ruleType, params, ...(target === 'watchlist' ? { watchlistId: f.targetId } : { companyId: f.targetId }) } });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['alerts'] }),
  });
  const toggle = useMutation({ mutationFn: (x: { id: number; enabled: boolean }) => api(`/alerts/${x.id}`, { method: 'PATCH', json: { enabled: x.enabled } }), onSuccess: () => qc.invalidateQueries({ queryKey: ['alerts'] }) });
  const del = useMutation({ mutationFn: (id: number) => api(`/alerts/${id}`, { method: 'DELETE' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['alerts'] }) });
  const metricUnit = scaleFor(f.metric).suffix;

  return (
    <div className="flex flex-col gap-3">
      <div>
        <h1 className="text-base font-semibold">Alerts</h1>
        <p className="text-2xs text-faint">Evaluated after the daily data refresh (Cloudflare Cron). Unavailable metrics never trigger an alert.</p>
      </div>
      {error && <ErrorBox error={error} />}
      <Panel title="New alert">
        <div className="flex flex-wrap items-center gap-2">
          <Select value={target} onChange={(e) => (setTarget(e.target.value as typeof target), setF({ ...f, targetId: 0 }))}>
            <option value="watchlist">Watchlist</option>
            <option value="company">Company</option>
          </Select>
          {target === 'watchlist' ? (
            <Select value={f.targetId} onChange={(e) => setF({ ...f, targetId: Number(e.target.value) })} className="w-44">
              <option value={0}>Select watchlist…</option>
              {wls.data?.watchlists.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </Select>
          ) : (
            <>
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find company" className="w-36" />
              <Select value={f.targetId} onChange={(e) => setF({ ...f, targetId: Number(e.target.value) })} className="w-52">
                <option value={0}>Select…</option>
                {search.data?.results.map((r) => <option key={r.id} value={r.id}>{r.symbol} — {r.name}</option>)}
              </Select>
            </>
          )}
          <Select value={f.ruleType} onChange={(e) => setF({ ...f, ruleType: e.target.value })}>
            <option value="metric_threshold">Metric crosses threshold</option>
            <option value="metric_change">Metric changes by</option>
            <option value="signal">New growth signal</option>
            <option value="new_filing">New 10-K / 10-Q / 8-K</option>
            <option value="score_change">Score changes by</option>
          </Select>
          {(f.ruleType === 'metric_threshold' || f.ruleType === 'metric_change') && (
            <Select value={f.metric} onChange={(e) => setF({ ...f, metric: e.target.value })} className="w-44">
              {METRIC_FIELDS.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
            </Select>
          )}
          {f.ruleType === 'metric_threshold' && (
            <>
              <Select value={f.op} onChange={(e) => setF({ ...f, op: e.target.value })} className="w-14">
                <option value="gt">&gt;</option>
                <option value="lt">&lt;</option>
              </Select>
              <Input value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} className="w-20" inputMode="decimal" placeholder="value" />
              <span className="text-2xs text-faint">{metricUnit}</span>
            </>
          )}
          {f.ruleType === 'score_change' && (
            <Select value={f.scoreType} onChange={(e) => setF({ ...f, scoreType: e.target.value })}>
              {['growth', 'quality', 'valuation', 'risk'].map((s) => <option key={s}>{s}</option>)}
            </Select>
          )}
          {(f.ruleType === 'metric_change' || f.ruleType === 'score_change') && (
            <>
              <Input value={f.minChange} onChange={(e) => setF({ ...f, minChange: e.target.value })} className="w-20" inputMode="decimal" placeholder="change" />
              <span className="text-2xs text-faint">{f.ruleType === 'score_change' ? 'points' : metricUnit}</span>
            </>
          )}
          <Button
            variant="primary"
            disabled={!f.targetId || (f.ruleType === 'metric_threshold' && f.value === '') || ((f.ruleType === 'metric_change' || f.ruleType === 'score_change') && f.minChange === '')}
            onClick={() => create.mutate()}
          >
            Create
          </Button>
        </div>
        {create.error && <div className="mt-2"><ErrorBox error={create.error} /></div>}
      </Panel>
      <div className="grid gap-3 lg:grid-cols-2">
        <Panel dense title="Rules">
          {!data ? <Loading /> : data.alerts.length === 0 ? <div className="p-3"><Empty>No alert rules.</Empty></div> : (
            <table className="dt">
              <thead><tr><th>Target</th><th>Rule</th><th>Last checked</th><th>Enabled</th><th /></tr></thead>
              <tbody>
                {data.alerts.map((a) => (
                  <tr key={a.id}>
                    <td>{a.symbol ? <Link to={`/company/${a.symbol}`} className="num text-accent">{a.symbol}</Link> : <Badge>{a.watchlist_name}</Badge>}</td>
                    <td>{describe(a)}</td>
                    <td className="num text-faint">{a.last_evaluated_at?.slice(0, 16) ?? 'never'}</td>
                    <td><input type="checkbox" checked={a.enabled === 1} onChange={(e) => toggle.mutate({ id: a.id, enabled: e.target.checked })} aria-label="Enabled" /></td>
                    <td><Button size="sm" variant="ghost" onClick={() => del.mutate(a.id)} aria-label="Delete">✕</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
        <Panel dense title="Triggered">
          {!data ? <Loading /> : data.events.length === 0 ? <div className="p-3"><Empty>Nothing triggered yet.</Empty></div> : (
            <ul className="divide-y divide-line">
              {data.events.map((e) => (
                <li key={e.id} className="flex gap-2 px-3 py-1.5 text-xs">
                  {!e.read_at && <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />}
                  <span className="num w-14 shrink-0 font-semibold">{e.symbol}</span>
                  <span className="text-muted">{e.message}</span>
                  <span className="num ml-auto shrink-0 text-2xs text-faint">{e.triggered_at.slice(0, 10)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
