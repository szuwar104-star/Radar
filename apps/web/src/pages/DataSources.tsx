import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { Badge, Button, Empty, ErrorBox, Input, Loading, Num, Panel } from '../components/ui';

interface Status {
  today: string;
  providers: Array<{ id: string; name: string; enabled: number; plan: string; daily_limit: number | null; minute_limit: number | null; licence_note: string; last_success_at: string | null; last_error_at: string | null; last_error: string | null; live?: { capabilities: Record<string, { status: string; note?: string }> } }>;
  usage: Array<{ provider_id: string; day: string; requests: number; errors: number; throttled: number }>;
  jobs: Array<{ id: number; kind: string; status: string; total: number | null; processed: number; failed: number; created_at: string; updated_at: string; error: string | null }>;
  errors: Array<{ id: number; provider_id: string | null; subject: string; message: string; dead_lettered: number; created_at: string }>;
  aiUsage: Array<{ day: string; reports: number; input_tokens: number; output_tokens: number; cost_usd: number }>;
  queueNote: string;
}

const tone = (s: string) => (s === 'available' ? 'pos' : s === 'unverified' ? 'warn' : s === 'not_configured' ? 'info' : 'neutral') as 'pos';

export default function DataSources() {
  const qc = useQueryClient();
  const { data, error } = useQuery({ queryKey: ['admin'], queryFn: () => api<Status>('/admin/status'), refetchInterval: 20_000 });
  const [limit, setLimit] = useState('50');
  const universe = useMutation({ mutationFn: () => api<{ jobId: number }>('/admin/import/universe', { method: 'POST' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['admin'] }) });
  const fundamentals = useMutation({ mutationFn: () => api<{ jobId: number; queued: number }>('/admin/import/fundamentals', { method: 'POST', json: { limit: Number(limit) } }), onSuccess: () => qc.invalidateQueries({ queryKey: ['admin'] }) });
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const caps = ['universe', 'profile', 'quote', 'historicalPrices', 'financials', 'news', 'insider', 'filings', 'peers'];
  const todayUsage = (id: string) => data.usage.find((u) => u.provider_id === id && u.day === data.today);

  return (
    <div className="flex flex-col gap-3">
      <div>
        <h1 className="text-base font-semibold">Data Sources</h1>
        <p className="text-2xs text-faint">Capabilities reflect what each provider can supply under its configured plan. “Unverified” endpoints are integrated but must be confirmed against your account. Unavailable capabilities are never filled with invented data.</p>
      </div>

      <Panel title="Imports">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Button onClick={() => universe.mutate()} disabled={universe.isPending}>Import SEC company universe</Button>
          <span className="text-faint">then</span>
          <Input value={limit} onChange={(e) => setLimit(e.target.value)} className="w-20" inputMode="numeric" aria-label="Number of companies" />
          <Button onClick={() => fundamentals.mutate()} disabled={fundamentals.isPending}>Import fundamentals (oldest first)</Button>
          {fundamentals.data && <span className="text-2xs text-pos">Queued {fundamentals.data.queued} companies (job {fundamentals.data.jobId})</span>}
          {universe.data && <span className="text-2xs text-pos">Universe job {universe.data.jobId} queued</span>}
        </div>
        {(universe.error || fundamentals.error) && <div className="mt-2"><ErrorBox error={universe.error ?? fundamentals.error} /></div>}
        <p className="mt-2 text-2xs text-faint">SEC requests are paced at 8/s with a declared User-Agent. Scheduled refreshes run daily; watched companies are prioritised.</p>
      </Panel>

      <Panel dense title="Providers">
        <div className="scroll-thin overflow-auto">
          <table className="dt">
            <thead>
              <tr>
                <th>Provider</th>
                <th>Plan</th>
                <th className="r">Today</th>
                <th className="r">Limit</th>
                {caps.map((c) => <th key={c}>{c}</th>)}
                <th>Last success</th>
                <th>Last error</th>
              </tr>
            </thead>
            <tbody>
              {data.providers.map((p) => {
                const u = todayUsage(p.id);
                return (
                  <tr key={p.id}>
                    <td title={p.licence_note}><span className="font-medium">{p.name}</span><div className="max-w-[220px] truncate text-2xs text-faint">{p.licence_note}</div></td>
                    <td>{p.plan}</td>
                    <td className="r num">{u ? `${u.requests}${u.errors ? ` (${u.errors} err)` : ''}${u.throttled ? ` (${u.throttled} 429)` : ''}` : '0'}</td>
                    <td className="r num">{p.daily_limit ? `${p.daily_limit}/d` : p.minute_limit ? `${p.minute_limit}/min` : '—'}</td>
                    {caps.map((c) => {
                      const s = p.live?.capabilities[c];
                      return <td key={c}>{s && s.status !== 'unavailable' ? <Badge tone={tone(s.status)} title={s.note}>{s.status.replace('_', ' ')}</Badge> : <span className="text-faint">—</span>}</td>;
                    })}
                    <td className="num text-faint">{p.last_success_at?.slice(0, 16) ?? '—'}</td>
                    <td className="max-w-[200px] truncate text-2xs text-neg" title={p.last_error ?? ''}>{p.last_error ?? ''}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel dense title="Jobs" subtitle={data.queueNote}>
          {data.jobs.length === 0 ? <div className="p-3"><Empty>No jobs yet.</Empty></div> : (
            <table className="dt">
              <thead><tr><th>#</th><th>Kind</th><th>Status</th><th className="r">Progress</th><th>Updated</th></tr></thead>
              <tbody>
                {data.jobs.map((j) => (
                  <tr key={j.id}>
                    <td className="num">{j.id}</td>
                    <td>{j.kind}</td>
                    <td><Badge tone={j.status === 'done' ? 'pos' : j.status === 'failed' ? 'neg' : 'warn'}>{j.status}</Badge></td>
                    <td className="r num">{j.processed}{j.total ? ` / ${j.total}` : ''}{j.failed ? ` (${j.failed} failed)` : ''}</td>
                    <td className="num text-faint">{j.updated_at.slice(0, 16)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
        <Panel dense title="Recent errors">
          {data.errors.length === 0 ? <div className="p-3"><Empty>No errors.</Empty></div> : (
            <ul className="divide-y divide-line">
              {data.errors.map((e) => (
                <li key={e.id} className="px-3 py-1.5 text-2xs">
                  <span className="num text-faint">{e.created_at.slice(0, 16)}</span> {e.dead_lettered ? <Badge tone="neg">dead-letter</Badge> : null} <span className="font-medium">{e.subject}</span>
                  <div className="truncate text-muted" title={e.message}>{e.message}</div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel dense title="Claude API usage (daily)">
        {data.aiUsage.length === 0 ? <div className="p-3"><Empty>No AI usage.</Empty></div> : (
          <table className="dt">
            <thead><tr><th>Day</th><th className="r">Reports</th><th className="r">Input tokens</th><th className="r">Output tokens</th><th className="r">Cost</th></tr></thead>
            <tbody>
              {data.aiUsage.map((u) => (
                <tr key={u.day}>
                  <td className="num">{u.day}</td>
                  <td className="r num">{u.reports}</td>
                  <td className="r num">{u.input_tokens.toLocaleString()}</td>
                  <td className="r num">{u.output_tokens.toLocaleString()}</td>
                  <td className="r"><Num value={u.cost_usd} unit="money" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    </div>
  );
}
