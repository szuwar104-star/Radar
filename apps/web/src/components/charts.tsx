import { useEffect, useRef } from 'react';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, Legend, ComposedChart } from 'recharts';
import { fmtMoney, fmtPct, fmtNumber } from '@equity-radar/core';

const axis = { stroke: 'var(--faint)', fontSize: 10, tickLine: false, axisLine: { stroke: 'var(--line)' } };
const tooltipStyle = { background: 'var(--panel)', border: '1px solid var(--line-strong)', borderRadius: 3, fontSize: 11, color: 'var(--fg)' };
const SERIES = ['var(--accent)', 'var(--info)', 'var(--pos)', 'var(--neg)', 'var(--muted)'];

export type ChartUnit = 'money' | 'pct' | 'number';
const fmt = (u: ChartUnit) => (v: number) => (u === 'money' ? fmtMoney(v) : u === 'pct' ? fmtPct(v, 0) : fmtNumber(v));

/** Bar chart for statement line items. Nulls are gaps — never plotted as zero. */
export function SeriesBars({ data, keys, unit, height = 200, derivedKey }: { data: Array<Record<string, unknown>>; keys: Array<{ key: string; label: string }>; unit: ChartUnit; height?: number; derivedKey?: string }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 6, right: 6, left: 0, bottom: 0 }}>
        <CartesianGrid stroke="var(--line)" vertical={false} />
        <XAxis dataKey="label" {...axis} />
        <YAxis {...axis} width={58} tickFormatter={fmt(unit)} />
        <Tooltip
          contentStyle={tooltipStyle}
          cursor={{ fill: 'var(--panel-2)' }}
          formatter={(v: unknown, name: unknown, item: { payload?: Record<string, unknown> }) => [
            v === null || v === undefined ? 'brak danych' : fmt(unit)(v as number) + (derivedKey && item.payload?.[derivedKey] ? ' (wyliczone)' : ''),
            String(name),
          ]}
        />
        {keys.length > 1 && <Legend wrapperStyle={{ fontSize: 11 }} />}
        {keys.map((k, i) => (
          <Bar key={k.key} dataKey={k.key} name={k.label} fill={SERIES[i % SERIES.length]} maxBarSize={28} isAnimationActive={false} />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

export function SeriesLines({ data, keys, unit, height = 200 }: { data: Array<Record<string, unknown>>; keys: Array<{ key: string; label: string }>; unit: ChartUnit; height?: number }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 6, right: 6, left: 0, bottom: 0 }}>
        <CartesianGrid stroke="var(--line)" vertical={false} />
        <XAxis dataKey="label" {...axis} />
        <YAxis {...axis} width={50} tickFormatter={fmt(unit)} />
        <Tooltip contentStyle={tooltipStyle} formatter={(v: unknown, n: unknown) => [v === null || v === undefined ? 'brak danych' : fmt(unit)(v as number), String(n)]} />
        {keys.length > 1 && <Legend wrapperStyle={{ fontSize: 11 }} />}
        {keys.map((k, i) => (
          <Line key={k.key} dataKey={k.key} name={k.label} stroke={SERIES[i % SERIES.length]} dot={{ r: 2 }} strokeWidth={1.5} connectNulls={false} isAnimationActive={false} />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}

export function BarsWithLine({ data, bar, line, height = 220 }: { data: Array<Record<string, unknown>>; bar: { key: string; label: string; unit: ChartUnit }; line: { key: string; label: string; unit: ChartUnit }; height?: number }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <ComposedChart data={data} margin={{ top: 6, right: 6, left: 0, bottom: 0 }}>
        <CartesianGrid stroke="var(--line)" vertical={false} />
        <XAxis dataKey="label" {...axis} />
        <YAxis yAxisId="l" {...axis} width={58} tickFormatter={fmt(bar.unit)} />
        <YAxis yAxisId="r" orientation="right" {...axis} width={44} tickFormatter={fmt(line.unit)} />
        <Tooltip contentStyle={tooltipStyle} formatter={(v: unknown, n: unknown) => [v === null || v === undefined ? 'brak danych' : String(n) === line.label ? fmt(line.unit)(v as number) : fmt(bar.unit)(v as number), String(n)]} />
        <Legend wrapperStyle={{ fontSize: 11 }} />
        <Bar yAxisId="l" dataKey={bar.key} name={bar.label} fill="var(--accent)" maxBarSize={28} isAnimationActive={false} />
        <Line yAxisId="r" dataKey={line.key} name={line.label} stroke="var(--info)" dot={{ r: 2 }} connectNulls={false} isAnimationActive={false} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

/** Daily price chart using TradingView Lightweight Charts (loaded lazily). */
export function PriceChart({ bars, height = 260 }: { bars: Array<{ date: string; close: number }>; height?: number }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!el.current || bars.length === 0) return;
    let disposed = false;
    let cleanup = () => {};
    void import('lightweight-charts').then(({ createChart, AreaSeries, ColorType }) => {
      if (disposed || !el.current) return;
      const css = getComputedStyle(document.documentElement);
      const v = (n: string) => css.getPropertyValue(n).trim();
      const chart = createChart(el.current, {
        height,
        layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: v('--faint'), fontSize: 10 },
        grid: { vertLines: { visible: false }, horzLines: { color: v('--line') } },
        rightPriceScale: { borderColor: v('--line') },
        timeScale: { borderColor: v('--line') },
        autoSize: true,
      });
      const series = chart.addSeries(AreaSeries, { lineColor: v('--accent'), topColor: v('--accent') + '33', bottomColor: 'transparent', lineWidth: 2 });
      series.setData(bars.map((b) => ({ time: b.date, value: b.close })));
      chart.timeScale().fitContent();
      cleanup = () => chart.remove();
    });
    return () => {
      disposed = true;
      cleanup();
    };
  }, [bars, height]);
  return <div ref={el} style={{ height }} />;
}
