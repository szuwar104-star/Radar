import { describe, expect, it } from 'vitest';
import { normalizeCompanyFacts } from '../src/sec/companyfacts';
import { buildSyntheticCompanyFacts } from './fixtures/synthetic-companyfacts';

const M = 1e6;

describe('normalizeCompanyFacts (synthetic fixture)', () => {
  const res = normalizeCompanyFacts(buildSyntheticCompanyFacts());
  const q = (end: string) => res.periods.find((p) => p.periodType === 'Q' && p.periodEnd === end)!;
  const fy = (end: string) => res.periods.find((p) => p.periodType === 'FY' && p.periodEnd === end)!;

  it('detects taxonomy and currency', () => {
    expect(res.taxonomy).toBe('us-gaap');
    expect(res.currency).toBe('USD');
    expect(res.conceptsUsed['income.revenue']).toBe('us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax');
  });

  it('builds two fiscal years and eleven quarters', () => {
    expect(res.periods.filter((p) => p.periodType === 'FY').map((p) => p.periodEnd)).toEqual(['2022-12-31', '2023-12-31']);
    expect(res.periods.filter((p) => p.periodType === 'Q')).toHaveLength(11);
  });

  it('uses reported 3-month income values directly', () => {
    expect(q('2024-06-30').income.revenue).toBe(190 * M);
    expect(q('2024-06-30').derivedFields).not.toContain('income.revenue');
  });

  it('derives Q4 income as FY − 9M YTD and flags it', () => {
    const q4 = q('2023-12-31');
    expect(q4.fiscalPeriod).toBe('Q4');
    expect(q4.income.revenue).toBe(170 * M);
    expect(q4.derivedFields).toContain('income.revenue');
  });

  it('derives quarterly cash flow from YTD differences', () => {
    expect(q('2024-03-31').cashFlow.operatingCashFlow).toBe(18 * M); // Q1 YTD = quarter
    expect(q('2024-06-30').cashFlow.operatingCashFlow).toBe(22 * M);
    expect(q('2024-06-30').derivedFields).toContain('cashFlow.operatingCashFlow');
    expect(q('2022-12-31').cashFlow.operatingCashFlow).toBe(4 * M);
  });

  it('never derives non-additive values (share counts) for Q4', () => {
    expect(q('2023-12-31').income.sharesDilutedWeighted).toBeNull();
    expect(q('2023-09-30').income.sharesDilutedWeighted).toBe(106 * M);
  });

  it('takes the latest value on restatement and flags it', () => {
    const q1 = q('2023-03-31');
    expect(q1.income.revenue).toBe(121 * M);
    expect(q1.restated).toBe(true);
  });

  it('derives gross profit when not tagged', () => {
    expect(q('2024-09-30').income.grossProfit).toBe((225 - 101) * M);
    expect(q('2024-09-30').derivedFields).toContain('income.grossProfit');
  });

  it('builds balance sheet and total debt from components', () => {
    const b = fy('2023-12-31').balance;
    expect(b.totalDebt).toBe(110 * M);
    expect(b.cashAndEquivalents).toBe((50 + 7 * 5) * M);
  });

  it('labels fiscal year from the original filing', () => {
    expect(fy('2022-12-31').fiscalYear).toBe(2022);
    expect(q('2024-09-30').fiscalYear).toBe(2024);
    expect(q('2024-09-30').fiscalPeriod).toBe('Q3');
  });

  it('reads cover-page shares outstanding', () => {
    expect(res.sharesOutstandingDei).toEqual({ value: 110_500_000, asOf: '2024-10-25' });
  });

  it('returns no periods and a warning for an empty document', () => {
    const r = normalizeCompanyFacts({ cik: 1, entityName: 'EMPTY', facts: {} });
    expect(r.periods).toEqual([]);
    expect(r.warnings[0]).toMatch(/Nie znaleziono/);
  });
});
