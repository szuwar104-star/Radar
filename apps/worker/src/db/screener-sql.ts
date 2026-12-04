import { FIELD_BY_KEY, SCREENER_FIELDS, validateQuery, type ScreenerFilter } from '@equity-radar/core';

export type ValidQuery = ReturnType<typeof validateQuery>;

const DEFAULT_COLUMNS = ['symbol', 'name', 'verdict', 'sector', 'marketCap', 'price', 'revenueGrowthYoY', 'revenueCagr3y', 'grossMargin', 'operatingMargin', 'fcfMargin', 'roic', 'roe', 'netDebtToEbitda', 'sharesGrowthYoY', 'evToSales', 'pe', 'qualityScore', 'growthScore', 'valuationScore', 'riskScore', 'fundamentalsAsOf', 'priceAsOf'];

/**
 * Build a parameterised SQL query for the screener. Column names come only
 * from the field registry (never from user input); values are bound parameters.
 * NULL metrics never satisfy a numeric condition — missing data is not treated as passing.
 */
export function buildScreenerSql(q: ValidQuery): { sql: string; countSql: string; params: unknown[]; columns: string[] } {
  const where: string[] = [];
  const params: unknown[] = [];
  const p = (v: unknown) => {
    params.push(v);
    return `?${params.length}`;
  };
  for (const f of q.filters as ScreenerFilter[]) {
    const col = FIELD_BY_KEY.get(f.field)!.column;
    switch (f.op) {
      case 'gt': where.push(`${col} > ${p(f.value)}`); break;
      case 'gte': where.push(`${col} >= ${p(f.value)}`); break;
      case 'lt': where.push(`${col} < ${p(f.value)}`); break;
      case 'lte': where.push(`${col} <= ${p(f.value)}`); break;
      case 'between': where.push(`${col} BETWEEN ${p(f.value)} AND ${p(f.value2)}`); break;
      case 'eq': where.push(`${col} = ${p(f.value)}`); break;
      case 'in': where.push(`${col} IN (${(f.value as string[]).map((v) => p(v)).join(', ')})`); break;
      case 'contains': where.push(`${col} LIKE ${p(`%${String(f.value).replace(/[%_\\]/g, (m) => `\\${m}`)}%`)} ESCAPE '\\'`); break;
      case 'notNull': where.push(`${col} IS NOT NULL`); break;
      case 'isNull': where.push(`${col} IS NULL`); break;
    }
  }
  if (q.search) {
    const s = q.search.replace(/[%_\\]/g, (m) => `\\${m}`);
    where.push(`(symbol LIKE ${p(`${s.toUpperCase()}%`)} ESCAPE '\\' OR name LIKE ${p(`%${s}%`)} ESCAPE '\\')`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const sortCol = FIELD_BY_KEY.get(q.sort.field)!.column;
  const columns = [...new Set(['symbol', 'name', ...(q.columns?.length ? q.columns : DEFAULT_COLUMNS)])];
  const select = ['company_id', 'currency', ...columns.map((k) => `${FIELD_BY_KEY.get(k)!.column} AS "${k}"`)].join(', ');
  const offset = (q.page - 1) * q.pageSize;
  return {
    sql: `SELECT ${select} FROM screener_rows ${whereSql} ORDER BY (${sortCol} IS NULL), ${sortCol} ${q.sort.dir.toUpperCase()}, company_id LIMIT ${q.pageSize} OFFSET ${offset}`,
    countSql: `SELECT COUNT(*) AS n FROM screener_rows ${whereSql}`,
    params,
    columns,
  };
}

export const ALL_COLUMNS = SCREENER_FIELDS.map((f) => f.key);

/**
 * CSV for Polish Excel/LibreOffice: semicolon separator, decimal comma, UTF-8 BOM.
 * Numbers are written unformatted (full precision); missing values are empty cells.
 */
export function toCsv(rows: Array<Record<string, unknown>>, columns: string[]): string {
  const esc = (v: unknown) => {
    if (v === null || v === undefined) return '';
    if (typeof v === 'number') return Number.isFinite(v) ? String(v).replace('.', ',') : '';
    const s = String(v);
    // Neutralise spreadsheet formula injection from provider-supplied text.
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return /[";\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const header = columns.map((c) => esc(FIELD_BY_KEY.get(c)?.label ?? c)).join(';');
  return '\ufeff' + [header, ...rows.map((r) => columns.map((c) => esc(r[c])).join(';'))].join('\r\n');
}
