import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { Button, Empty, ErrorBox, Input, Loading, Num, Panel, Select } from '../components/ui';

interface Position {
  id: number;
  company_id: number;
  shares: number;
  cost_basis: number | null;
  currency: string;
  opened_at: string | null;
  symbol: string;
  name: string;
  sector: string | null;
  price: number | null;
  price_currency: string | null;
  price_as_of: string | null;
}

export default function Portfolio() {
  const qc = useQueryClient();
  const { data, error } = useQuery({ queryKey: ['portfolio'], queryFn: () => api<{ positions: Position[] }>('/portfolio') });
  const [q, setQ] = useState('');
  const [f, setF] = useState({ companyId: 0, shares: '', costBasis: '', currency: 'USD', openedAt: '' });
  const search = useQuery({ queryKey: ['search', q], enabled: q.length > 0, queryFn: () => api<{ results: Array<{ id: number; symbol: string; name: string }> }>(`/companies/search?q=${encodeURIComponent(q)}`) });
  const add = useMutation({
    mutationFn: () => api('/portfolio', { method: 'POST', json: { companyId: f.companyId, shares: Number(f.shares), costBasis: f.costBasis ? Number(f.costBasis) : null, currency: f.currency, openedAt: f.openedAt || undefined } }),
    onSuccess: () => (setF({ companyId: 0, shares: '', costBasis: '', currency: 'USD', openedAt: '' }), setQ(''), qc.invalidateQueries({ queryKey: ['portfolio'] })),
  });
  const del = useMutation({ mutationFn: (id: number) => api(`/portfolio/${id}`, { method: 'DELETE' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['portfolio'] }) });

  const positions = data?.positions ?? [];
  // Value only positions whose price currency matches the position currency — no silent FX conversion.
  const valued = positions.map((p) => ({ ...p, value: p.price !== null && (p.price_currency ?? 'USD') === p.currency ? p.price * p.shares : null }));
  const byCcy = new Map<string, number>();
  for (const p of valued) if (p.value !== null) byCcy.set(p.currency, (byCcy.get(p.currency) ?? 0) + p.value);
  const sectors = new Map<string, number>();
  const usdTotal = byCcy.get('USD') ?? 0;
  for (const p of valued) if (p.value !== null && p.currency === 'USD') sectors.set(p.sector ?? 'Bez klasyfikacji', (sectors.get(p.sector ?? 'Bez klasyfikacji') ?? 0) + p.value);

  return (
    <div className="flex flex-col gap-3">
      <div>
        <h1 className="text-base font-semibold">Portfel</h1>
        <p className="text-2xs text-faint">Ręczne śledzenie pozycji i analiza ekspozycji, bez połączenia z biurem maklerskim. Wartości są pokazywane osobno dla każdej waluty, bez przeliczania kursów.</p>
      </div>
      {error && <ErrorBox error={error} />}
      <Panel title="Dodaj pozycję">
        <div className="flex flex-wrap items-center gap-2">
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Znajdź spółkę" className="w-40" />
          <Select value={f.companyId} onChange={(e) => setF({ ...f, companyId: Number(e.target.value) })} className="w-56">
            <option value={0}>Wybierz…</option>
            {search.data?.results.map((r) => <option key={r.id} value={r.id}>{r.symbol} — {r.name}</option>)}
          </Select>
          <Input value={f.shares} onChange={(e) => setF({ ...f, shares: e.target.value })} placeholder="Liczba akcji" className="w-24" inputMode="decimal" />
          <Input value={f.costBasis} onChange={(e) => setF({ ...f, costBasis: e.target.value })} placeholder="Cena zakupu / akcję" className="w-28" inputMode="decimal" />
          <Input value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value.toUpperCase().slice(0, 3) })} className="w-14" aria-label="Waluta" />
          <Input type="date" value={f.openedAt} onChange={(e) => setF({ ...f, openedAt: e.target.value })} className="w-36" aria-label="Data otwarcia" />
          <Button variant="primary" disabled={!f.companyId || !(Number(f.shares) > 0)} onClick={() => add.mutate()}>Dodaj</Button>
        </div>
        {add.error && <div className="mt-2"><ErrorBox error={add.error} /></div>}
      </Panel>
      {!data ? (
        <Loading />
      ) : positions.length === 0 ? (
        <Empty>Brak pozycji.</Empty>
      ) : (
        <div className="grid gap-3 lg:grid-cols-3">
          <Panel dense title="Pozycje" className="lg:col-span-2">
            <table className="dt">
              <thead><tr><th>Ticker</th><th>Spółka</th><th className="r">Akcje</th><th className="r">Cena zakupu</th><th className="r">Cena</th><th className="r">Wartość</th><th className="r">Wynik</th><th /></tr></thead>
              <tbody>
                {valued.map((p) => (
                  <tr key={p.id}>
                    <td><Link to={`/company/${p.symbol}`} className="num font-semibold text-accent">{p.symbol}</Link></td>
                    <td className="max-w-[180px] truncate">{p.name}</td>
                    <td className="r num">{p.shares.toLocaleString('pl-PL')}</td>
                    <td className="r"><Num value={p.cost_basis} unit="money" currency={p.currency} /></td>
                    <td className="r"><Num value={p.price} unit="money" currency={p.price_currency} /></td>
                    <td className="r"><Num value={p.value} unit="money" currency={p.currency} reason="brak ceny lub inna waluta ceny" /></td>
                    <td className="r"><Num value={p.value !== null && p.cost_basis ? p.value / (p.cost_basis * p.shares) - 1 : null} unit="pct" signed /></td>
                    <td><Button size="sm" variant="ghost" onClick={() => del.mutate(p.id)} aria-label="Usuń">✕</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="flex gap-4 border-t border-line p-3 text-xs">
              {[...byCcy.entries()].map(([c, v]) => (
                <span key={c}>Razem {c}: <Num value={v} unit="money" currency={c} /></span>
              ))}
            </div>
          </Panel>
          <Panel dense title="Ekspozycja sektorowa (pozycje w USD)">
            <table className="dt">
              <tbody>
                {[...sectors.entries()].sort((a, b) => b[1] - a[1]).map(([s, v]) => (
                  <tr key={s}>
                    <td>{s}</td>
                    <td className="r"><Num value={v} unit="money" /></td>
                    <td className="r"><Num value={usdTotal ? v / usdTotal : null} unit="pct" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        </div>
      )}
    </div>
  );
}
