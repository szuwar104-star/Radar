/**
 * SYNTHETIC TEST FIXTURE — NOT REAL COMPANY DATA.
 *
 * Builds a companyfacts document with the same *shape* as SEC EDGAR output
 * for a fictional company "SYNTHETIC TESTCO". Numbers are invented to exercise
 * the normalizer (YTD differencing, Q4 derivation, comparatives, restatements).
 * Must never be loaded into a production database.
 */
import type { SecCompanyFacts, SecFact } from '../../src/sec/companyfacts';

const Q_ENDS: Record<number, [string, string, string, string]> = {
  2022: ['2022-03-31', '2022-06-30', '2022-09-30', '2022-12-31'],
  2023: ['2023-03-31', '2023-06-30', '2023-09-30', '2023-12-31'],
  2024: ['2024-03-31', '2024-06-30', '2024-09-30', '2024-12-31'],
};
const Q_STARTS = (y: number) => [`${y}-01-01`, `${y}-04-01`, `${y}-07-01`, `${y}-10-01`];

// Quarterly series (millions → multiplied by 1e6 below)
export const SERIES = {
  revenue: { 2022: [100, 110, 120, 130], 2023: [120, 135, 150, 170], 2024: [160, 190, 225] },
  costOfRevenue: { 2022: [60, 64, 68, 72], 2023: [66, 72, 78, 85], 2024: [78, 89, 101] },
  operatingIncome: { 2022: [5, 6, 7, 8], 2023: [8, 10, 13, 17], 2024: [18, 24, 32] },
  netIncome: { 2022: [-4, -2, 1, 3], 2023: [4, 6, 8, 11], 2024: [12, 17, 23] },
  ocf: { 2022: [-8, -3, 2, 4], 2023: [6, 9, 12, 16], 2024: [18, 22, 30] },
  capex: { 2022: [5, 5, 5, 5], 2023: [6, 6, 6, 6], 2024: [8, 9, 10] },
  sbc: { 2022: [3, 3, 3, 3], 2023: [4, 4, 4, 4], 2024: [5, 5, 5] },
  dilutedShares: { 2022: [100, 101, 102, 103], 2023: [104, 105, 106, 107], 2024: [108, 109, 110] },
} as const;

type Series = Record<number, readonly number[]>;
const M = 1e6;

function filingFor(year: number, qIdx: number): { accn: string; form: string; filed: string; fy: number; fp: string } {
  if (qIdx === 3) return { accn: `0000000000-${String(year + 1).slice(2)}-000010`, form: '10-K', filed: `${year + 1}-02-20`, fy: year, fp: 'FY' };
  const filedMonth = ['05', '08', '11'][qIdx]!;
  return { accn: `0000000000-${String(year).slice(2)}-00000${qIdx + 1}`, form: '10-Q', filed: `${year}-${filedMonth}-05`, fy: year, fp: `Q${qIdx + 1}` };
}

/** Flow concept: 10-Qs report 3-month + YTD (income) or YTD only (cash flow); 10-K reports FY. Each filing repeats the prior-year comparative. */
function flowFacts(series: Series, opts: { threeMonth: boolean; scale?: number; avg?: boolean }): SecFact[] {
  const out: SecFact[] = [];
  const scale = opts.scale ?? M;
  const agg = (xs: readonly number[]) => (opts.avg ? xs.reduce((a, b) => a + b, 0) / xs.length : xs.reduce((a, b) => a + b, 0));
  const years = Object.keys(series).map(Number).sort();
  for (const y of years) {
    const qs = series[y]!;
    for (let i = 0; i < qs.length; i++) {
      const f = filingFor(y, i);
      const push = (yy: number, start: string, end: string, val: number) =>
        out.push({ start, end, val: Math.round(val * scale), accn: f.accn, fy: f.fy, fp: f.fp, form: f.form, filed: f.filed });
      const emit = (yy: number) => {
        const s = series[yy];
        if (!s) return;
        const e = Q_ENDS[yy]!;
        if (i === 3) {
          if (s.length === 4) push(yy, `${yy}-01-01`, e[3], agg(s));
          return;
        }
        if (s.length <= i) return;
        if (opts.threeMonth) push(yy, Q_STARTS(yy)[i]!, e[i]!, s[i]!);
        if (i > 0) push(yy, `${yy}-01-01`, e[i]!, agg(s.slice(0, i + 1)));
        else if (!opts.threeMonth) push(yy, `${yy}-01-01`, e[0], s[0]!);
      };
      emit(y);
      emit(y - 1); // comparative
    }
  }
  return out;
}

function instantFacts(values: Record<string, number>): SecFact[] {
  return Object.entries(values).map(([end, val]) => {
    const y = Number(end.slice(0, 4));
    const qIdx = Q_ENDS[y]!.indexOf(end);
    const f = filingFor(y, qIdx);
    return { end, val: val * M, accn: f.accn, fy: f.fy, fp: f.fp, form: f.form, filed: f.filed };
  });
}

export function buildSyntheticCompanyFacts(): SecCompanyFacts {
  const revenue = flowFacts(SERIES.revenue, { threeMonth: true });
  // Restatement: the Q1-2024 10-Q restates the Q1-2023 comparative from 120 to 121.
  for (const f of revenue) {
    if (f.accn.endsWith('-24-000001') && f.start === '2023-01-01' && f.end === '2023-03-31') f.val = 121 * M;
  }
  const quarterEnds = [...Q_ENDS[2022]!, ...Q_ENDS[2023]!, ...Q_ENDS[2024]!.slice(0, 3)];
  const bal = (fn: (i: number) => number) => Object.fromEntries(quarterEnds.map((e, i) => [e, fn(i)]));
  const units = (u: string, facts: SecFact[]) => ({ units: { [u]: facts } });

  return {
    cik: 9999999,
    entityName: 'SYNTHETIC TESTCO (fixture)',
    facts: {
      dei: {
        EntityCommonStockSharesOutstanding: units('shares', [
          { end: '2024-10-25', val: 110_500_000, accn: '0000000000-24-000003', fy: 2024, fp: 'Q3', form: '10-Q', filed: '2024-11-05' },
        ]),
      },
      'us-gaap': {
        RevenueFromContractWithCustomerExcludingAssessedTax: units('USD', revenue),
        CostOfRevenue: units('USD', flowFacts(SERIES.costOfRevenue, { threeMonth: true })),
        OperatingIncomeLoss: units('USD', flowFacts(SERIES.operatingIncome, { threeMonth: true })),
        NetIncomeLoss: units('USD', flowFacts(SERIES.netIncome, { threeMonth: true })),
        NetCashProvidedByUsedInOperatingActivities: units('USD', flowFacts(SERIES.ocf, { threeMonth: false })),
        PaymentsToAcquirePropertyPlantAndEquipment: units('USD', flowFacts(SERIES.capex, { threeMonth: false })),
        ShareBasedCompensation: units('USD', flowFacts(SERIES.sbc, { threeMonth: false })),
        WeightedAverageNumberOfDilutedSharesOutstanding: units('shares', flowFacts(SERIES.dilutedShares, { threeMonth: true, avg: true })),
        CashAndCashEquivalentsAtCarryingValue: units('USD', instantFacts(bal((i) => 50 + i * 5))),
        AssetsCurrent: units('USD', instantFacts(bal((i) => 120 + i * 8))),
        Assets: units('USD', instantFacts(bal((i) => 400 + i * 20))),
        LiabilitiesCurrent: units('USD', instantFacts(bal((i) => 70 + i * 2))),
        Liabilities: units('USD', instantFacts(bal((i) => 220 + i * 5))),
        StockholdersEquity: units('USD', instantFacts(bal((i) => 180 + i * 15))),
        LongTermDebtNoncurrent: units('USD', instantFacts(bal(() => 100))),
        LongTermDebtCurrent: units('USD', instantFacts(bal(() => 10))),
      },
    },
  };
}
