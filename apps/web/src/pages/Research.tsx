import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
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
        <h1 className="text-base font-semibold">AI Research</h1>
        <p className="text-2xs text-faint">Reports are generated on request from a company page, using only stored data with source citations. Identical inputs reuse the previous report at no cost.</p>
      </div>
      <Panel title="Budget">
        <div className="flex flex-wrap gap-6 text-xs">
          <span>Model: <b>{data.usage.model}</b></span>
          <span>This month: <b className="num">${data.usage.monthSpendUsd.toFixed(2)}</b> of <span className="num">${data.usage.monthlyBudgetUsd.toFixed(2)}</span></span>
          <Link to="/settings" className="text-accent">Change budget / model</Link>
        </div>
        {!data.usage.configured && <div className="mt-2"><Unavailable what="Claude API" reason="ANTHROPIC_API_KEY is not set on the server. See README → Secrets." /></div>}
      </Panel>
      <Panel dense title="Reports">
        {data.reports.length === 0 ? (
          <div className="p-3"><Empty>No reports yet. Open a company and use the AI Research tab.</Empty></div>
        ) : (
          <table className="dt">
            <thead><tr><th>Requested</th><th>Ticker</th><th>Status</th><th>Summary</th><th className="r">Tokens in/out</th><th className="r">Cost</th></tr></thead>
            <tbody>
              {data.reports.map((r) => (
                <tr key={r.id}>
                  <td className="num">{r.requested_at.slice(0, 16)}</td>
                  <td><Link to={`/company/${r.symbol}`} className="num font-semibold text-accent">{r.symbol}</Link></td>
                  <td><Badge tone={r.status === 'done' ? 'pos' : r.status === 'failed' ? 'neg' : 'warn'}>{r.status}</Badge></td>
                  <td className="max-w-[480px] truncate">{r.status === 'done' ? <Link to={`/research/${r.id}`} className="hover:text-accent">{r.summary || 'Open report'}</Link> : <span className="text-faint">{r.error ?? '—'}</span>}</td>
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
  if (!r) return <Empty title="Report not available">Status: {data.meta.status}</Empty>;
  const exportMd = () => {
    const md = [`# Research report #${data.meta.id}`, `Model: ${data.meta.model} · Generated ${r.generatedAt}`, '', `> ${r.summary}`, '', ...r.sections.flatMap((s) => [`## ${s.title}`, s.markdown, '']), '## Sources', ...r.sources.map((s) => `- [${s.id}] ${s.label}${s.url ? ` — ${s.url}` : ''}`)].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }));
    a.download = `research-report-${data.meta.id}.md`;
    a.click();
  };
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <Link to={`/research`} className="text-2xs text-faint hover:text-fg">← All reports</Link>
          <h1 className="text-base font-semibold">Research report #{data.meta.id}</h1>
          <p className="text-2xs text-faint">{data.meta.model} · {r.generatedAt.slice(0, 16).replace('T', ' ')} · AI-generated from stored data; verify against cited sources. Not investment advice.</p>
        </div>
        <div className="flex gap-1">
          <Button onClick={exportMd}>Export Markdown</Button>
          <Button onClick={() => window.print()}>Print / PDF</Button>
        </div>
      </div>
      {(r.validation.unknownCitations.length > 0 || r.validation.uncitedSections.length > 0) && (
        <div className="rounded border border-warn/40 px-3 py-2 text-2xs text-warn">
          Validation: {r.validation.unknownCitations.length > 0 && `citations without a matching source: ${r.validation.unknownCitations.join(', ')}. `}
          {r.validation.uncitedSections.length > 0 && `sections without citations: ${r.validation.uncitedSections.join(', ')}.`}
        </div>
      )}
      <Panel title="Summary"><p className="text-xs">{r.summary}</p></Panel>
      {r.sections.map((s) => (
        <Panel key={s.id} title={s.title}>
          <div className="prose-report text-xs leading-relaxed" dangerouslySetInnerHTML={{ __html: renderMarkdown(s.markdown) }} />
        </Panel>
      ))}
      {(r.missing_information.length > 0 || r.conflicts.length > 0) && (
        <Panel title="Missing information & conflicts">
          <ul className="list-disc pl-4 text-xs text-muted">
            {r.missing_information.map((m) => <li key={m}>{m}</li>)}
            {r.conflicts.map((m) => <li key={m} className="text-warn">{m}</li>)}
          </ul>
        </Panel>
      )}
      <Panel title="Sources">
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
