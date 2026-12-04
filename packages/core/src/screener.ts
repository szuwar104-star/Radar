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
  F('name', 'Spółka', 'Company', 'text'),
  F('exchange', 'Giełda', 'Company', 'text'),
  F('country', 'Kraj', 'Company', 'text'),
  F('sector', 'Sektor', 'Company', 'text'),
  F('industry', 'Branża', 'Company', 'text'),
  F('marketCap', 'Kapitalizacja', 'Company', 'money'),
  F('price', 'Cena', 'Market', 'money'),
  F('avgVolume', 'Śr. wolumen (3 mies.)', 'Market', 'number'),
  F('perf1m', 'Zmiana 1M', 'Market', 'pct', true),
  F('perf3m', 'Zmiana 3M', 'Market', 'pct', true),
  F('perf6m', 'Zmiana 6M', 'Market', 'pct', true),
  F('perf12m', 'Zmiana 12M', 'Market', 'pct', true),
  F('distFrom52wHigh', 'Od szczytu 52 tyg.', 'Market', 'pct', true, 'Wartość ujemna = poniżej 52-tygodniowego maksimum'),

  F('revenueGrowthYoY', 'Wzrost przychodów r/r', 'Growth', 'pct', true),
  F('revenueGrowthQoQYoY', 'Wzrost przych. (ost. kw. r/r)', 'Growth', 'pct', true),
  F('revenueCagr3y', 'CAGR przychodów 3 l.', 'Growth', 'pct', true),
  F('revenueCagr5y', 'CAGR przychodów 5 l.', 'Growth', 'pct', true),
  F('epsGrowthYoY', 'Wzrost EPS r/r', 'Growth', 'pct', true),
  F('epsCagr3y', 'CAGR EPS 3 l.', 'Growth', 'pct', true),
  F('grossProfitGrowthYoY', 'Wzrost zysku brutto', 'Growth', 'pct', true),
  F('operatingIncomeGrowthYoY', 'Wzrost zysku operac.', 'Growth', 'pct', true),
  F('fcfGrowthYoY', 'Wzrost FCF', 'Growth', 'pct', true),

  F('grossMargin', 'Marża brutto', 'Profitability', 'pct', true),
  F('operatingMargin', 'Marża operacyjna', 'Profitability', 'pct', true),
  F('netMargin', 'Marża netto', 'Profitability', 'pct', true),
  F('fcfMargin', 'Marża FCF', 'Profitability', 'pct', true),
  F('roic', 'ROIC', 'Profitability', 'pct', true),
  F('roe', 'ROE', 'Profitability', 'pct', true),
  F('roa', 'ROA', 'Profitability', 'pct', true),
  F('grossMarginChangeYoY', 'Zmiana marży brutto r/r', 'Profitability', 'pct', true),
  F('operatingMarginChangeYoY', 'Zmiana marży operac. r/r', 'Profitability', 'pct', true),

  F('cash', 'Gotówka i inw. krótkoterm.', 'Financial health', 'money', true),
  F('totalDebt', 'Zadłużenie', 'Financial health', 'money'),
  F('netDebt', 'Dług netto', 'Financial health', 'money'),
  F('debtToEbitda', 'Dług / EBITDA', 'Financial health', 'ratio'),
  F('netDebtToEbitda', 'Dług netto / EBITDA', 'Financial health', 'ratio'),
  F('currentRatio', 'Płynność bieżąca', 'Financial health', 'ratio', true),
  F('interestCoverage', 'Pokrycie odsetek', 'Financial health', 'ratio', true),
  F('operatingCashFlow', 'Przepływy operacyjne', 'Financial health', 'money', true),
  F('freeCashFlow', 'Wolne przepływy (FCF)', 'Financial health', 'money', true),

  F('pe', 'C/Z', 'Valuation', 'ratio'),
  F('peg', 'PEG', 'Valuation', 'ratio'),
  F('priceToSales', 'C/S', 'Valuation', 'ratio'),
  F('priceToBook', 'C/WK', 'Valuation', 'ratio'),
  F('priceToFcf', 'C/FCF', 'Valuation', 'ratio'),
  F('evToSales', 'EV/Sales', 'Valuation', 'ratio'),
  F('evToEbitda', 'EV/EBITDA', 'Valuation', 'ratio'),
  F('fcfYield', 'Rentowność FCF', 'Valuation', 'pct', true),

  F('sharesGrowthYoY', 'Wzrost liczby akcji r/r', 'Dilution', 'pct'),
  F('sharesGrowth3y', 'Wzrost liczby akcji 3 l.', 'Dilution', 'pct'),
  F('sbc', 'SBC', 'Dilution', 'money'),
  F('sbcToRevenue', 'SBC / przychody', 'Dilution', 'pct'),
  F('sbcToOcf', 'SBC / przepł. operac.', 'Dilution', 'pct'),

  F('verdict', 'Sygnał', 'Scores', 'text', undefined, 'KUPUJ / OBSERWUJ / UNIKAJ według stałych reguł z ocen jakości, wzrostu, wyceny, ryzyka i rozwodnienia. Bez ceny: ocena wstępna z samych fundamentów („MOCNE · BEZ WYCENY” albo „OBSERWUJ · BEZ WYCENY”). Nie jest poradą inwestycyjną.'),
  F('qualityScore', 'Jakość', 'Scores', 'score', true),
  F('growthScore', 'Wzrost', 'Scores', 'score', true),
  F('valuationScore', 'Wycena', 'Scores', 'score', true),
  F('riskScore', 'Ryzyko (wyżej = ryzykowniej)', 'Scores', 'score', false),

  F('fundamentalsAsOf', 'Fundamenty z dnia', 'Data', 'date'),
  F('priceAsOf', 'Cena z dnia', 'Data', 'date'),
  F('metricCoverage', 'Pokrycie danymi', 'Data', 'pct', true),
];

export const GROUP_LABEL: Record<FieldGroup, string> = {
  Company: 'Spółka',
  Growth: 'Wzrost',
  Profitability: 'Rentowność',
  'Financial health': 'Kondycja finansowa',
  Valuation: 'Wycena',
  Dilution: 'Rozwodnienie',
  Market: 'Rynek',
  Scores: 'Oceny',
  Data: 'Dane',
};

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
  if (!q || typeof q !== 'object') throw new ScreenerValidationError('Zapytanie musi być obiektem');
  const query = q as ScreenerQuery;
  const filters = Array.isArray(query.filters) ? query.filters : [];
  if (filters.length > 40) throw new ScreenerValidationError('Za dużo filtrów (maks. 40)');
  for (const f of filters) {
    const field = FIELD_BY_KEY.get(f.field);
    if (!field) throw new ScreenerValidationError(`Nieznane pole: ${f.field}`);
    const numeric = field.unit !== 'text' && field.unit !== 'date';
    switch (f.op) {
      case 'gt':
      case 'gte':
      case 'lt':
      case 'lte':
        if (!numeric || typeof f.value !== 'number' || !Number.isFinite(f.value)) throw new ScreenerValidationError(`${f.field}: wymagana wartość liczbowa`);
        break;
      case 'between':
        if (!numeric || typeof f.value !== 'number' || typeof f.value2 !== 'number') throw new ScreenerValidationError(`${f.field}: wymagane dwie wartości liczbowe`);
        if (f.value > f.value2) throw new ScreenerValidationError(`${f.field}: dolna granica jest większa od górnej`);
        break;
      case 'eq':
        if (typeof f.value !== 'string' && typeof f.value !== 'number') throw new ScreenerValidationError(`${f.field}: wymagana wartość`);
        break;
      case 'in':
        if (!Array.isArray(f.value) || f.value.length === 0 || f.value.length > 100) throw new ScreenerValidationError(`${f.field}: wymagane 1–100 wartości`);
        break;
      case 'contains':
        if (field.unit !== 'text' || typeof f.value !== 'string') throw new ScreenerValidationError(`${f.field}: wymagana wartość tekstowa`);
        break;
      case 'notNull':
      case 'isNull':
        break;
      default:
        throw new ScreenerValidationError(`Nieznany operator: ${String((f as ScreenerFilter).op)}`);
    }
  }
  const sortField = query.sort?.field ?? 'marketCap';
  if (!FIELD_BY_KEY.has(sortField)) throw new ScreenerValidationError(`Nieznane pole sortowania: ${sortField}`);
  const dir = query.sort?.dir === 'asc' ? 'asc' : 'desc';
  const pageSize = Math.min(Math.max(Math.trunc(query.pageSize ?? 50), 1), 200);
  const page = Math.max(Math.trunc(query.page ?? 1), 1);
  const search = typeof query.search === 'string' ? query.search.trim().slice(0, 64) : undefined;
  const columns = Array.isArray(query.columns) ? query.columns.filter((c) => FIELD_BY_KEY.has(c)) : undefined;
  return { filters, sort: { field: sortField, dir }, page, pageSize, search, columns };
}
