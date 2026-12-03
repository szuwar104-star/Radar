import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { fmtMoney, fmtPct } from '@equity-radar/core';
import { api } from '../lib/api';
import type { SignalRow } from '../lib/types';
import { Badge, Empty, ErrorBox, Loading, Num, Panel, Select } from '../components/ui';

const TYPES: Array<[string, string]> = [
  ['', 'All signal types'],
  ['revenue_acceleration', 'Revenue acceleration'],
  ['earnings_acceleration', 'Earnings acceleration'],
  ['gross_margin_expansion', 'Gross margin expansion'],
  ['operating_margin_expansion', 'Operating margin expansion'],
  ['fcf_turned_positive', 'FCF turned positive'],
  ['became_profitable', 'Became profitable'],
  ['capex_increase', 'Capex increase'],
  ['high_dilution', 'High dilution (warning)'],
];

const isMoney = (m: string) => /cash flow|income \(TTM\)|expenditure|Net income/i.test(m) && !/margin|growth/i.test(m);
const isShares = (m: string) => /shares/i.test(m);
const fmtVal = (metric: string, v: number) => (isShares(metric) ? `${(v / 1e6).toFixed(1)}M sh` : isMoney(metric) ? fmtMoney(v) : fmtPct(v));

export default function GrowthRadar() {
  const [type, setType] = useState('');
  const { data, error } = useQuery({ queryKey: ['signals', type], queryFn: () => api<{ signals: SignalRow[] }>(`/signals${type ? `?type=${type}` : ''}`) });
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-base font-semibold">Growth Radar</h1>
          <p className="text-2xs text-faint">Rule-based signals from reported quarterly data. Each signal shows the metric, previous and current value, period and source. Signals are not generated when fewer than 8 quarters exist.</p>
        </div>
        <Select value={type} onChange={(e) => setType(e.target.value)}>
          {TYPES.map(([v, l]) => (
            <option key={v} value={v}>{l}</option>
          ))}
        </Select>
      </div>
      {error && <ErrorBox error={error} />}
      <Panel dense title={data ? `${data.signals.length} signals` : 'Signals'}>
        {!data ? (
          <Loading />
        ) : data.signals.length === 0 ? (
          <div className="p-3"><Empty>No signals yet. They appear after fundamentals are imported and computed.</Empty></div>
        ) : (
          <div className="scroll-thin overflow-auto">
            <table className="dt">
              <thead>
                <tr>
                  <th>Ticker</th>
                  <th>Company</th>
                  <th>Signal</th>
                  <th>Metric</th>
                  <th className="r">Previous</th>
                  <th className="r">Current</th>
                  <th>Period</th>
                  <th className="r">Mkt cap</th>
                  <th className="r">Conf.</th>
                  <th>Explanation</th>
                </tr>
              </thead>
              <tbody>
                {data.signals.map((s) => (
                  <tr key={s.id}>
                    <td><Link to={`/company/${s.symbol}`} className="num font-semibold text-accent">{s.symbol}</Link></td>
                    <td className="max-w-[180px] truncate">{s.name}</td>
                    <td><Badge tone={s.polarity === 'warning' ? 'warn' : 'pos'}>{s.signal_type.replace(/_/g, ' ')}</Badge></td>
                    <td className="text-muted">{s.metric}</td>
                    <td className="r num">{fmtVal(s.metric, s.previous_value)}</td>
                    <td className="r num">{fmtVal(s.metric, s.current_value)}</td>
                    <td className="num text-faint">{s.period_end}</td>
                    <td className="r"><Num value={s.market_cap ?? null} unit="money" /></td>
                    <td className="r num">{(s.confidence * 100).toFixed(0)}%</td>
                    <td className="max-w-[360px] truncate text-muted" title={`${s.explanation}\nSource: ${s.source}`}>{s.explanation}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
