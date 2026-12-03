import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { fmtDec } from '@equity-radar/core';
import { STATUS_PL } from '../lib/labels';
import { Badge, Button, Empty, ErrorBox, Loading, Num, Panel, Unavailable } from '../components/ui';

interface ReportList {
  reports: Array<{ id: number; company_id: number; status: string; model: string; summary: string | null; cost_usd: number | null; input_tokens: number | null; output_tokens: number | null; requested_at: string; error: string | null; symbol: string; name: string }>;
  usage: { monthSpendUsd: number; monthlyBudgetUsd: number; model: string; configured: boolean };
}

export function ResearchList() {
  const { data, error } = useQuery({ queryKey: ['research-all'], queryFn: () => api<ReportList>('/research'), refetchInterval: 15_000 });
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  return (
    <div className="flex flex-col gap-3">
      <div>
        <h1 className="text-base font-semibold">Analizy AI</h1>
        <p className="text-2xs text-faint">Raporty generujesz na żądanie ze strony spółki. Korzystają tylko z zapisanych danych i podają źródła. Przy identycznych danych wejściowych używany jest poprzedni raport, bez kosztów.</p>
      </div>
      <Panel title="Budżet">
        <div className="flex flex-wrap gap-6 text-xs">
          <span>Model: <b>{data.usage.model}</b></span>
          <span>W tym miesiącu: <b className="num">{fmtDec(data.usage.monthSpendUsd)} USD</b> z <span className="num">{fmtDec(data.usage.monthlyBudgetUsd)} USD</span></span>
          <Link to="/settings" className="text-accent">Zmień budżet / model</Link>
        </div>
        {!data.usage.configured && <div className="mt-2"><Unavailable what="Claude API" reason="ANTHROPIC_API_KEY nie jest ustawiony na serwerze. Zobacz README → Wdrożenie." /></div>}
      </Panel>
      <Panel dense title="Raporty">
        {data.reports.length === 0 ? (
          <div className="p-3"><Empty>Brak raportów. Otwórz stronę spółki i użyj zakładki Analiza AI.</Empty></div>
        ) : (
          <table className="dt">
            <thead><tr><th>Zlecono</th><th>Ticker</th><th>Status</th><th>Podsumowanie</th><th className="r">Tokeny we/wy</th><th className="r">Koszt</th></tr></thead>
            <tbody>
              {data.reports.map((r) => (
                <tr key={r.id}>
                  <td className="num">{r.requested_at.slice(0, 16)}</td>
                  <td><Link to={`/company/${r.symbol}`} className="num font-semibold text-accent">{r.symbol}</Link></td>
                  <td><Badge tone={r.status === 'done' ? 'pos' : r.status === 'failed' ? 'neg' : 'warn'}>{STATUS_PL[r.status] ?? r.status}</Badge></td>
                  <td className="max-w-[480px] truncate">{r.status === 'done' ? <Link to={`/research/${r.id}`} className="hover:text-accent">{r.summary || 'Otwórz raport'}</Link> : <span className="text-faint">{r.error ?? '—'}</span>}</td>
                  <td className="r num text-faint">{r.input_tokens ?? '—'} / {r.output_tokens ?? '—'}</td>
                  <td className="r"><Num value={r.cost_usd} unit="money" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    </div>
  );
}

interface ReportResp {
  meta: { id: number; company_id: number; model: string; completed_at: string | null; status: string; cost_usd: number | null };
  report: null | {
    sections: Array<{ id: string; title: string; markdown: string }>;
    missing_information: string[];
    conflicts: string[];
    summary: string;
    sources: Array<{ id: string; kind: string; label: string; url?: string | null; period?: string | null; provider?: string | null }>;
    validation: { unknownCitations: string[]; uncitedSections: string[] };
    competitive_position_score: { value: number | null; rationale: string | null } | null;
    industry_outlook_score: { value: number | null; rationale: string | null } | null;
    generatedAt: string;
  };
}

/** Minimal, safe markdown: escapes HTML, then renders bold, bullet lists, paragraphs and [S#] citation links. */
export function renderMarkdown(md: string): string {
  const esc = md.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const blocks = esc.split(/\n{2,}/).map((b) => {
    const lines = b.split('\n');
    if (lines.every((l) => /^\s*[-*] /.test(l))) return `<ul>${lines.map((l) => `<li>${l.replace(/^\s*[-*] /, '')}</li>`).join('')}</ul>`;
    if (/^#{1,3} /.test(b)) return `<h3>${b.replace(/^#{1,3} /, '')}</h3>`;
    return `<p>${b.replace(/\n/g, '<br/>')}</p>`;
  });
  return blocks
    .join('')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\[((?:S\d+)(?:,\s*S\d+)*)\]/g, (_m, ids: string) => ids.split(/,\s*/).map((id) => `<a href="#src-${id}" class="text-accent">[${id}]</a>`).join(''));
}

export function ReportView() {
  const { id = '' } = useParams();
  const { data, error } = useQuery({ queryKey: ['report', id], queryFn: () => api<ReportResp>(`/research/${id}`) });
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const r = data.report;
  if (!r) return <Empty title="Raport niedostępny">Status: {STATUS_PL[data.meta.status] ?? data.meta.status}</Empty>;
  const exportMd = () => {
    const md = [`# Raport analityczny nr ${data.meta.id}`, `Model: ${data.meta.model} · Wygenerowano ${r.generatedAt}`, '', `> ${r.summary}`, '', ...r.sections.flatMap((s) => [`## ${s.title}`, s.markdown, '']), '## Źródła', ...r.sources.map((s) => `- [${s.id}] ${s.label}${s.url ? ` — ${s.url}` : ''}`)].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }));
    a.download = `raport-analityczny-${data.meta.id}.md`;
    a.click();
  };
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <Link to={`/research`} className="text-2xs text-faint hover:text-fg">← Wszystkie raporty</Link>
          <h1 className="text-base font-semibold">Raport analityczny nr {data.meta.id}</h1>
          <p className="text-2xs text-faint">{data.meta.model} · {r.generatedAt.slice(0, 16).replace('T', ' ')} · wygenerowany przez AI z zapisanych danych; sprawdzaj w podanych źródłach. To nie jest doradztwo inwestycyjne.</p>
        </div>
        <div className="flex gap-1">
          <Button onClick={exportMd}>Eksport Markdown</Button>
          <Button onClick={() => window.print()}>Drukuj / PDF</Button>
        </div>
      </div>
      {(r.validation.unknownCitations.length > 0 || r.validation.uncitedSections.length > 0) && (
        <div className="rounded border border-warn/40 px-3 py-2 text-2xs text-warn">
          Weryfikacja: {r.validation.unknownCitations.length > 0 && `odwołania bez pasującego źródła: ${r.validation.unknownCitations.join(', ')}. `}
          {r.validation.uncitedSections.length > 0 && `sekcje bez odwołań do źródeł: ${r.validation.uncitedSections.join(', ')}.`}
        </div>
      )}
      <Panel title="Podsumowanie"><p className="text-xs">{r.summary}</p></Panel>
      {r.sections.map((s) => (
        <Panel key={s.id} title={s.title}>
          <div className="prose-report text-xs leading-relaxed" dangerouslySetInnerHTML={{ __html: renderMarkdown(s.markdown) }} />
        </Panel>
      ))}
      {(r.missing_information.length > 0 || r.conflicts.length > 0) && (
        <Panel title="Brakujące informacje i rozbieżności">
          <ul className="list-disc pl-4 text-xs text-muted">
            {r.missing_information.map((m) => <li key={m}>{m}</li>)}
            {r.conflicts.map((m) => <li key={m} className="text-warn">{m}</li>)}
          </ul>
        </Panel>
      )}
      <Panel title="Źródła">
        <ol className="space-y-0.5 text-2xs">
          {r.sources.map((s) => (
            <li key={s.id} id={`src-${s.id}`}>
              <span className="num mr-1 text-accent">[{s.id}]</span>
              {s.url ? <a href={s.url} target="_blank" rel="noreferrer" className="hover:underline">{s.label}</a> : s.label}
              <span className="ml-1 text-faint">{s.kind}{s.provider ? ` · ${s.provider}` : ''}</span>
            </li>
          ))}
        </ol>
      </Panel>
    </div>
  );
}
