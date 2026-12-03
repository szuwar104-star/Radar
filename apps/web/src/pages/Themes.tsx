import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { Badge, Button, Empty, ErrorBox, Input, Loading, Num, Panel, ScoreBar, Select } from '../components/ui';

interface Theme {
  id: number;
  slug: string;
  name: string;
  thesis: string | null;
  value_chain_json: string;
  risks: string | null;
  verified: number;
  candidates: number;
}

export function ThemesList() {
  const { data, error } = useQuery({ queryKey: ['themes'], queryFn: () => api<{ themes: Theme[] }>('/themes') });
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  return (
    <div className="flex flex-col gap-3">
      <div>
        <h1 className="text-base font-semibold">Themes</h1>
        <p className="text-2xs text-faint">A company is linked to a theme only with written evidence and a source (filing, segment disclosure, report). Keyword matches in names or descriptions are not accepted as exposure.</p>
      </div>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {data.themes.map((t) => (
          <Link key={t.id} to={`/themes/${t.slug}`} className="rounded-md border border-line bg-panel p-3 hover:border-faint">
            <div className="flex items-center justify-between">
              <span className="font-medium">{t.name}</span>
              <span className="flex gap-1">
                <Badge tone="pos">{t.verified} verified</Badge>
                <Badge>{t.candidates} candidates</Badge>
              </span>
            </div>
            <p className="mt-1 line-clamp-2 text-xs text-muted">{t.thesis}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}

export function ThemeDetail() {
  const { slug = '' } = useParams();
  const qc = useQueryClient();
  const { data, error } = useQuery({ queryKey: ['theme', slug], queryFn: () => api<{ theme: Theme; companies: Array<Record<string, unknown>> }>(`/themes/${slug}`) });
  const [q, setQ] = useState('');
  const [form, setForm] = useState({ companyId: 0, segment: '', exposure: 'candidate', evidence: '', evidenceSource: '', status: 'candidate' });
  const search = useQuery({ queryKey: ['search', q], enabled: q.length > 0, queryFn: () => api<{ results: Array<{ id: number; symbol: string; name: string }> }>(`/companies/search?q=${encodeURIComponent(q)}`) });
  const save = useMutation({
    mutationFn: () => api(`/themes/${slug}/exposures`, { method: 'POST', json: form }),
    onSuccess: () => (setForm({ ...form, companyId: 0, evidence: '', evidenceSource: '' }), setQ(''), qc.invalidateQueries({ queryKey: ['theme', slug] })),
  });
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const chain = JSON.parse(data.theme.value_chain_json) as string[];
  return (
    <div className="flex flex-col gap-3">
      <div>
        <Link to="/themes" className="text-2xs text-faint hover:text-fg">← Themes</Link>
        <h1 className="text-base font-semibold">{data.theme.name}</h1>
        <p className="text-xs text-muted">{data.theme.thesis}</p>
        <div className="mt-1 flex flex-wrap gap-1">{chain.map((c) => <Badge key={c}>{c}</Badge>)}</div>
        {data.theme.risks && <p className="mt-1 text-2xs text-warn">Risks: {data.theme.risks}</p>}
      </div>
      <Panel dense title="Companies">
        {data.companies.length === 0 ? (
          <div className="p-3"><Empty>No companies linked yet. Add one below with evidence of actual business exposure.</Empty></div>
        ) : (
          <table className="dt">
            <thead>
              <tr><th>Ticker</th><th>Company</th><th>Segment</th><th>Status</th><th>Exposure</th><th className="r">Mkt cap</th><th className="r">Rev growth</th><th className="r">Gross margin</th><th className="r">EV/Sales</th><th className="r">Growth</th><th>Evidence</th></tr>
            </thead>
            <tbody>
              {data.companies.map((c) => (
                <tr key={String(c.company_id)}>
                  <td><Link to={`/company/${String(c.symbol)}`} className="num font-semibold text-accent">{String(c.symbol)}</Link></td>
                  <td className="max-w-[180px] truncate">{String(c.name)}</td>
                  <td className="text-muted">{(c.segment as string) ?? '—'}</td>
                  <td><Badge tone={c.status === 'verified' ? 'pos' : c.status === 'rejected' ? 'neg' : 'warn'}>{String(c.status)}</Badge></td>
                  <td>{String(c.exposure)}</td>
                  <td className="r"><Num value={c.market_cap} unit="money" /></td>
                  <td className="r"><Num value={c.revenue_growth_yoy} unit="pct" signed /></td>
                  <td className="r"><Num value={c.gross_margin} unit="pct" /></td>
                  <td className="r"><Num value={c.ev_to_sales} unit="ratio" /></td>
                  <td className="r"><ScoreBar value={(c.growth_score as number) ?? null} /></td>
                  <td className="max-w-[300px] truncate text-2xs text-muted" title={`${String(c.evidence)}\n${String(c.evidence_source)}`}>{String(c.evidence)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
      <Panel title="Link a company (evidence required)">
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find company" className="w-48" />
            <Select value={form.companyId} onChange={(e) => setForm({ ...form, companyId: Number(e.target.value) })} className="w-64">
              <option value={0}>Select…</option>
              {search.data?.results.map((r) => <option key={r.id} value={r.id}>{r.symbol} — {r.name}</option>)}
            </Select>
            <Select value={form.segment} onChange={(e) => setForm({ ...form, segment: e.target.value })}>
              <option value="">Value-chain segment…</option>
              {chain.map((c) => <option key={c}>{c}</option>)}
            </Select>
            <Select value={form.exposure} onChange={(e) => setForm({ ...form, exposure: e.target.value })}>
              {['candidate', 'low', 'medium', 'high'].map((x) => <option key={x}>{x}</option>)}
            </Select>
            <Select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              {['candidate', 'verified', 'rejected'].map((x) => <option key={x}>{x}</option>)}
            </Select>
          </div>
          <textarea value={form.evidence} onChange={(e) => setForm({ ...form, evidence: e.target.value })} rows={3} placeholder="Evidence: e.g. segment revenue, products, customers — as stated in a filing" className="rounded border border-line-strong bg-panel p-2 text-xs focus:border-accent focus:outline-none" />
          <div className="flex gap-2">
            <Input value={form.evidenceSource} onChange={(e) => setForm({ ...form, evidenceSource: e.target.value })} placeholder="Source URL or filing accession" className="flex-1" />
            <Button variant="primary" disabled={!form.companyId || !form.evidence.trim() || !form.evidenceSource.trim() || save.isPending} onClick={() => save.mutate()}>Save</Button>
          </div>
          {save.error && <ErrorBox error={save.error} />}
        </div>
      </Panel>
    </div>
  );
}
