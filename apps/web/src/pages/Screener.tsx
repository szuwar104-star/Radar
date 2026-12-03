import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FIELD_BY_KEY, SCREENER_FIELDS, type FieldGroup, type FilterOp, type ScreenerFilter } from '@equity-radar/core';
import { api, downloadPost } from '../lib/api';
import { fromApiFilters, isTextField, scaleFor, toApiFilters, type UiFilter } from '../lib/screener';
import { Badge, Button, cx, Empty, ErrorBox, Input, Loading, Num, Panel, ScoreBar, Select } from '../components/ui';

const DEFAULT_COLUMNS = ['symbol', 'name', 'sector', 'marketCap', 'price', 'revenueGrowthYoY', 'grossMargin', 'operatingMargin', 'fcfMargin', 'evToSales', 'pe', 'sharesGrowthYoY', 'growthScore', 'qualityScore', 'valuationScore', 'riskScore', 'fundamentalsAsOf'];
const NUM_OPS: Array<[FilterOp, string]> = [['gt', '>'], ['gte', '≥'], ['lt', '<'], ['lte', '≤'], ['between', 'between'], ['notNull', 'has value'], ['isNull', 'is missing']];
const TEXT_OPS: Array<[FilterOp, string]> = [['in', 'is one of'], ['contains', 'contains'], ['notNull', 'has value'], ['isNull', 'is missing']];
const GROUPS = [...new Set(SCREENER_FIELDS.map((f) => f.group))] as FieldGroup[];

interface ScreenResult {
  rows: Array<Record<string, unknown> & { company_id: number; currency: string | null }>;
  total: number;
  page: number;
  pageSize: number;
  columns: string[];
}

function FieldSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)} className="w-48">
      {GROUPS.map((g) => (
        <optgroup key={g} label={g}>
          {SCREENER_FIELDS.filter((f) => f.group === g && f.key !== 'symbol' && f.key !== 'name').map((f) => (
            <option key={f.key} value={f.key}>
              {f.label}
            </option>
          ))}
        </optgroup>
      ))}
    </Select>
  );
}

function FilterRow({ f, onChange, onRemove }: { f: UiFilter; onChange: (f: UiFilter) => void; onRemove: () => void }) {
  const text = isTextField(f.field);
  const ops = text ? TEXT_OPS : NUM_OPS;
  const { suffix } = scaleFor(f.field);
  const needsValue = f.op !== 'notNull' && f.op !== 'isNull';
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <FieldSelect value={f.field} onChange={(field) => onChange({ ...f, field, op: isTextField(field) ? 'in' : 'gt', a: '', b: '' })} />
      <Select value={f.op} onChange={(e) => onChange({ ...f, op: e.target.value as FilterOp })} className="w-24">
        {ops.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </Select>
      {needsValue && (
        <>
          <Input value={f.a} onChange={(e) => onChange({ ...f, a: e.target.value })} className={text ? 'w-52' : 'w-24'} placeholder={text ? 'comma-separated' : 'value'} inputMode={text ? 'text' : 'decimal'} aria-label="Filter value" />
          {f.op === 'between' && (
            <>
              <span className="text-faint">and</span>
              <Input value={f.b} onChange={(e) => onChange({ ...f, b: e.target.value })} className="w-24" placeholder="value" inputMode="decimal" aria-label="Upper bound" />
            </>
          )}
          {!text && <span className="w-4 text-2xs text-faint">{suffix}</span>}
        </>
      )}
      <Button variant="ghost" size="sm" onClick={onRemove} aria-label="Remove filter">
        ✕
      </Button>
    </div>
  );
}

function Cell({ k, row }: { k: string; row: ScreenResult['rows'][number] }) {
  const f = FIELD_BY_KEY.get(k);
  const v = row[k];
  if (!f) return null;
  if (k === 'symbol') return <span className="num font-semibold text-accent">{String(v)}</span>;
  if (f.unit === 'text') return <>{(v as string) ?? <span className="text-faint">—</span>}</>;
  if (f.unit === 'date') return <span className="num text-faint">{v ? String(v).slice(0, 10) : '—'}</span>;
  if (f.unit === 'score') return <ScoreBar value={(v as number) ?? null} risk={k === 'riskScore'} />;
  const signed = f.group === 'Growth' || (f.group === 'Market' && f.unit === 'pct') || k.endsWith('ChangeYoY');
  return <Num value={v} unit={f.unit} currency={row.currency} signed={signed} />;
}

export default function Screener() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const [ui, setUi] = useState<UiFilter[]>([]);
  const [applied, setApplied] = useState<ScreenerFilter[]>([]);
  const [sort, setSort] = useState<{ field: string; dir: 'asc' | 'desc' }>({ field: 'marketCap', dir: 'desc' });
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [columns, setColumns] = useState<string[]>(DEFAULT_COLUMNS);
  const [selected, setSelected] = useState<number[]>([]);
  const [showCols, setShowCols] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [warn, setWarn] = useState<string | null>(null);
  const pageSize = 50;

  const body = useMemo(() => ({ filters: applied, sort, page, pageSize, search: search || undefined, columns }), [applied, sort, page, search, columns]);
  const { data, error, isFetching } = useQuery({ queryKey: ['screener', body], queryFn: () => api<ScreenResult>('/screener', { method: 'POST', json: body }), placeholderData: keepPreviousData });
  const screens = useQuery({ queryKey: ['screens'], queryFn: () => api<{ screens: Array<{ id: number; name: string; query: { filters: ScreenerFilter[]; sort: typeof sort; columns?: string[] } }> }>('/screens') });
  const save = useMutation({
    mutationFn: () => api('/screens', { method: 'POST', json: { name: saveName, query: { filters: applied, sort, columns } } }),
    onSuccess: () => (setSaveName(''), qc.invalidateQueries({ queryKey: ['screens'] })),
  });
  const del = useMutation({ mutationFn: (id: number) => api(`/screens/${id}`, { method: 'DELETE' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['screens'] }) });

  const apply = () => {
    const { filters, incomplete } = toApiFilters(ui);
    setWarn(incomplete.length ? `Ignored incomplete filter(s): ${incomplete.map((k) => FIELD_BY_KEY.get(k)?.label ?? k).join(', ')}` : null);
    setApplied(filters);
    setPage(1);
  };
  const toggleSort = (k: string) => setSort((s) => (s.field === k ? { field: k, dir: s.dir === 'desc' ? 'asc' : 'desc' } : { field: k, dir: FIELD_BY_KEY.get(k)?.unit === 'text' ? 'asc' : 'desc' }));
  const pages = data ? Math.max(1, Math.ceil(data.total / pageSize)) : 1;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-base font-semibold">Stock Screener</h1>
          <p className="text-2xs text-faint">Filters run against imported, computed data. Missing metrics never pass a numeric condition.</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Select
            value=""
            onChange={(e) => {
              const s = screens.data?.screens.find((x) => String(x.id) === e.target.value);
              if (!s) return;
              setUi(fromApiFilters(s.query.filters));
              setApplied(s.query.filters);
              setSort(s.query.sort);
              if (s.query.columns?.length) setColumns(s.query.columns);
              setPage(1);
            }}
            className="w-44"
            aria-label="Load saved screen"
          >
            <option value="">Load saved screen…</option>
            {screens.data?.screens.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
          <Button onClick={() => downloadPost('/screener/export', { filters: applied, sort, search: search || undefined, columns }, 'equity-radar-screen.csv')}>Export CSV</Button>
          <Button disabled={selected.length < 2} onClick={() => nav(`/compare?ids=${selected.join(',')}`)}>
            Compare ({selected.length})
          </Button>
        </div>
      </div>

      <Panel
        title="Filters"
        actions={
          <>
            <Button size="sm" onClick={() => setUi((u) => [...u, { id: crypto.randomUUID(), field: 'revenueGrowthYoY', op: 'gt', a: '', b: '' }])}>
              + Add filter
            </Button>
            <Button size="sm" variant="primary" onClick={apply}>
              Apply
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-2">
          {ui.length === 0 && <p className="text-xs text-faint">No filters — showing all screenable companies. Combine any number of conditions (AND).</p>}
          {ui.map((f) => (
            <FilterRow key={f.id} f={f} onChange={(n) => setUi((u) => u.map((x) => (x.id === f.id ? n : x)))} onRemove={() => setUi((u) => u.filter((x) => x.id !== f.id))} />
          ))}
          {warn && <p className="text-2xs text-warn">{warn}</p>}
          <div className="mt-1 flex flex-wrap items-center gap-2 border-t border-line pt-2">
            <Input value={search} onChange={(e) => (setSearch(e.target.value), setPage(1))} placeholder="Filter by ticker or name" className="w-56" />
            <div className="relative">
              <Button size="sm" onClick={() => setShowCols((s) => !s)}>
                Columns ({columns.length})
              </Button>
              {showCols && (
                <div className="absolute z-20 mt-1 max-h-96 w-[560px] max-w-[90vw] overflow-auto rounded border border-line-strong bg-panel p-3 shadow-lg">
                  <div className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
                    {GROUPS.map((g) => (
                      <div key={g}>
                        <div className="mb-1 text-2xs font-semibold uppercase text-faint">{g}</div>
                        {SCREENER_FIELDS.filter((f) => f.group === g && f.key !== 'symbol' && f.key !== 'name').map((f) => (
                          <label key={f.key} className="flex items-center gap-1.5 py-0.5 text-xs">
                            <input type="checkbox" checked={columns.includes(f.key)} onChange={(e) => setColumns((c) => (e.target.checked ? [...c, f.key] : c.filter((x) => x !== f.key)))} />
                            {f.label}
                          </label>
                        ))}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <span className="ml-auto flex items-center gap-1.5">
              <Input value={saveName} onChange={(e) => setSaveName(e.target.value)} placeholder="Save current screen as…" className="w-48" />
              <Button size="sm" disabled={!saveName.trim() || save.isPending} onClick={() => save.mutate()}>
                Save
              </Button>
            </span>
          </div>
          {screens.data && screens.data.screens.length > 0 && (
            <div className="flex flex-wrap gap-1.5 text-2xs text-faint">
              Saved:
              {screens.data.screens.map((s) => (
                <span key={s.id} className="inline-flex items-center gap-1 rounded border border-line px-1.5">
                  {s.name}
                  <button className="text-faint hover:text-neg" onClick={() => del.mutate(s.id)} aria-label={`Delete ${s.name}`}>
                    ✕
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </Panel>

      {error && <ErrorBox error={error} />}

      <Panel
        dense
        title={data ? `${data.total.toLocaleString()} ${data.total === 1 ? 'company' : 'companies'}` : 'Results'}
        subtitle="Click a column to sort. — = unavailable (hover for reason on company pages)."
        actions={isFetching ? <span className="text-2xs text-faint">updating…</span> : null}
      >
        {!data ? (
          <Loading />
        ) : data.total === 0 ? (
          <div className="p-3">
            <Empty title="No companies match">
              If the database is empty, import the company universe and fundamentals from <Link to="/data-sources" className="text-accent underline">Data Sources</Link>.
            </Empty>
          </div>
        ) : (
          <div className="scroll-thin max-h-[calc(100vh-330px)] overflow-auto">
            <table className="dt">
              <thead>
                <tr>
                  <th className="w-6" />
                  {data.columns.map((k) => {
                    const f = FIELD_BY_KEY.get(k)!;
                    const right = f.unit !== 'text';
                    return (
                      <th key={k} className={cx(right && 'r', 'cursor-pointer select-none')} onClick={() => toggleSort(k)} title={f.description}>
                        {f.label}
                        {sort.field === k ? (sort.dir === 'desc' ? ' ▾' : ' ▴') : ''}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.company_id} className="cursor-pointer" onClick={() => nav(`/company/${encodeURIComponent(String(r.symbol))}`)}>
                    <td onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        aria-label={`Select ${String(r.symbol)}`}
                        checked={selected.includes(r.company_id)}
                        onChange={(e) => setSelected((s) => (e.target.checked ? [...s, r.company_id].slice(-6) : s.filter((x) => x !== r.company_id)))}
                      />
                    </td>
                    {data.columns.map((k) => (
                      <td key={k} className={FIELD_BY_KEY.get(k)!.unit !== 'text' ? 'r' : 'max-w-[220px] truncate'} title={FIELD_BY_KEY.get(k)!.unit === 'text' ? String(r[k] ?? '') : undefined}>
                        <Cell k={k} row={r} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && data.total > 0 && (
          <div className="flex items-center justify-between border-t border-line px-3 py-2 text-2xs text-muted">
            <span>
              Page {page} of {pages}
            </span>
            <span className="flex gap-1">
              <Button size="sm" disabled={page <= 1} onClick={() => setPage(1)}>
                «
              </Button>
              <Button size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                Prev
              </Button>
              <Button size="sm" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
                Next
              </Button>
            </span>
          </div>
        )}
      </Panel>
      {applied.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {applied.map((f, i) => (
            <Badge key={i} tone="accent">
              {FIELD_BY_KEY.get(f.field)?.label} {f.op} {Array.isArray(f.value) ? f.value.join('/') : typeof f.value === 'string' ? f.value : typeof f.value === 'number' ? String(+(f.value / scaleFor(f.field).factor).toPrecision(6)) + scaleFor(f.field).suffix : ''}
              {f.value2 !== undefined ? `–${+(f.value2 / scaleFor(f.field).factor).toPrecision(6)}${scaleFor(f.field).suffix}` : ''}
            </Badge>
          ))}
        </div>
      )}
    </div>
  );
}
