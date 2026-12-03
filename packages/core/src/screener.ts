/**
 * Screener field registry shared by the API (SQL builder) and the UI (filter
 * editor, column formatting). The `column` is the screener_rows column name.
 */

export type FieldUnit = 'pct' | 'ratio' | 'money' | 'number' | 'score' | 'text' | 'date';
export type FieldGroup =
  | 'Company'
  | 'Growth'
  | 'Profitability'
  | 'Financial health'
  | 'Valuation'
  | 'Dilution'
  | 'Market'
  | 'Scores'
  | 'Data';

export interface ScreenerField {
  key: string;
  column: string;
  label: string;
  group: FieldGroup;
  unit: FieldUnit;
  /** True if higher is generally "better" — used only for default sort direction, never for judgement. */
  higherIsBetter?: boolean;
  description?: string;
}

/** camelCase → snake_case column name; "YoY" and "QoQ" are treated as single words. */
export function toColumn(key: string): string {
  return key
    .replace(/QoQYoY/g, 'Lastq')
    .replace(/YoY/g, 'Yoy')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase();
}

const F = (key: string, label: string, group: FieldGroup, unit: FieldUnit, higherIsBetter?: boolean, description?: string): ScreenerField => ({
  key,
  column: toColumn(key),
  label,
  group,
  unit,
  higherIsBetter,
  description,
});

export const SCREENER_FIELDS: ScreenerField[] = [
  F('symbol', 'Ticker', 'Company', 'text'),
  F('name', 'Company', 'Company', 'text'),
  F('exchange', 'Exchange', 'Company', 'text'),
  F('country', 'Country', 'Company', 'text'),
  F('sector', 'Sector', 'Company', 'text'),
  F('industry', 'Industry', 'Company', 'text'),
  F('marketCap', 'Market cap', 'Company', 'money'),
  F('price', 'Price', 'Market', 'money'),
  F('avgVolume', 'Avg volume (3m)', 'Market', 'number'),
  F('perf1m', '1M perf.', 'Market', 'pct', true),
  F('perf3m', '3M perf.', 'Market', 'pct', true),
  F('perf6m', '6M perf.', 'Market', 'pct', true),
  F('perf12m', '12M perf.', 'Market', 'pct', true),
  F('distFrom52wHigh', 'From 52w high', 'Market', 'pct', true, 'Negative = below the 52-week high'),

  F('revenueGrowthYoY', 'Revenue growth YoY', 'Growth', 'pct', true),
  F('revenueGrowthQoQYoY', 'Rev. growth (last Q YoY)', 'Growth', 'pct', true),
  F('revenueCagr3y', 'Revenue CAGR 3y', 'Growth', 'pct', true),
  F('revenueCagr5y', 'Revenue CAGR 5y', 'Growth', 'pct', true),
  F('epsGrowthYoY', 'EPS growth YoY', 'Growth', 'pct', true),
  F('epsCagr3y', 'EPS CAGR 3y', 'Growth', 'pct', true),
  F('grossProfitGrowthYoY', 'Gross profit growth', 'Growth', 'pct', true),
  F('operatingIncomeGrowthYoY', 'Op. income growth', 'Growth', 'pct', true),
  F('fcfGrowthYoY', 'FCF growth', 'Growth', 'pct', true),

  F('grossMargin', 'Gross margin', 'Profitability', 'pct', true),
  F('operatingMargin', 'Operating margin', 'Profitability', 'pct', true),
  F('netMargin', 'Net margin', 'Profitability', 'pct', true),
  F('fcfMargin', 'FCF margin', 'Profitability', 'pct', true),
  F('roic', 'ROIC', 'Profitability', 'pct', true),
  F('roe', 'ROE', 'Profitability', 'pct', true),
  F('roa', 'ROA', 'Profitability', 'pct', true),
  F('grossMarginChangeYoY', 'Gross margin Δ YoY', 'Profitability', 'pct', true),
  F('operatingMarginChangeYoY', 'Op. margin Δ YoY', 'Profitability', 'pct', true),

  F('cash', 'Cash & ST inv.', 'Financial health', 'money', true),
  F('totalDebt', 'Total debt', 'Financial health', 'money'),
  F('netDebt', 'Net debt', 'Financial health', 'money'),
  F('debtToEbitda', 'Debt / EBITDA', 'Financial health', 'ratio'),
  F('netDebtToEbitda', 'Net debt / EBITDA', 'Financial health', 'ratio'),
  F('currentRatio', 'Current ratio', 'Financial health', 'ratio', true),
  F('interestCoverage', 'Interest coverage', 'Financial health', 'ratio', true),
  F('operatingCashFlow', 'Operating cash flow', 'Financial health', 'money', true),
  F('freeCashFlow', 'Free cash flow', 'Financial health', 'money', true),

  F('pe', 'P/E', 'Valuation', 'ratio'),
  F('peg', 'PEG', 'Valuation', 'ratio'),
  F('priceToSales', 'P/S', 'Valuation', 'ratio'),
  F('priceToBook', 'P/B', 'Valuation', 'ratio'),
  F('priceToFcf', 'P/FCF', 'Valuation', 'ratio'),
  F('evToSales', 'EV/Sales', 'Valuation', 'ratio'),
  F('evToEbitda', 'EV/EBITDA', 'Valuation', 'ratio'),
  F('fcfYield', 'FCF yield', 'Valuation', 'pct', true),

  F('sharesGrowthYoY', 'Shares growth YoY', 'Dilution', 'pct'),
  F('sharesGrowth3y', 'Shares growth 3y', 'Dilution', 'pct'),
  F('sbc', 'SBC', 'Dilution', 'money'),
  F('sbcToRevenue', 'SBC / revenue', 'Dilution', 'pct'),
  F('sbcToOcf', 'SBC / OCF', 'Dilution', 'pct'),

  F('qualityScore', 'Quality', 'Scores', 'score', true),
  F('growthScore', 'Growth', 'Scores', 'score', true),
  F('valuationScore', 'Valuation', 'Scores', 'score', true),
  F('riskScore', 'Risk (higher = riskier)', 'Scores', 'score', false),

  F('fundamentalsAsOf', 'Fundamentals as of', 'Data', 'date'),
  F('priceAsOf', 'Price as of', 'Data', 'date'),
  F('metricCoverage', 'Metric coverage', 'Data', 'pct', true),
];

export const FIELD_BY_KEY = new Map(SCREENER_FIELDS.map((f) => [f.key, f]));

export type FilterOp = 'gt' | 'gte' | 'lt' | 'lte' | 'between' | 'eq' | 'in' | 'contains' | 'notNull' | 'isNull';

export interface ScreenerFilter {
  field: string;
  op: FilterOp;
  value?: number | string | Array<string>;
  value2?: number;
}

export interface ScreenerQuery {
  filters: ScreenerFilter[];
  sort?: { field: string; dir: 'asc' | 'desc' };
  page?: number;
  pageSize?: number;
  search?: string;
  columns?: string[];
}

export class ScreenerValidationError extends Error {}

/** Validate and normalize a screener query. Throws ScreenerValidationError. */
export function validateQuery(q: unknown): Required<Omit<ScreenerQuery, 'search' | 'columns'>> & Pick<ScreenerQuery, 'search' | 'columns'> {
  if (!q || typeof q !== 'object') throw new ScreenerValidationError('Query must be an object');
  const query = q as ScreenerQuery;
  const filters = Array.isArray(query.filters) ? query.filters : [];
  if (filters.length > 40) throw new ScreenerValidationError('Too many filters (max 40)');
  for (const f of filters) {
    const field = FIELD_BY_KEY.get(f.field);
    if (!field) throw new ScreenerValidationError(`Unknown field: ${f.field}`);
    const numeric = field.unit !== 'text' && field.unit !== 'date';
    switch (f.op) {
      case 'gt':
      case 'gte':
      case 'lt':
      case 'lte':
        if (!numeric || typeof f.value !== 'number' || !Number.isFinite(f.value)) throw new ScreenerValidationError(`${f.field}: numeric value required`);
        break;
      case 'between':
        if (!numeric || typeof f.value !== 'number' || typeof f.value2 !== 'number') throw new ScreenerValidationError(`${f.field}: two numeric values required`);
        if (f.value > f.value2) throw new ScreenerValidationError(`${f.field}: lower bound exceeds upper bound`);
        break;
      case 'eq':
        if (typeof f.value !== 'string' && typeof f.value !== 'number') throw new ScreenerValidationError(`${f.field}: value required`);
        break;
      case 'in':
        if (!Array.isArray(f.value) || f.value.length === 0 || f.value.length > 100) throw new ScreenerValidationError(`${f.field}: 1–100 values required`);
        break;
      case 'contains':
        if (field.unit !== 'text' || typeof f.value !== 'string') throw new ScreenerValidationError(`${f.field}: text value required`);
        break;
      case 'notNull':
      case 'isNull':
        break;
      default:
        throw new ScreenerValidationError(`Unknown operator: ${String((f as ScreenerFilter).op)}`);
    }
  }
  const sortField = query.sort?.field ?? 'marketCap';
  if (!FIELD_BY_KEY.has(sortField)) throw new ScreenerValidationError(`Unknown sort field: ${sortField}`);
  const dir = query.sort?.dir === 'asc' ? 'asc' : 'desc';
  const pageSize = Math.min(Math.max(Math.trunc(query.pageSize ?? 50), 1), 200);
  const page = Math.max(Math.trunc(query.page ?? 1), 1);
  const search = typeof query.search === 'string' ? query.search.trim().slice(0, 64) : undefined;
  const columns = Array.isArray(query.columns) ? query.columns.filter((c) => FIELD_BY_KEY.has(c)) : undefined;
  return { filters, sort: { field: sortField, dir }, page, pageSize, search, columns };
}
