import { FIELD_BY_KEY, type FilterOp, type ScreenerFilter } from '@equity-radar/core';

/** UI representation of a filter: values as the user types them (percent, $M). */
export interface UiFilter {
  id: string;
  field: string;
  op: FilterOp;
  a: string;
  b: string;
}

/** Display scale per unit: pct entered as 20 → 0.20; money entered in $M. */
export function scaleFor(field: string): { factor: number; suffix: string } {
  const unit = FIELD_BY_KEY.get(field)?.unit;
  if (field === 'price') return { factor: 1, suffix: '' }; // a share price is entered as-is, not in millions
  if (unit === 'pct') return { factor: 0.01, suffix: '%' };
  if (unit === 'money') return { factor: 1e6, suffix: 'M' };
  if (unit === 'ratio') return { factor: 1, suffix: '×' };
  return { factor: 1, suffix: '' };
}

export function isTextField(field: string): boolean {
  const u = FIELD_BY_KEY.get(field)?.unit;
  return u === 'text' || u === 'date';
}

/** Convert UI filters to API filters. Incomplete filters are dropped (and reported). */
export function toApiFilters(ui: UiFilter[]): { filters: ScreenerFilter[]; incomplete: string[] } {
  const filters: ScreenerFilter[] = [];
  const incomplete: string[] = [];
  for (const f of ui) {
    const { factor } = scaleFor(f.field);
    const parse = (s: string) => (s.trim() === '' ? NaN : Number(s.replace(',', '.')) * factor);
    if (f.op === 'notNull' || f.op === 'isNull') {
      filters.push({ field: f.field, op: f.op });
    } else if (f.op === 'in') {
      const vals = f.a.split(',').map((s) => s.trim()).filter(Boolean);
      if (vals.length) filters.push({ field: f.field, op: 'in', value: vals });
      else incomplete.push(f.field);
    } else if (f.op === 'contains' || (f.op === 'eq' && isTextField(f.field))) {
      if (f.a.trim()) filters.push({ field: f.field, op: f.op, value: f.a.trim() });
      else incomplete.push(f.field);
    } else if (f.op === 'between') {
      const a = parse(f.a);
      const b = parse(f.b);
      if (Number.isFinite(a) && Number.isFinite(b)) filters.push({ field: f.field, op: 'between', value: Math.min(a, b), value2: Math.max(a, b) });
      else incomplete.push(f.field);
    } else {
      const a = parse(f.a);
      if (Number.isFinite(a)) filters.push({ field: f.field, op: f.op, value: a });
      else incomplete.push(f.field);
    }
  }
  return { filters, incomplete };
}

/** Inverse of toApiFilters, for loading saved screens. */
export function fromApiFilters(api: ScreenerFilter[]): UiFilter[] {
  return api.map((f, i) => {
    const { factor } = scaleFor(f.field);
    const show = (v: unknown) => (typeof v === 'number' ? String(+(v / factor).toPrecision(10)) : Array.isArray(v) ? v.join(', ') : String(v ?? ''));
    return { id: `${Date.now()}-${i}`, field: f.field, op: f.op, a: show(f.value), b: show(f.value2) };
  });
}
