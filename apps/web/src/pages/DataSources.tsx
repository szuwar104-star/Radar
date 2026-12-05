import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { STATUS_PL } from '../lib/labels';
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

const JOB_PL: Record<string, string> = { universe: 'lista spółek', fundamentals: 'fundamenty', prices: 'historia cen', quotes: 'ceny', signals: 'sygnały', scores: 'oceny', alerts: 'alerty', report: 'raport' };
const CAP_PL: Record<string, string> = { universe: 'lista spółek', profile: 'profil', quote: 'notowania', historicalPrices: 'historia cen', financials: 'sprawozdania', news: 'wiadomości', insider: 'insiderzy', filings: 'raporty', peers: 'konkurencja' };
const CAPSTATUS_PL: Record<string, string> = { available: 'dostępne', unverified: 'niezweryfikowane', not_configured: 'brak klucza', unavailable: 'niedostępne' };

export default function DataSources() {
  const qc = useQueryClient();
  const { data, error } = useQuery({ queryKey: ['admin'], queryFn: () => api<Status>('/admin/status'), refetchInterval: 20_000 });
  const [limit, setLimit] = useState('50');
  const universe = useMutation({ mutationFn: () => api<{ jobId: number }>('/admin/import/universe', { method: 'POST' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['admin'] }) });
  const fundamentals = useMutation({ mutationFn: () => api<{ jobId: number; queued: number }>('/admin/import/fundamentals', { method: 'POST', json: { limit: Number(limit) } }), onSuccess: () => qc.invalidateQueries({ queryKey: ['admin'] }) });
  const quotes = useMutation({ mutationFn: () => api<{ queued: number }>('/admin/import/quotes', { method: 'POST', json: { limit: 300 } }), onSuccess: () => qc.invalidateQueries({ queryKey: ['admin'] }) });
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const caps = ['universe', 'profile', 'quote', 'historicalPrices', 'financials', 'news', 'insider', 'filings', 'peers'];
  const todayUsage = (id: string) => data.usage.find((u) => u.provider_id === id && u.day === data.today);

  return (
    <div className="flex flex-col gap-3">
      <div>
        <h1 className="text-base font-semibold">Źródła danych</h1>
        <p className="text-2xs text-faint">Możliwości pokazują, co każdy dostawca rzeczywiście udostępnia w skonfigurowanym planie. „Niezweryfikowane” są podłączone, ale trzeba je potwierdzić na Twoim koncie. Braków nigdy nie uzupełniamy wymyślonymi danymi.</p>
      </div>

      <Panel title="Import">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Button onClick={() => universe.mutate()} disabled={universe.isPending}>Importuj listę spółek z SEC</Button>
          <span className="text-faint">następnie</span>
          <Input value={limit} onChange={(e) => setLimit(e.target.value)} className="w-20" inputMode="numeric" aria-label="Liczba spółek" />
          <Button onClick={() => fundamentals.mutate()} disabled={fundamentals.isPending}>Importuj fundamenty (najstarsze najpierw)</Button>
          {fundamentals.data && <span className="text-2xs text-pos">W kolejce: {fundamentals.data.queued} spółek (zadanie {fundamentals.data.jobId})</span>}
          {universe.data && <span className="text-2xs text-pos">Import listy spółek w kolejce (zadanie {universe.data.jobId})</span>}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
          <Button onClick={() => quotes.mutate()} disabled={quotes.isPending}>Pobierz ceny (spółki z fundamentami)</Button>
          {quotes.data && <span className="text-2xs text-pos">W kolejce: ceny {quotes.data.queued} spółek. Sygnał KUPUJ / OBSERWUJ / UNIKAJ pojawi się w ciągu kilku minut.</span>}
        </div>
        {(universe.error || fundamentals.error || quotes.error) && <div className="mt-2"><ErrorBox error={universe.error ?? fundamentals.error ?? quotes.error} /></div>}
        <p className="mt-2 text-2xs text-faint">Zapytania do SEC są ograniczone do 8 na sekundę i mają zadeklarowany User-Agent. Odświeżanie działa codziennie według harmonogramu; obserwowane spółki mają pierwszeństwo. Ceny są potrzebne do oceny wyceny, a więc i do sygnału; automatycznie pobierają się w dni robocze po zamknięciu sesji w USA (ok. 22:30 czasu polskiego, przez GitHub Actions), w ramach wspólnego z fundamentami dziennego limitu zapisów bazy.</p>
      </Panel>

      <Panel dense title="Dostawcy">
        <div className="scroll-thin overflow-auto">
          <table className="dt">
            <thead>
              <tr>
                <th>Dostawca</th>
                <th>Plan</th>
                <th className="r">Dziś</th>
                <th className="r">Limit</th>
                {caps.map((c) => <th key={c}>{CAP_PL[c] ?? c}</th>)}
                <th>Ostatni sukces</th>
                <th>Ostatni błąd</th>
              </tr>
            </thead>
            <tbody>
              {data.providers.map((p) => {
                const u = todayUsage(p.id);
                return (
                  <tr key={p.id}>
                    <td title={p.licence_note}><span className="font-medium">{p.name}</span><div className="max-w-[220px] truncate text-2xs text-faint">{p.licence_note}</div></td>
                    <td>{p.plan}</td>
                    <td className="r num">{u ? `${u.requests}${u.errors ? ` (błędy: ${u.errors})` : ''}${u.throttled ? ` (429: ${u.throttled})` : ''}` : '0'}</td>
                    <td className="r num">{p.daily_limit ? `${p.daily_limit}/dzień` : p.minute_limit ? `${p.minute_limit}/min` : '—'}</td>
                    {caps.map((c) => {
                      const s = p.live?.capabilities[c];
                      return <td key={c}>{s && s.status !== 'unavailable' ? <Badge tone={tone(s.status)} title={s.note}>{CAPSTATUS_PL[s.status] ?? s.status}</Badge> : <span className="text-faint">—</span>}</td>;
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
        <Panel dense title="Zadania" subtitle={data.queueNote}>
          {data.jobs.length === 0 ? <div className="p-3"><Empty>Brak zadań.</Empty></div> : (
            <table className="dt">
              <thead><tr><th>#</th><th>Rodzaj</th><th>Status</th><th className="r">Postęp</th><th>Aktualizacja</th></tr></thead>
              <tbody>
                {data.jobs.map((j) => (
                  <tr key={j.id}>
                    <td className="num">{j.id}</td>
                    <td>{JOB_PL[j.kind] ?? j.kind}</td>
                    <td><Badge tone={j.status === 'done' ? 'pos' : j.status === 'failed' ? 'neg' : 'warn'}>{STATUS_PL[j.status] ?? j.status}</Badge></td>
                    <td className="r num">{j.total ? Math.min(j.processed, j.total) : j.processed}{j.total ? ` / ${j.total}` : ''}{j.failed ? ` (błędy: ${j.failed})` : ''}</td>
                    <td className="num text-faint">{j.updated_at.slice(0, 16)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
        <Panel dense title="Ostatnie błędy">
          {data.errors.length === 0 ? <div className="p-3"><Empty>Brak błędów.</Empty></div> : (
            <ul className="divide-y divide-line">
              {data.errors.map((e) => (
                <li key={e.id} className="px-3 py-1.5 text-2xs">
                  <span className="num text-faint">{e.created_at.slice(0, 16)}</span> {e.dead_lettered ? <Badge tone="neg">porzucone</Badge> : null} <span className="font-medium">{e.subject}</span>
                  <div className="truncate text-muted" title={e.message}>{e.message}</div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel dense title="Użycie API Claude (dziennie)">
        {data.aiUsage.length === 0 ? <div className="p-3"><Empty>Brak użycia AI.</Empty></div> : (
          <table className="dt">
            <thead><tr><th>Dzień</th><th className="r">Raporty</th><th className="r">Tokeny wejściowe</th><th className="r">Tokeny wyjściowe</th><th className="r">Koszt</th></tr></thead>
            <tbody>
              {data.aiUsage.map((u) => (
                <tr key={u.day}>
                  <td className="num">{u.day}</td>
                  <td className="r num">{u.reports}</td>
                  <td className="r num">{u.input_tokens.toLocaleString('pl-PL')}</td>
                  <td className="r num">{u.output_tokens.toLocaleString('pl-PL')}</td>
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
