import { describe, expect, it } from 'vitest';
import { cagr, growth, piecewise, safeDiv, strictSum } from '../src/math';
import { computeMetrics } from '../src/metrics';
import { latestTwelveMonths, yearAgoView } from '../src/periods';
import { normalizeCompanyFacts } from '../src/sec/companyfacts';
import { buildSyntheticCompanyFacts } from './fixtures/synthetic-companyfacts';

const M = 1e6;
const periods = normalizeCompanyFacts(buildSyntheticCompanyFacts()).periods;

describe('math primitives never zero-fill', () => {
  it('safeDiv', () => {
    expect(safeDiv(1, 0)).toBeNull();
    expect(safeDiv(null, 2)).toBeNull();
    expect(safeDiv(1, 4)).toBe(0.25);
  });
  it('strictSum returns null if any value missing', () => {
    expect(strictSum([1, null, 2])).toBeNull();
    expect(strictSum([1, 2])).toBe(3);
  });
  it('growth refuses negative or zero base', () => {
    expect(growth(10, -5)).toBeNull();
    expect(growth(10, 0)).toBeNull();
    expect(growth(12, 10)).toBeCloseTo(0.2);
  });
  it('cagr', () => {
    expect(cagr(100, 200, 3)).toBeCloseTo(Math.pow(2, 1 / 3) - 1);
    expect(cagr(-1, 200, 3)).toBeNull();
  });
  it('piecewise interpolates and clamps', () => {
    const k: Array<[number, number]> = [[0, 0], [10, 100]];
    expect(piecewise(5, k)).toBe(50);
    expect(piecewise(-5, k)).toBe(0);
    expect(piecewise(50, k)).toBe(100);
  });
});

describe('TTM construction', () => {
  it('uses four consecutive quarters ending at the latest quarter', () => {
    const v = latestTwelveMonths(periods)!;
    expect(v.basis).toBe('TTM');
    expect(v.periodEnd).toBe('2024-09-30');
    expect(v.income.revenue).toBe((170 + 160 + 190 + 225) * M);
  });
  it('finds the year-ago TTM', () => {
    const v = latestTwelveMonths(periods)!;
    const prior = yearAgoView(periods, v)!;
    expect(prior.periodEnd).toBe('2023-09-30');
    // Q4-22 130 + Q1-23 121 (restated) + 135 + 150
    expect(prior.income.revenue).toBe((130 + 121 + 135 + 150) * M);
  });
});

describe('computeMetrics', () => {
  const m = computeMetrics({
    periods,
    quote: { price: 20, currency: 'USD', asOf: '2024-11-29T21:00:00Z', provider: 'test' },
    sharesOutstanding: { value: 110_500_000, asOf: '2024-10-25' },
  });

  it('computes TTM margins with provenance', () => {
    const rev = 745;
    const cost = 85 + 78 + 89 + 101;
    expect(m.grossMargin!.value).toBeCloseTo((rev - cost) / rev);
    expect(m.grossMargin!.basis).toBe('TTM');
    expect(m.grossMargin!.method).toMatch(/zysk brutto \/ przychody/);
  });

  it('computes revenue growth YoY on TTM basis', () => {
    expect(m.revenueGrowthYoY!.value).toBeCloseTo(745 / 536 - 1);
  });

  it('derives TTM EPS from net income / weighted shares when a quarter has no EPS (Q4 = FY − 9M)', () => {
    const v = latestTwelveMonths(periods)!;
    const prior = yearAgoView(periods, v)!;
    const eps = (x: typeof v) => x.income.netIncome! / x.income.sharesDilutedWeighted!;
    expect(v.income.epsDiluted).toBeCloseTo(eps(v));
    expect(m.epsGrowthYoY!.value).toBeCloseTo(eps(v) / eps(prior) - 1);
    expect(m.peg!.value).toBeCloseTo(m.pe!.value! / (m.epsGrowthYoY!.value! * 100));
  });

  it('computes market cap from price × cover-page shares', () => {
    expect(m.marketCap!.value).toBeCloseTo(20 * 110_500_000);
  });

  it('computes FCF and FCF margin', () => {
    const ocf = 16 + 18 + 22 + 30;
    const capex = 6 + 8 + 9 + 10;
    expect(m.freeCashFlow!.value).toBe((ocf - capex) * M);
    expect(m.fcfMargin!.value).toBeCloseTo((ocf - capex) / 745);
  });

  it('marks metrics unavailable (not zero) with a reason', () => {
    // No D&A in the fixture → EBITDA unavailable → EV/EBITDA unavailable
    expect(m.evToEbitda!.value).toBeNull();
    expect(m.evToEbitda!.origin).toBe('unavailable');
    expect(m.evToEbitda!.reason).toBeTruthy();
    // No interest expense tagged
    expect(m.interestCoverage!.value).toBeNull();
  });

  it('refuses market multiples when price currency differs from reporting currency', () => {
    const x = computeMetrics({ periods, quote: { price: 20, currency: 'EUR', asOf: '2024-11-29', provider: 'test' } });
    expect(x.marketCap!.value).toBeNull();
    expect(x.marketCap!.reason).toMatch(/waluta/);
  });

  it('refuses P/E for loss-making companies', () => {
    const lossy = periods.map((p) => ({ ...p, income: { ...p.income, netIncome: -1 } }));
    const x = computeMetrics({ periods: lossy, quote: { price: 20, currency: 'USD', asOf: 'x', provider: 't' }, sharesOutstanding: { value: 1e8, asOf: 'x' } });
    expect(x.pe!.value).toBeNull();
  });
});
