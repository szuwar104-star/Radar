import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FIELD_BY_KEY, GROUP_LABEL, SCREEN_PRESETS, SCREENER_FIELDS, type FieldGroup, type FilterOp, type ScreenerFilter } from '@equity-radar/core';
import { api, downloadPost } from '../lib/api';
import { plSpolki } from '../lib/labels';
import { buildReportPrompt, PROMPT_COLUMNS, PROMPT_MAX } from '../lib/reportPrompt';
import { fromApiFilters, isTextField, scaleFor, toApiFilters, type UiFilter } from '../lib/screener';
import { Badge, Button, cx, Empty, ErrorBox, Input, Loading, Num, Panel, ScoreBar, Select, VerdictBadge } from '../components/ui';

const DEFAULT_COLUMNS = ['symbol', 'name', 'verdict', 'sector', 'marketCap', 'price', 'revenueGrowthYoY', 'revenueCagr3y', 'grossMargin', 'operatingMargin', 'fcfMargin', 'roic', 'roe', 'netDebtToEbitda', 'sharesGrowthYoY', 'evToSales', 'pe', 'qualityScore', 'growthScore', 'valuationScore', 'riskScore', 'fundamentalsAsOf'];
const NUM_OPS: Array<[FilterOp, string]> = [['gt', '>'], ['gte', '≥'], ['lt', '<'], ['lte', '≤'], ['between', 'między'], ['notNull', 'ma wartość'], ['isNull', 'brak danych']];
const TEXT_OPS: Array<[FilterOp, string]> = [['in', 'jedno z'], ['contains', 'zawiera'], ['notNull', 'ma wartość'], ['isNull', 'brak danych']];
const GROUPS = [...new Set(SCREENER_FIELDS.map((f) => f.group))] as FieldGroup[];

interface ScreenResult {
  rows: Array<Record<string, unknown> & { company_id: number; currency: string | null }>;
  total: number;
  page: number;
  pageSize: number;
  columns: string[];
}

// Signal tabs: one click to see only what the rules rate as worth buying. Provisional signals
// (no price yet) are grouped with their full counterparts and marked "bez wyceny" in the table.
const SIGNAL_TABS = [
  { id: 'buy', label: 'Warto kupić', codes: ['buy', 'strong_nv'], hint: 'KUPUJ oraz MOCNE · BEZ WYCENY (fundamenty spełniają progi KUPUJ, brak jeszcze ceny).' },
  { id: 'watch', label: 'Obserwuj', codes: ['watch', 'watch_nv'], hint: 'OBSERWUJ oraz OBSERWUJ · BEZ WYCENY.' },
  { id: 'avoid', label: 'Unikaj', codes: ['avoid'], hint: 'UNIKAJ: przynajmniej jedna czerwona flaga.' },
  { id: 'all', label: 'Wszystkie', codes: null, hint: 'Wszystkie spółki z danymi, także bez sygnału.' },
] as const;
type SignalTab = (typeof SIGNAL_TABS)[number]['id'];
const tabFilter = (id: SignalTab): ScreenerFilter[] => {
  const codes = SIGNAL_TABS.find((t) => t.id === id)?.codes;
  return codes ? [{ field: 'verdict', op: 'in', value: [...codes] }] : [];
};

// One-click shortcut to the strictest ready-made screen, shown before the signal tabs.
const BEST_PRESET = 'most-attractive';

const OP_SYMBOL: Record<string, string> = { gt: '>', gte: '≥', lt: '<', lte: '≤', between: 'między', in: '∈', contains: 'zawiera', eq: '=', notNull: 'ma wartość', isNull: 'brak danych' };

const filterText = (f: ScreenerFilter) => {
  const sc = scaleFor(f.field);
  const v = Array.isArray(f.value) ? f.value.join('/') : typeof f.value === 'string' ? f.value : typeof f.value === 'number' ? String(+(f.value / sc.factor).toPrecision(6)) + sc.suffix : '';
  const v2 = f.value2 !== undefined ? `–${+(f.value2 / sc.factor).toPrecision(6)}${sc.suffix}` : '';
  return `${FIELD_BY_KEY.get(f.field)?.label ?? f.field} ${OP_SYMBOL[f.op] ?? f.op} ${v}${v2}`;
};


function FieldSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)} className="w-48">
      {GROUPS.map((g) => (
        <optgroup key={g} label={GROUP_LABEL[g]}>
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
          <Input value={f.a} onChange={(e) => onChange({ ...f, a: e.target.value })} className={text ? 'w-52' : 'w-24'} placeholder={text ? 'oddzielone przecinkami' : 'wartość'} inputMode={text ? 'text' : 'decimal'} aria-label="Wartość filtra" />
          {f.op === 'between' && (
            <>
              <span className="text-faint">i</span>
              <Input value={f.b} onChange={(e) => onChange({ ...f, b: e.target.value })} className="w-24" placeholder="wartość" inputMode="decimal" aria-label="Górna granica" />
            </>
          )}
          {!text && <span className="w-4 text-2xs text-faint">{suffix}</span>}
        </>
      )}
      <Button variant="ghost" size="sm" onClick={onRemove} aria-label="Usuń filtr">
        ✕
      </Button>
    </div>
  );
}

function Cell({ k, row }: { k: string; row: ScreenResult['rows'][number] }) {
  const f = FIELD_BY_KEY.get(k);
  const v = row[k];
  if (!f) return null;
  if (k === 'verdict') return <VerdictBadge code={v as string | null} />;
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
  const [tab, setTab] = useState<SignalTab>('buy');
  const effective = useMemo(() => [...tabFilter(tab), ...applied], [tab, applied]);
  const [sort, setSort] = useState<{ field: string; dir: 'asc' | 'desc' }>({ field: 'marketCap', dir: 'desc' });
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [columns, setColumns] = useState<string[]>(DEFAULT_COLUMNS);
  const [selected, setSelected] = useState<number[]>([]);
  const [showCols, setShowCols] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [warn, setWarn] = useState<string | null>(null);
  const [preset, setPreset] = useState<string | null>(null);
  const [reportList, setReportList] = useState<string | null>(null);
  const pageSize = 50;

  const loadPreset = (id: string) => {
    const p = SCREEN_PRESETS.find((x) => x.id === id);
    if (!p) return;
    setUi(fromApiFilters(p.filters));
    setApplied(p.filters);
    setSort(p.sort);
    setPreset(p.id);
    if (p.signal) setTab(p.signal);
    setWarn(null);
    setPage(1);
  };

  // A ready-to-paste prompt for Claude: the companies from the current view (tab + filters + search,
  // in the current sort order) with the app's metrics, and what Claude should fill in and rank.
  const buildReportList = useMutation({
    mutationFn: async () => {
      const res = await api<ScreenResult>('/screener', {
        method: 'POST',
        json: { filters: effective, sort, page: 1, pageSize: PROMPT_MAX, search: search || undefined, columns: PROMPT_COLUMNS },
      });
      const t = SIGNAL_TABS.find((x) => x.id === tab);
      return buildReportPrompt({
        date: new Date().toISOString().slice(0, 10),
        rows: res.rows,
        total: res.total,
        filters: applied,
        presetName: SCREEN_PRESETS.find((x) => x.id === preset)?.name,
        tabLabel: t && t.id !== 'all' ? t.label : undefined,
        search: search || undefined,
      });
    },
    onSuccess: async (text) => {
      setReportList(text);
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        // Clipboard can be blocked; the text stays visible to copy by hand.
      }
    },
  });

  const body = useMemo(() => ({ filters: effective, sort, page, pageSize, search: search || undefined, columns }), [effective, sort, page, search, columns]);
  // How many companies each tab would show with the current filters (count-only reads, no writes).
  const counts = useQuery({
    queryKey: ['screener-counts', applied, search],
    queryFn: async () =>
      Object.fromEntries(
        await Promise.all(
          SIGNAL_TABS.map(async (t) => {
            const r = await api<ScreenResult>('/screener', { method: 'POST', json: { filters: [...tabFilter(t.id), ...applied], sort, page: 1, pageSize: 1, search: search || undefined, columns: ['symbol'] } });
            return [t.id, r.total] as const;
          }),
        ),
      ) as Record<SignalTab, number>,
    placeholderData: keepPreviousData,
  });
  // When nothing passes, show how many companies meet each condition on its own, so the
  // blocking condition (or missing data) is visible instead of a bare "0 spółek".
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  const breakdown = useQuery({
    queryKey: ['screener-breakdown', applied, search],
    enabled: breakdownOpen && applied.length > 0,
    queryFn: async () => {
      const count = (filters: ScreenerFilter[]) =>
        api<ScreenResult>('/screener', { method: 'POST', json: { filters, sort, page: 1, pageSize: 1, search: search || undefined, columns: ['symbol'] } }).then((r) => r.total);
      const [base, ...each] = await Promise.all([count([]), ...applied.map((f) => count([f]))]);
      return { base, each };
    },
  });
  const { data, error, isFetching } = useQuery({ queryKey: ['screener', body], queryFn: () => api<ScreenResult>('/screener', { method: 'POST', json: body }), placeholderData: keepPreviousData });
  const screens = useQuery({ queryKey: ['screens'], queryFn: () => api<{ screens: Array<{ id: number; name: string; query: { filters: ScreenerFilter[]; sort: typeof sort; columns?: string[] } }> }>('/screens') });
  const save = useMutation({
    mutationFn: () => api('/screens', { method: 'POST', json: { name: saveName, query: { filters: effective, sort, columns } } }),
    onSuccess: () => (setSaveName(''), qc.invalidateQueries({ queryKey: ['screens'] })),
  });
  const del = useMutation({ mutationFn: (id: number) => api(`/screens/${id}`, { method: 'DELETE' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['screens'] }) });

  const apply = () => {
    const { filters, incomplete } = toApiFilters(ui);
    setWarn(incomplete.length ? `Pominięto niekompletne filtry: ${incomplete.map((k) => FIELD_BY_KEY.get(k)?.label ?? k).join(', ')}` : null);
    setApplied(filters);
    setPreset(null);
    setPage(1);
  };
  const toggleSort = (k: string) => setSort((s) => (s.field === k ? { field: k, dir: s.dir === 'desc' ? 'asc' : 'desc' } : { field: k, dir: FIELD_BY_KEY.get(k)?.unit === 'text' ? 'asc' : 'desc' }));
  const pages = data ? Math.max(1, Math.ceil(data.total / pageSize)) : 1;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-base font-semibold">Skaner akcji</h1>
          <p className="text-2xs text-faint">Filtry działają na zaimportowanych i przeliczonych danych. Brakujący wskaźnik nigdy nie spełnia warunku liczbowego.</p>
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
            aria-label="Wczytaj zapisany skan"
          >
            <option value="">Wczytaj zapisany skan…</option>
            {screens.data?.screens.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
          <Select value="" onChange={(e) => loadPreset(e.target.value)} className="w-56" aria-label="Gotowe filtry z Twoich promptów">
            <option value="">Gotowe filtry z promptów…</option>
            {SCREEN_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
          <Button onClick={() => buildReportList.mutate()} disabled={buildReportList.isPending} title={`Kopiuje do schowka gotowy prompt dla Claude: do ${PROMPT_MAX} spółek z bieżącej listy (zakładka, filtry, wyszukiwanie, sortowanie) z metrykami z aplikacji i instrukcją, co uzupełnić i jak ułożyć ranking`}>
            {buildReportList.isPending ? 'Przygotowuję…' : 'Kopiuj prompt'}
          </Button>
          <Button onClick={() => downloadPost('/screener/export', { filters: effective, sort, search: search || undefined, columns }, 'equity-radar-skan.csv')}>Eksport CSV</Button>
          <Button disabled={selected.length < 2} onClick={() => nav(`/compare?ids=${selected.join(',')}`)}>
            Porównaj ({selected.length})
          </Button>
        </div>
      </div>

      <Panel
        title="Filtry"
        actions={
          <>
            <Button size="sm" onClick={() => setUi((u) => [...u, { id: crypto.randomUUID(), field: 'revenueGrowthYoY', op: 'gt', a: '', b: '' }])}>
              + Dodaj filtr
            </Button>
            <Button size="sm" variant="primary" onClick={apply}>
              Zastosuj
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-2">
          {ui.length === 0 && <p className="text-xs text-faint">Brak filtrów — widać wszystkie spółki z danymi. Możesz łączyć dowolną liczbę warunków (wszystkie muszą być spełnione).</p>}
          {ui.map((f) => (
            <FilterRow key={f.id} f={f} onChange={(n) => setUi((u) => u.map((x) => (x.id === f.id ? n : x)))} onRemove={() => setUi((u) => u.filter((x) => x.id !== f.id))} />
          ))}
          {warn && <p className="text-2xs text-warn">{warn}</p>}
          {preset && <p className="text-2xs text-muted">{SCREEN_PRESETS.find((p) => p.id === preset)?.description}</p>}
          <div className="mt-1 flex flex-wrap items-center gap-2 border-t border-line pt-2">
            <Input value={search} onChange={(e) => (setSearch(e.target.value), setPage(1))} placeholder="Filtruj po tickerze lub nazwie" className="w-56" />
            <div className="relative">
              <Button size="sm" onClick={() => setShowCols((s) => !s)}>
                Kolumny ({columns.length})
              </Button>
              {showCols && (
                <div className="absolute z-20 mt-1 max-h-96 w-[560px] max-w-[90vw] overflow-auto rounded border border-line-strong bg-panel p-3 shadow-lg">
                  <div className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
                    {GROUPS.map((g) => (
                      <div key={g}>
                        <div className="mb-1 text-2xs font-semibold uppercase text-faint">{GROUP_LABEL[g]}</div>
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
              <Input value={saveName} onChange={(e) => setSaveName(e.target.value)} placeholder="Zapisz bieżący skan jako…" className="w-48" />
              <Button size="sm" disabled={!saveName.trim() || save.isPending} onClick={() => save.mutate()}>
                Zapisz
              </Button>
            </span>
          </div>
          {screens.data && screens.data.screens.length > 0 && (
            <div className="flex flex-wrap gap-1.5 text-2xs text-faint">
              Zapisane:
              {screens.data.screens.map((s) => (
                <span key={s.id} className="inline-flex items-center gap-1 rounded border border-line px-1.5">
                  {s.name}
                  <button className="text-faint hover:text-neg" onClick={() => del.mutate(s.id)} aria-label={`Usuń ${s.name}`}>
                    ✕
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </Panel>

      <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Sygnał">
        <Button
          size="sm"
          variant={preset === BEST_PRESET ? 'primary' : undefined}
          aria-pressed={preset === BEST_PRESET}
          title={SCREEN_PRESETS.find((p) => p.id === BEST_PRESET)?.description}
          onClick={() => loadPreset(BEST_PRESET)}
        >
          ★ Najatrakcyjniejsze
        </Button>
        <span className="mx-0.5 h-4 border-l border-line" aria-hidden />
        {SIGNAL_TABS.map((t) => (
          <Button key={t.id} size="sm" variant={tab === t.id ? 'primary' : undefined} role="tab" aria-selected={tab === t.id} title={t.hint} onClick={() => (setTab(t.id), setPage(1))}>
            {t.label}
            {counts.data ? ` (${counts.data[t.id].toLocaleString('pl-PL')})` : ''}
          </Button>
        ))}
        <span className="text-2xs text-faint">{SIGNAL_TABS.find((t) => t.id === tab)?.hint} Sygnał to przesiew według stałych reguł, nie porada inwestycyjna.</span>
      </div>

      {error && <ErrorBox error={error} />}
      {buildReportList.error && <ErrorBox error={buildReportList.error} />}
      {reportList && (
        <Panel
          dense
          title="Prompt dla Claude"
          subtitle="Skopiowany do schowka. Wklej go w czacie projektu Invest – Claude uzupełni ceny, cele analityków, forward C/Z, MA200, katalizatory i ryzyka."
          actions={
            <Button size="sm" variant="ghost" onClick={() => setReportList(null)}>
              Zamknij
            </Button>
          }
        >
          <textarea readOnly value={reportList} className="h-72 w-full resize-y rounded border border-line bg-transparent p-2 font-mono text-2xs" onFocus={(e) => e.currentTarget.select()} aria-label="Prompt dla Claude" />
        </Panel>
      )}

      <Panel
        dense
        title={data ? `${data.total.toLocaleString('pl-PL')} ${plSpolki(data.total)}` : 'Wyniki'}
        subtitle="Kliknij nagłówek, aby posortować. — = brak danych (powód widać po najechaniu na stronie spółki)."
        actions={isFetching ? <span className="text-2xs text-faint">aktualizacja…</span> : null}
      >
        {!data ? (
          <Loading />
        ) : data.total === 0 ? (
          <div className="p-3">
            <Empty title="Żadna spółka nie spełnia warunków">
              {tab !== 'all' && <>Sprawdź zakładkę „Wszystkie”: może spółki nie mają jeszcze sygnału albo żadna nie spełnia progów tej grupy. </>}
              {applied.length > 0 && <>Liczby przy zakładkach też uwzględniają filtry powyżej: wszystkie warunki muszą być spełnione naraz. </>}
              Jeśli baza jest pusta, zaimportuj listę spółek i fundamenty w zakładce <Link to="/data-sources" className="text-accent underline">Źródła danych</Link>.
            </Empty>
            {applied.length > 0 && (
              <div className="mt-3 text-sm">
                {!breakdownOpen ? (
                  <Button size="sm" onClick={() => setBreakdownOpen(true)}>
                    Który warunek odcina spółki?
                  </Button>
                ) : !breakdown.data ? (
                  breakdown.error ? <ErrorBox error={breakdown.error} /> : <Loading />
                ) : (
                  <>
                    <div className="mb-1 text-muted">Spółki w bazie: {breakdown.data.base.toLocaleString('pl-PL')}. Ile spełnia każdy warunek osobno (brak danych = niespełniony):</div>
                    <ul className="space-y-0.5">
                      {applied.map((f, i) => (
                        <li key={i} className={cx(breakdown.data.each[i] === 0 && 'text-neg')}>
                          {filterText(f)}: <b>{breakdown.data.each[i]!.toLocaleString('pl-PL')}</b>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            )}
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
                        aria-label={`Zaznacz ${String(r.symbol)}`}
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
              Strona {page} z {pages}
            </span>
            <span className="flex gap-1">
              <Button size="sm" disabled={page <= 1} onClick={() => setPage(1)}>
                «
              </Button>
              <Button size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                Wstecz
              </Button>
              <Button size="sm" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
                Dalej
              </Button>
            </span>
          </div>
        )}
      </Panel>
      {applied.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {applied.map((f, i) => (
            <Badge key={i} tone="accent">
              {filterText(f)}
            </Badge>
          ))}
        </div>
      )}
    </div>
  );
}
