import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { fmtMoney, fmtNumber, fmtPct } from '@equity-radar/core';
import { api } from '../lib/api';
import type { SignalRow } from '../lib/types';
import { SIGNAL_PL } from '../lib/labels';
import { Badge, Empty, ErrorBox, Loading, Num, Panel, Select } from '../components/ui';

const TYPES: Array<[string, string]> = [
  ['', 'Wszystkie rodzaje sygnałów'],
  ['revenue_acceleration', 'Przyspieszenie przychodów'],
  ['earnings_acceleration', 'Przyspieszenie zysków'],
  ['gross_margin_expansion', 'Wzrost marży brutto'],
  ['operating_margin_expansion', 'Wzrost marży operacyjnej'],
  ['fcf_turned_positive', 'FCF stał się dodatni'],
  ['became_profitable', 'Osiągnięcie zysku'],
  ['capex_increase', 'Wzrost nakładów inwestycyjnych'],
  ['backlog_outpacing_revenue', 'Backlog (RPO) rośnie szybciej niż przychody'],
  ['high_dilution', 'Duże rozwodnienie (ostrzeżenie)'],
];

const isMoney = (m: string) => /przepływy|zysk netto|nakłady/i.test(m) && !/marża|wzrost/i.test(m);
const isShares = (m: string) => /liczba akcji/i.test(m);
const fmtVal = (metric: string, v: number) => (isShares(metric) ? `${fmtNumber(v)} akcji` : isMoney(metric) ? fmtMoney(v) : fmtPct(v));

export default function GrowthRadar() {
  const [type, setType] = useState('');
  const { data, error } = useQuery({ queryKey: ['signals', type], queryFn: () => api<{ signals: SignalRow[] }>(`/signals${type ? `?type=${type}` : ''}`) });
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-base font-semibold">Radar wzrostu</h1>
          <p className="text-2xs text-faint">Sygnały oparte na regułach i raportowanych danych kwartalnych. Każdy pokazuje wskaźnik, poprzednią i obecną wartość, okres i źródło. Przy mniej niż 8 kwartałach danych sygnały nie są generowane.</p>
        </div>
        <Select value={type} onChange={(e) => setType(e.target.value)}>
          {TYPES.map(([v, l]) => (
            <option key={v} value={v}>{l}</option>
          ))}
        </Select>
      </div>
      {error && <ErrorBox error={error} />}
      <Panel dense title={data ? `Sygnały: ${data.signals.length}` : 'Sygnały'}>
        {!data ? (
          <Loading />
        ) : data.signals.length === 0 ? (
          <div className="p-3"><Empty>Brak sygnałów. Pojawią się po zaimportowaniu i przeliczeniu fundamentów.</Empty></div>
        ) : (
          <div className="scroll-thin overflow-auto">
            <table className="dt">
              <thead>
                <tr>
                  <th>Ticker</th>
                  <th>Spółka</th>
                  <th>Sygnał</th>
                  <th>Wskaźnik</th>
                  <th className="r">Poprzednio</th>
                  <th className="r">Obecnie</th>
                  <th>Okres</th>
                  <th className="r">Kapitalizacja</th>
                  <th className="r">Pewność</th>
                  <th>Wyjaśnienie</th>
                </tr>
              </thead>
              <tbody>
                {data.signals.map((s) => (
                  <tr key={s.id}>
                    <td><Link to={`/company/${s.symbol}`} className="num font-semibold text-accent">{s.symbol}</Link></td>
                    <td className="max-w-[180px] truncate">{s.name}</td>
                    <td><Badge tone={s.polarity === 'warning' ? 'warn' : 'pos'}>{SIGNAL_PL[s.signal_type] ?? s.signal_type}</Badge></td>
                    <td className="text-muted">{s.metric}</td>
                    <td className="r num">{fmtVal(s.metric, s.previous_value)}</td>
                    <td className="r num">{fmtVal(s.metric, s.current_value)}</td>
                    <td className="num text-faint">{s.period_end}</td>
                    <td className="r"><Num value={s.market_cap ?? null} unit="money" /></td>
                    <td className="r num">{(s.confidence * 100).toFixed(0)}%</td>
                    <td className="max-w-[360px] truncate text-muted" title={`${s.explanation}\nŹródło: ${s.source}`}>{s.explanation}</td>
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
