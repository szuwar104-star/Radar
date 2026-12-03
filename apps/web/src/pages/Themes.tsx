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

const THEME_STATUS: Record<string, string> = { candidate: 'kandydat', verified: 'zweryfikowany', rejected: 'odrzucony' };
const EXPOSURE: Record<string, string> = { candidate: 'do oceny', low: 'niska', medium: 'średnia', high: 'wysoka' };

export function ThemesList() {
  const { data, error } = useQuery({ queryKey: ['themes'], queryFn: () => api<{ themes: Theme[] }>('/themes') });
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  return (
    <div className="flex flex-col gap-3">
      <div>
        <h1 className="text-base font-semibold">Tematy inwestycyjne</h1>
        <p className="text-2xs text-faint">Spółkę łączymy z tematem tylko na podstawie opisanego dowodu i źródła (raport, dane segmentowe, analiza). Samo wystąpienie słowa kluczowego w nazwie lub opisie nie wystarcza.</p>
      </div>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {data.themes.map((t) => (
          <Link key={t.id} to={`/themes/${t.slug}`} className="rounded-md border border-line bg-panel p-3 hover:border-faint">
            <div className="flex items-center justify-between">
              <span className="font-medium">{t.name}</span>
              <span className="flex gap-1">
                <Badge tone="pos">zweryfikowane: {t.verified}</Badge>
                <Badge>kandydaci: {t.candidates}</Badge>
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
        <Link to="/themes" className="text-2xs text-faint hover:text-fg">← Tematy</Link>
        <h1 className="text-base font-semibold">{data.theme.name}</h1>
        <p className="text-xs text-muted">{data.theme.thesis}</p>
        <div className="mt-1 flex flex-wrap gap-1">{chain.map((c) => <Badge key={c}>{c}</Badge>)}</div>
        {data.theme.risks && <p className="mt-1 text-2xs text-warn">Ryzyka: {data.theme.risks}</p>}
      </div>
      <Panel dense title="Spółki">
        {data.companies.length === 0 ? (
          <div className="p-3"><Empty>Brak powiązanych spółek. Dodaj spółkę w formularzu, podając dowód rzeczywistej działalności w tym obszarze.</Empty></div>
        ) : (
          <table className="dt">
            <thead>
              <tr><th>Ticker</th><th>Spółka</th><th>Segment</th><th>Status</th><th>Ekspozycja</th><th className="r">Kapitalizacja</th><th className="r">Wzrost przych.</th><th className="r">Marża brutto</th><th className="r">EV/Sales</th><th className="r">Wzrost</th><th>Dowód</th></tr>
            </thead>
            <tbody>
              {data.companies.map((c) => (
                <tr key={String(c.company_id)}>
                  <td><Link to={`/company/${String(c.symbol)}`} className="num font-semibold text-accent">{String(c.symbol)}</Link></td>
                  <td className="max-w-[180px] truncate">{String(c.name)}</td>
                  <td className="text-muted">{(c.segment as string) ?? '—'}</td>
                  <td><Badge tone={c.status === 'verified' ? 'pos' : c.status === 'rejected' ? 'neg' : 'warn'}>{THEME_STATUS[String(c.status)] ?? String(c.status)}</Badge></td>
                  <td>{EXPOSURE[String(c.exposure)] ?? String(c.exposure)}</td>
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
      <Panel title="Powiąż spółkę (wymagany dowód)">
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Znajdź spółkę" className="w-48" />
            <Select value={form.companyId} onChange={(e) => setForm({ ...form, companyId: Number(e.target.value) })} className="w-64">
              <option value={0}>Wybierz…</option>
              {search.data?.results.map((r) => <option key={r.id} value={r.id}>{r.symbol} — {r.name}</option>)}
            </Select>
            <Select value={form.segment} onChange={(e) => setForm({ ...form, segment: e.target.value })}>
              <option value="">Ogniwo łańcucha wartości…</option>
              {chain.map((c) => <option key={c}>{c}</option>)}
            </Select>
            <Select value={form.exposure} onChange={(e) => setForm({ ...form, exposure: e.target.value })}>
              {['candidate', 'low', 'medium', 'high'].map((x) => <option key={x} value={x}>{EXPOSURE[x]}</option>)}
            </Select>
            <Select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              {['candidate', 'verified', 'rejected'].map((x) => <option key={x} value={x}>{THEME_STATUS[x]}</option>)}
            </Select>
          </div>
          <textarea value={form.evidence} onChange={(e) => setForm({ ...form, evidence: e.target.value })} rows={3} placeholder="Dowód: np. przychody segmentu, produkty, klienci — tak jak podano w raporcie" className="rounded border border-line-strong bg-panel p-2 text-xs focus:border-accent focus:outline-none" />
          <div className="flex gap-2">
            <Input value={form.evidenceSource} onChange={(e) => setForm({ ...form, evidenceSource: e.target.value })} placeholder="Adres źródła lub numer raportu (accession)" className="flex-1" />
            <Button variant="primary" disabled={!form.companyId || !form.evidence.trim() || !form.evidenceSource.trim() || save.isPending} onClick={() => save.mutate()}>Zapisz</Button>
          </div>
          {save.error && <ErrorBox error={save.error} />}
        </div>
      </Panel>
    </div>
  );
}
