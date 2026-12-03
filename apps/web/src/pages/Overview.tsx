import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import type { SignalRow } from '../lib/types';
import { SIGNAL_PL } from '../lib/labels';
import { Badge, Empty, ErrorBox, Freshness, Loading, Num, Panel, Stat, Unavailable } from '../components/ui';

interface OverviewResp {
  counts: { companies: number; with_fundamentals: number; with_quotes: number; screenable: number };
  sectors: Array<{ sector: string; n: number; market_cap: number | null; perf1m: number | null; perf3m: number | null; n_perf: number }>;
  signals: SignalRow[];
  recentFilings: Array<{ form: string; filed_at: string; url: string; symbol: string; name: string }>;
  freshness: { fundamentals: string | null; quotes: string | null };
  unavailable: Record<string, string>;
}

export default function Overview() {
  const { data, error } = useQuery({ queryKey: ['overview'], queryFn: () => api<OverviewResp>('/overview') });
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const { counts } = data;
  const perfSectors = data.sectors.filter((s) => s.perf1m !== null && s.n_perf >= 5);
  const strongest = [...perfSectors].sort((a, b) => b.perf1m! - a.perf1m!).slice(0, 3);
  const weakest = [...perfSectors].sort((a, b) => a.perf1m! - b.perf1m!).slice(0, 3);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-end justify-between">
        <h1 className="text-base font-semibold">Przegląd rynku</h1>
        <div className="flex gap-3">
          <Freshness at={data.freshness.fundamentals} label="Fundamenty" />
          <Freshness at={data.freshness.quotes} label="Notowania" />
        </div>
      </div>

      <Panel title="Zakres danych">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Spółki w bazie">
            <span className="num">{counts.companies.toLocaleString('pl-PL')}</span>
          </Stat>
          <Stat label="Z fundamentami">
            <span className="num">{counts.with_fundamentals.toLocaleString('pl-PL')}</span>
          </Stat>
          <Stat label="Z notowaniami">
            <span className="num">{counts.with_quotes.toLocaleString('pl-PL')}</span>
          </Stat>
          <Stat label="Dostępne w skanerze">
            <span className="num">{counts.screenable.toLocaleString('pl-PL')}</span>
          </Stat>
        </div>
        {counts.companies === 0 && (
          <div className="mt-3">
            <Empty title="Nie zaimportowano jeszcze danych">
              Zacznij od listy spółek z SEC, a potem zaimportuj fundamenty w zakładce <Link to="/data-sources" className="text-accent underline">Źródła danych</Link>.
            </Empty>
          </div>
        )}
      </Panel>

      <div className="grid gap-3 lg:grid-cols-3">
        <Unavailable what="Główne indeksy światowe" reason={data.unavailable.indices!} />
        <Unavailable what="Nadchodzące wyniki" reason={data.unavailable.earningsCalendar!} />
        <Unavailable what="Wiadomości rynkowe" reason={data.unavailable.marketNews!} />
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel dense title="Sektory" subtitle="Agregacja spółek dostępnych w skanerze. Zmiana kursu to średnia nieważona, pokazywana tylko przy ≥5 spółkach z historią cen.">
          {data.sectors.length === 0 ? (
            <div className="p-3">
              <Empty>Podział na sektory pochodzi z profili spółek (FMP). SEC podaje tylko branże SIC.</Empty>
            </div>
          ) : (
            <table className="dt">
              <thead>
                <tr>
                  <th>Sektor</th>
                  <th className="r">Spółki</th>
                  <th className="r">Kapitalizacja</th>
                  <th className="r">1M</th>
                  <th className="r">3M</th>
                </tr>
              </thead>
              <tbody>
                {data.sectors.map((s) => (
                  <tr key={s.sector}>
                    <td>{s.sector}</td>
                    <td className="r num">{s.n}</td>
                    <td className="r"><Num value={s.market_cap} unit="money" /></td>
                    <td className="r"><Num value={s.n_perf >= 5 ? s.perf1m : null} unit="pct" signed reason="mniej niż 5 spółek z historią cen" /></td>
                    <td className="r"><Num value={s.n_perf >= 5 ? s.perf3m : null} unit="pct" signed reason="mniej niż 5 spółek z historią cen" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {strongest.length > 0 && (
            <div className="flex flex-wrap gap-4 border-t border-line p-3 text-xs">
              <span>Najmocniejsze (1M): {strongest.map((s) => s.sector).join(', ')}</span>
              <span>Najsłabsze (1M): {weakest.map((s) => s.sector).join(', ')}</span>
            </div>
          )}
        </Panel>

        <Panel title="Najnowsze sygnały wzrostu" actions={<Link to="/radar" className="text-2xs text-accent">Wszystkie sygnały →</Link>}>
          {data.signals.length === 0 ? (
            <Empty>Nie wykryto jeszcze sygnałów.</Empty>
          ) : (
            <ul className="divide-y divide-line">
              {data.signals.slice(0, 12).map((s) => (
                <li key={s.id} className="flex items-start gap-2 py-1.5 text-xs">
                  <Link to={`/company/${s.symbol}`} className="num w-14 shrink-0 font-semibold text-accent">{s.symbol}</Link>
                  <div className="min-w-0">
                    <Badge tone={s.polarity === 'warning' ? 'warn' : 'pos'}>{SIGNAL_PL[s.signal_type] ?? s.signal_type}</Badge>
                    <p className="mt-0.5 truncate text-muted" title={s.explanation}>{s.explanation}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel dense title="Ostatnio złożone raporty (10-K / 10-Q / 8-K)">
        {data.recentFilings.length === 0 ? (
          <div className="p-3"><Empty>Brak zaimportowanych raportów.</Empty></div>
        ) : (
          <table className="dt">
            <thead><tr><th>Złożono</th><th>Ticker</th><th>Spółka</th><th>Formularz</th></tr></thead>
            <tbody>
              {data.recentFilings.map((f) => (
                <tr key={f.url}>
                  <td className="num">{f.filed_at}</td>
                  <td><Link to={`/company/${f.symbol}`} className="num font-semibold text-accent">{f.symbol}</Link></td>
                  <td className="max-w-[300px] truncate">{f.name}</td>
                  <td><a href={f.url} target="_blank" rel="noreferrer" className="hover:underline"><Badge>{f.form}</Badge></a></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    </div>
  );
}
