import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { Badge, Button, Confirm, Empty, ErrorBox, Input, Loading, Num, Panel, ScoreBar } from '../components/ui';

interface Item {
  watchlist_id: number;
  company_id: number;
  notes: string | null;
  added_at: string;
  added_price: number | null;
  symbol: string | null;
  name: string | null;
  price: number | null;
  price_as_of: string | null;
  market_cap: number | null;
  revenue_growth_yoy: number | null;
  gross_margin: number | null;
  fcf_margin: number | null;
  ev_to_sales: number | null;
  growth_score: number | null;
  quality_score: number | null;
  valuation_score: number | null;
  risk_score: number | null;
  new_signals: number;
}

function Notes({ item }: { item: Item }) {
  const qc = useQueryClient();
  const [v, setV] = useState(item.notes ?? '');
  const save = useMutation({ mutationFn: () => api(`/watchlists/${item.watchlist_id}/items/${item.company_id}`, { method: 'PUT', json: { notes: v } }), onSuccess: () => qc.invalidateQueries({ queryKey: ['watchlists'] }) });
  return <input value={v} onChange={(e) => setV(e.target.value)} onBlur={() => v !== (item.notes ?? '') && save.mutate()} placeholder="Add note" className="w-48 bg-transparent text-xs text-muted placeholder:text-faint focus:text-fg focus:outline-none" aria-label="Notes" />;
}

export default function Watchlists() {
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const { data, error } = useQuery({ queryKey: ['watchlists'], queryFn: () => api<{ watchlists: Array<{ id: number; name: string; items: Item[] }> }>('/watchlists') });
  const create = useMutation({ mutationFn: () => api('/watchlists', { method: 'POST', json: { name } }), onSuccess: () => (setName(''), qc.invalidateQueries({ queryKey: ['watchlists'] })) });
  const del = useMutation({ mutationFn: (id: number) => api(`/watchlists/${id}`, { method: 'DELETE' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['watchlists'] }) });
  const remove = useMutation({ mutationFn: (x: { w: number; c: number }) => api(`/watchlists/${x.w}/items/${x.c}`, { method: 'DELETE' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['watchlists'] }) });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-base font-semibold">Watchlists</h1>
          <p className="text-2xs text-faint">Watched companies are refreshed first. Add companies from their page. Performance since added uses the stored price at the time of adding (same currency only).</p>
        </div>
        <span className="flex gap-1.5">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="New watchlist name" />
          <Button variant="primary" disabled={!name.trim()} onClick={() => create.mutate()}>Create</Button>
        </span>
      </div>
      {create.error && <ErrorBox error={create.error} />}
      {error && <ErrorBox error={error} />}
      {!data ? (
        <Loading />
      ) : data.watchlists.length === 0 ? (
        <Empty>No watchlists yet.</Empty>
      ) : (
        data.watchlists.map((w) => (
          <Panel key={w.id} dense title={`${w.name} · ${w.items.length}`} actions={<Confirm label="Delete list?" onConfirm={() => del.mutate(w.id)}>Delete</Confirm>}>
            {w.items.length === 0 ? (
              <div className="p-3"><Empty>Empty. Use “+ Watchlist” on a company page.</Empty></div>
            ) : (
              <div className="scroll-thin overflow-auto">
                <table className="dt">
                  <thead>
                    <tr>
                      <th>Ticker</th><th>Company</th><th className="r">Price</th><th className="r">Since added</th><th className="r">Mkt cap</th><th className="r">Rev growth</th><th className="r">Gross m.</th><th className="r">FCF m.</th><th className="r">EV/Sales</th><th>Growth</th><th>Quality</th><th>Valuation</th><th>Risk</th><th>New signals</th><th>Notes</th><th />
                    </tr>
                  </thead>
                  <tbody>
                    {w.items.map((i) => (
                      <tr key={i.company_id}>
                        <td><Link to={`/company/${i.symbol}`} className="num font-semibold text-accent">{i.symbol}</Link></td>
                        <td className="max-w-[180px] truncate">{i.name}</td>
                        <td className="r"><Num value={i.price} unit="money" /></td>
                        <td className="r"><Num value={i.price !== null && i.added_price ? i.price / i.added_price - 1 : null} unit="pct" signed reason="no price at time of adding" /></td>
                        <td className="r"><Num value={i.market_cap} unit="money" /></td>
                        <td className="r"><Num value={i.revenue_growth_yoy} unit="pct" signed /></td>
                        <td className="r"><Num value={i.gross_margin} unit="pct" /></td>
                        <td className="r"><Num value={i.fcf_margin} unit="pct" /></td>
                        <td className="r"><Num value={i.ev_to_sales} unit="ratio" /></td>
                        <td><ScoreBar value={i.growth_score} /></td>
                        <td><ScoreBar value={i.quality_score} /></td>
                        <td><ScoreBar value={i.valuation_score} /></td>
                        <td><ScoreBar value={i.risk_score} risk /></td>
                        <td>{i.new_signals > 0 ? <Badge tone="accent">{i.new_signals} new</Badge> : <span className="text-faint">—</span>}</td>
                        <td><Notes item={i} /></td>
                        <td><Button variant="ghost" size="sm" onClick={() => remove.mutate({ w: w.id, c: i.company_id })} aria-label="Remove">✕</Button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        ))
      )}
    </div>
  );
}
