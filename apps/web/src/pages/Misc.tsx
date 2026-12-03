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
        <label className="mb-1 block text-2xs uppercase tracking-wide text-faint" htmlFor="pw">Hasło</label>
        <Input id="pw" type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} className="mb-3 w-full" autoFocus />
        <Button variant="primary" type="submit" disabled={!pw || login.isPending} className="w-full justify-center">Zaloguj się</Button>
        {login.error && <div className="mt-3"><ErrorBox error={login.error} /></div>}
      </form>
    </div>
  );
}

const SETTING_LABELS: Record<string, string> = {
  'ai.monthly_budget_usd': 'Miesięczny budżet AI (USD)',
  'ai.model': 'Identyfikator modelu Claude',
  'ai.report_language': 'Język raportów AI (pl / en)',
  'ai.max_output_tokens': 'Maks. tokenów odpowiedzi na raport',
  'sync.fundamentals_per_day': 'Spółek odświeżanych dziennie (fundamenty)',
  'sync.eod_quotes_per_day': 'Notowań na koniec dnia (dziennie)',
};

const CONFIG_PL: Record<string, string> = { auth: 'logowanie', secUserAgent: 'User-Agent dla SEC', anthropic: 'klucz Claude API', fmp: 'klucz FMP', finnhub: 'klucz Finnhub' };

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
      <h1 className="text-base font-semibold">Ustawienia</h1>
      <Panel title="Ustawienia aplikacji" actions={<Button variant="primary" disabled={!Object.keys(edits).length || save.isPending} onClick={() => save.mutate()}>Zapisz</Button>}>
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
      <Panel title="Konfiguracja serwera" subtitle="Klucze są przechowywane jako sekrety Cloudflare Worker i nigdy nie trafiają do przeglądarki. Pokazujemy tylko, czy są ustawione.">
        <div className="grid grid-cols-2 gap-1 text-xs sm:grid-cols-3">
          {Object.entries(health.data?.configured ?? {}).map(([k, v]) => (
            <span key={k} className={v ? 'text-pos' : 'text-warn'}>{v ? '✓' : '✗'} {CONFIG_PL[k] ?? k}</span>
          ))}
        </div>
      </Panel>
      <Panel title="Sesja i wygląd">
        <div className="flex gap-2">
          <Button onClick={toggleTheme}>Przełącz tryb ciemny / jasny</Button>
          <Button variant="danger" onClick={() => logout.mutate()}>Wyloguj</Button>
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
      <h1 className="text-base font-semibold">Porównanie</h1>
      <Panel dense>
        <div className="scroll-thin overflow-auto">
          <table className="dt">
            <thead>
              <tr>
                <th>Wskaźnik</th>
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
                  <td className="text-muted">Ocena: {({ growth: 'wzrost', quality: 'jakość', valuation: 'wycena', risk: 'ryzyko' } as const)[t]}</td>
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
      Nie znaleziono strony. <Link to="/" className="text-accent">Wróć do przeglądu</Link>
    </div>
  );
}
