import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { FIELD_BY_KEY } from '@equity-radar/core';
import { api } from '../lib/api';
import type { CompanyDetail } from '../lib/types';
import { Button, ErrorBox, Input, Loading, Num, Panel, ScoreBar } from '../components/ui';
import { toggleTheme } from '../components/Layout';

export function Login({ onDone }: { onDone: () => void }) {
  const [pw, setPw] = useState('');
  const login = useMutation({ mutationFn: () => api('/auth/login', { method: 'POST', json: { password: pw } }), onSuccess: onDone });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    login.mutate();
  };
  return (
    <div className="flex h-full items-center justify-center p-4">
      <form onSubmit={submit} className="w-full max-w-xs rounded-md border border-line bg-panel p-4">
        <div className="mb-3 text-sm font-semibold tracking-tight">EQUITY RADAR</div>
        <label className="mb-1 block text-2xs uppercase tracking-wide text-faint" htmlFor="pw">Password</label>
        <Input id="pw" type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} className="mb-3 w-full" autoFocus />
        <Button variant="primary" type="submit" disabled={!pw || login.isPending} className="w-full justify-center">Sign in</Button>
        {login.error && <div className="mt-3"><ErrorBox error={login.error} /></div>}
      </form>
    </div>
  );
}

const SETTING_LABELS: Record<string, string> = {
  'ai.monthly_budget_usd': 'AI monthly budget (USD)',
  'ai.model': 'Claude model identifier',
  'ai.max_output_tokens': 'Max output tokens per report',
  'sync.fundamentals_per_day': 'Fundamentals refreshed per day',
  'sync.eod_quotes_per_day': 'End-of-day quotes per day',
};

export function Settings() {
  const qc = useQueryClient();
  const { data, error } = useQuery({ queryKey: ['settings'], queryFn: () => api<{ settings: Array<{ key: string; value: string }>; editable: string[] }>('/settings') });
  const health = useQuery({ queryKey: ['health'], queryFn: () => api<{ configured: Record<string, boolean> }>('/health') });
  const [edits, setEdits] = useState<Record<string, string>>({});
  const save = useMutation({ mutationFn: () => api('/settings', { method: 'PUT', json: edits }), onSuccess: () => (setEdits({}), qc.invalidateQueries({ queryKey: ['settings'] })) });
  const logout = useMutation({ mutationFn: () => api('/auth/logout', { method: 'POST' }), onSuccess: () => window.location.reload() });
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  return (
    <div className="flex max-w-3xl flex-col gap-3">
      <h1 className="text-base font-semibold">Settings</h1>
      <Panel title="Application settings" actions={<Button variant="primary" disabled={!Object.keys(edits).length || save.isPending} onClick={() => save.mutate()}>Save</Button>}>
        <div className="grid gap-2">
          {data.editable.map((k) => {
            const cur = data.settings.find((s) => s.key === k)?.value ?? '';
            return (
              <label key={k} className="flex items-center justify-between gap-3 text-xs">
                <span className="text-muted">{SETTING_LABELS[k] ?? k}</span>
                <Input value={edits[k] ?? cur} onChange={(e) => setEdits({ ...edits, [k]: e.target.value })} className="w-56" />
              </label>
            );
          })}
        </div>
        {save.error && <div className="mt-2"><ErrorBox error={save.error} /></div>}
      </Panel>
      <Panel title="Server configuration" subtitle="Secrets are stored as Cloudflare Worker secrets and never sent to the browser. Only their presence is shown.">
        <div className="grid grid-cols-2 gap-1 text-xs sm:grid-cols-3">
          {Object.entries(health.data?.configured ?? {}).map(([k, v]) => (
            <span key={k} className={v ? 'text-pos' : 'text-warn'}>{v ? '✓' : '✗'} {k}</span>
          ))}
        </div>
      </Panel>
      <Panel title="Session & display">
        <div className="flex gap-2">
          <Button onClick={toggleTheme}>Toggle dark / light</Button>
          <Button variant="danger" onClick={() => logout.mutate()}>Sign out</Button>
        </div>
      </Panel>
    </div>
  );
}

const COMPARE_KEYS = ['marketCap', 'revenueGrowthYoY', 'revenueCagr3y', 'grossMargin', 'operatingMargin', 'fcfMargin', 'roic', 'netDebtToEbitda', 'pe', 'evToSales', 'evToEbitda', 'fcfYield', 'sharesGrowthYoY', 'sbcToRevenue'];

export function Compare() {
  const [params] = useSearchParams();
  const ids = (params.get('ids') ?? '').split(',').filter((x) => /^\d+$/.test(x)).slice(0, 6);
  const results = useQueries({ queries: ids.map((id) => ({ queryKey: ['company', id], queryFn: () => api<CompanyDetail>(`/companies/${id}`) })) });
  if (results.some((r) => r.isLoading)) return <Loading />;
  const cos = results.map((r) => r.data).filter((x): x is CompanyDetail => !!x);
  return (
    <div className="flex flex-col gap-3">
      <h1 className="text-base font-semibold">Compare</h1>
      <Panel dense>
        <div className="scroll-thin overflow-auto">
          <table className="dt">
            <thead>
              <tr>
                <th>Metric</th>
                {cos.map((c) => (
                  <th key={c.company.id} className="r">
                    <Link to={`/company/${c.securities[0]?.symbol}`} className="text-accent">{c.securities[0]?.symbol}</Link>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {COMPARE_KEYS.map((k) => (
                <tr key={k}>
                  <td className="text-muted">{FIELD_BY_KEY.get(k)?.label}</td>
                  {cos.map((c) => {
                    const m = c.metrics.find((x) => x.metric_key === k);
                    return <td key={c.company.id} className="r"><Num value={m?.value ?? null} unit={FIELD_BY_KEY.get(k)!.unit} reason={m?.reason} title={m?.method} /></td>;
                  })}
                </tr>
              ))}
              {(['growth', 'quality', 'valuation', 'risk'] as const).map((t) => (
                <tr key={t}>
                  <td className="text-muted">{t[0]!.toUpperCase() + t.slice(1)} score</td>
                  {cos.map((c) => <td key={c.company.id} className="r"><ScoreBar value={c.scores.find((s) => s.score_type === t)?.value ?? null} risk={t === 'risk'} /></td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

export function NotFound() {
  return (
    <div className="p-6 text-sm">
      Page not found. <Link to="/" className="text-accent">Back to overview</Link>
    </div>
  );
}
