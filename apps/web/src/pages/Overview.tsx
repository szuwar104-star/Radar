import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import type { SignalRow } from '../lib/types';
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
        <h1 className="text-base font-semibold">Market Overview</h1>
        <div className="flex gap-3">
          <Freshness at={data.freshness.fundamentals} label="Fundamentals" />
          <Freshness at={data.freshness.quotes} label="Quotes" />
        </div>
      </div>

      <Panel title="Coverage">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Companies in universe">
            <span className="num">{counts.companies.toLocaleString()}</span>
          </Stat>
          <Stat label="With fundamentals">
            <span className="num">{counts.with_fundamentals.toLocaleString()}</span>
          </Stat>
          <Stat label="With prices">
            <span className="num">{counts.with_quotes.toLocaleString()}</span>
          </Stat>
          <Stat label="Screenable">
            <span className="num">{counts.screenable.toLocaleString()}</span>
          </Stat>
        </div>
        {counts.companies === 0 && (
          <div className="mt-3">
            <Empty title="No data imported yet">
              Start with the SEC company universe, then import fundamentals, in <Link to="/data-sources" className="text-accent underline">Data Sources</Link>.
            </Empty>
          </div>
        )}
      </Panel>

      <div className="grid gap-3 lg:grid-cols-3">
        <Unavailable what="Major global indices" reason={data.unavailable.indices!} />
        <Unavailable what="Upcoming earnings" reason={data.unavailable.earningsCalendar!} />
        <Unavailable what="Market news" reason={data.unavailable.marketNews!} />
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel dense title="Sectors" subtitle="Aggregated from screenable companies. Performance is the unweighted mean, shown only with ≥5 companies with price history.">
          {data.sectors.length === 0 ? (
            <div className="p-3">
              <Empty>Sector classification comes from company profiles (FMP). SEC provides SIC industries only.</Empty>
            </div>
          ) : (
            <table className="dt">
              <thead>
                <tr>
                  <th>Sector</th>
                  <th className="r">Companies</th>
                  <th className="r">Market cap</th>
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
                    <td className="r"><Num value={s.n_perf >= 5 ? s.perf1m : null} unit="pct" signed reason="fewer than 5 companies with price history" /></td>
                    <td className="r"><Num value={s.n_perf >= 5 ? s.perf3m : null} unit="pct" signed reason="fewer than 5 companies with price history" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {strongest.length > 0 && (
            <div className="flex flex-wrap gap-4 border-t border-line p-3 text-xs">
              <span>Strongest 1M: {strongest.map((s) => s.sector).join(', ')}</span>
              <span>Weakest 1M: {weakest.map((s) => s.sector).join(', ')}</span>
            </div>
          )}
        </Panel>

        <Panel title="Latest growth signals" actions={<Link to="/radar" className="text-2xs text-accent">All signals →</Link>}>
          {data.signals.length === 0 ? (
            <Empty>No signals detected yet.</Empty>
          ) : (
            <ul className="divide-y divide-line">
              {data.signals.slice(0, 12).map((s) => (
                <li key={s.id} className="flex items-start gap-2 py-1.5 text-xs">
                  <Link to={`/company/${s.symbol}`} className="num w-14 shrink-0 font-semibold text-accent">{s.symbol}</Link>
                  <div className="min-w-0">
                    <Badge tone={s.polarity === 'warning' ? 'warn' : 'pos'}>{s.signal_type.replace(/_/g, ' ')}</Badge>
                    <p className="mt-0.5 truncate text-muted" title={s.explanation}>{s.explanation}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel dense title="Recent reports filed (10-K / 10-Q / 8-K)">
        {data.recentFilings.length === 0 ? (
          <div className="p-3"><Empty>No filings imported.</Empty></div>
        ) : (
          <table className="dt">
            <thead><tr><th>Filed</th><th>Ticker</th><th>Company</th><th>Form</th></tr></thead>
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
