import { useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';
import { DASH, fmtByUnit, isProvisionalVerdict, VERDICT_DISCLAIMER, VERDICT_LABEL, type FieldUnit, type VerdictCode } from '@equity-radar/core';

export const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(' ');

export function Panel({ title, actions, children, className, dense, subtitle }: { title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; dense?: boolean }) {
  return (
    <section className={cx('rounded-md border border-line bg-panel', className)}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-3 border-b border-line px-3 py-2">
          <div className="min-w-0">
            <h2 className="truncate text-[12px] font-semibold uppercase tracking-wide text-muted">{title}</h2>
            {subtitle && <p className="truncate text-2xs text-faint">{subtitle}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={dense ? '' : 'p-3'}>{children}</div>
    </section>
  );
}

export function Button({ variant = 'default', size = 'md', className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'default' | 'primary' | 'ghost' | 'danger'; size?: 'sm' | 'md' }) {
  return (
    <button
      {...p}
      className={cx(
        'inline-flex items-center gap-1.5 rounded border font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        size === 'sm' ? 'h-6 px-2 text-2xs' : 'h-7 px-2.5 text-xs',
        variant === 'primary' && 'border-accent bg-accent text-accent-fg hover:brightness-110',
        variant === 'default' && 'border-line-strong bg-panel-2 text-fg hover:border-faint',
        variant === 'ghost' && 'border-transparent text-muted hover:bg-panel-2 hover:text-fg',
        variant === 'danger' && 'border-line-strong bg-panel-2 text-neg hover:border-neg',
        className,
      )}
    />
  );
}

export function Input(p: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...p} className={cx('h-7 rounded border border-line-strong bg-panel px-2 text-xs text-fg placeholder:text-faint focus:border-accent focus:outline-none', p.className)} />;
}

export function Select({ children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...p} className={cx('h-7 rounded border border-line-strong bg-panel px-1.5 text-xs text-fg focus:border-accent focus:outline-none', p.className)}>
      {children}
    </select>
  );
}

export function Badge({ tone = 'neutral', children, title }: { tone?: 'neutral' | 'pos' | 'neg' | 'warn' | 'info' | 'accent'; children: ReactNode; title?: string }) {
  const tones: Record<string, string> = {
    neutral: 'border-line-strong text-muted',
    pos: 'border-pos/40 text-pos',
    neg: 'border-neg/40 text-neg',
    warn: 'border-warn/40 text-warn',
    info: 'border-info/40 text-info',
    accent: 'border-accent/50 text-accent',
  };
  return (
    <span title={title} className={cx('inline-flex items-center rounded-sm border px-1.5 py-px text-2xs font-medium uppercase tracking-wide', tones[tone])}>
      {children}
    </span>
  );
}

/** A number formatted by unit. Missing values render as an explicit dash with the reason in a tooltip. */
export function Num({ value, unit, currency, signed, reason, title, className }: { value: unknown; unit: FieldUnit; currency?: string | null; signed?: boolean; reason?: string | null; title?: string; className?: string }) {
  if (value === null || value === undefined || (typeof value === 'number' && !Number.isFinite(value))) {
    return (
      <span className={cx('num text-faint', className)} title={reason ? `Niedostępne: ${reason}` : 'Niedostępne'}>
        {DASH}
      </span>
    );
  }
  const n = typeof value === 'number' ? value : Number(value);
  const tone = signed && Number.isFinite(n) ? (n > 0 ? 'text-pos' : n < 0 ? 'text-neg' : '') : '';
  return (
    <span className={cx('num', tone, className)} title={title}>
      {signed && n > 0 && unit === 'pct' ? '+' : ''}
      {fmtByUnit(n, unit, currency ?? 'USD')}
    </span>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: Array<{ id: T; label: string }>; value: T; onChange: (t: T) => void }) {
  return (
    <div className="scroll-thin flex gap-0.5 overflow-x-auto border-b border-line" role="tablist">
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={cx('-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-xs font-medium', value === t.id ? 'border-accent text-fg' : 'border-transparent text-muted hover:text-fg')}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Empty({ children, title }: { children?: ReactNode; title?: string }) {
  return (
    <div className="flex flex-col items-start gap-1 rounded border border-dashed border-line-strong px-3 py-4 text-xs text-muted">
      {title && <div className="font-medium text-fg">{title}</div>}
      {children}
    </div>
  );
}

/** Explicit "this data is not available" state — used instead of hiding or faking panels. */
export function Unavailable({ what, reason }: { what: string; reason: string }) {
  return (
    <div className="rounded border border-dashed border-line-strong px-3 py-3 text-xs">
      <div className="mb-0.5 flex items-center gap-2 font-medium text-fg">
        <Badge>Niedostępne</Badge> {what}
      </div>
      <div className="text-muted">{reason}</div>
    </div>
  );
}

export function ErrorBox({ error }: { error: unknown }) {
  return <div className="rounded border border-neg/40 bg-neg/5 px-3 py-2 text-xs text-neg">{error instanceof Error ? error.message : String(error)}</div>;
}

export function Loading({ label = 'Ładowanie' }: { label?: string }) {
  return <div className="animate-pulse px-1 py-3 text-xs text-faint">{label}…</div>;
}

export function Stat({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="truncate text-2xs uppercase tracking-wide text-faint">{label}</div>
      <div className="mt-0.5 text-[15px] font-medium">{children}</div>
      {hint && <div className="truncate text-2xs text-faint">{hint}</div>}
    </div>
  );
}

export function Freshness({ at, label }: { at: string | null | undefined; label?: string }) {
  if (!at) return <span className="text-2xs text-faint">{label ? `${label}: ` : ''}nigdy</span>;
  const d = new Date(at.includes('T') ? at : at.replace(' ', 'T') + 'Z');
  const days = (Date.now() - d.getTime()) / 86_400_000;
  const tone = days > 30 ? 'text-warn' : 'text-faint';
  return (
    <span className={cx('text-2xs', tone)} title={d.toISOString()}>
      {label ? `${label}: ` : ''}
      {d.toISOString().slice(0, 10)}
      {days > 30 ? ' (nieaktualne)' : ''}
    </span>
  );
}

export function ScoreBar({ value, risk }: { value: number | null; risk?: boolean }) {
  if (value === null) return <span className="num text-faint" title="Za mało danych do oceny">—</span>;
  const good = risk ? 100 - value : value;
  const color = good >= 65 ? 'bg-pos' : good >= 40 ? 'bg-warn' : 'bg-neg';
  return (
    <span className="inline-flex items-center gap-1.5" title={risk ? 'Wyżej = większe ryzyko' : 'Wyżej = lepiej'}>
      <span className="num w-6 text-right">{value.toFixed(0)}</span>
      <span className="h-1.5 w-10 rounded-sm bg-panel-2">
        <span className={cx('block h-1.5 rounded-sm', color)} style={{ width: `${Math.max(2, value)}%` }} />
      </span>
    </span>
  );
}

export function Confirm({ label, onConfirm, children }: { label: string; onConfirm: () => void; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        {children}
      </Button>
    );
  return (
    <span className="inline-flex items-center gap-1 text-2xs">
      {label}
      <Button variant="danger" size="sm" onClick={() => (setOpen(false), onConfirm())}>
        Tak
      </Button>
      <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
        Nie
      </Button>
    </span>
  );
}

/** KUPUJ / OBSERWUJ / UNIKAJ badge (or a provisional one before a price is known); null renders a neutral "brak danych". */
export function VerdictBadge({ code }: { code: string | null | undefined }) {
  const tone = { buy: 'pos', watch: 'warn', avoid: 'neg', strong_nv: 'pos', watch_nv: undefined } as const;
  if (!code || !(code in VERDICT_LABEL)) return <Badge title={VERDICT_DISCLAIMER}>brak danych</Badge>;
  const provisional = isProvisionalVerdict(code);
  const title = provisional ? `Ocena wstępna z samych fundamentów (bez ceny i wyceny). ${VERDICT_DISCLAIMER}` : VERDICT_DISCLAIMER;
  return (
    <span className={provisional ? 'opacity-80' : undefined}>
      <Badge tone={tone[code as VerdictCode]} title={title}>{VERDICT_LABEL[code as VerdictCode]}</Badge>
    </span>
  );
}
