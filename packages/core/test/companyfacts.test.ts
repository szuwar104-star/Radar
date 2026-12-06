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

describe('normalizeCompanyFacts (edge cases seen in live SEC data)', () => {
  const M = 1e6;
  const REV = 'RevenueFromContractWithCustomerExcludingAssessedTax';

  it('fills periods from a fallback concept when the company switched concepts', () => {
    const data = buildSyntheticCompanyFacts();
    const g = data.facts['us-gaap']!;
    const facts = g[REV]!.units['USD']!;
    // Move everything ending in 2023 to `Revenues`, as if the filer switched concept that year.
    g['Revenues'] = { units: { USD: facts.filter((f) => f.end.startsWith('2023')) } };
    g[REV]!.units['USD'] = facts.filter((f) => !f.end.startsWith('2023'));
    const res = normalizeCompanyFacts(data);
    const fy23 = res.periods.find((p) => p.periodType === 'FY' && p.periodEnd === '2023-12-31')!;
    expect(fy23.income.revenue).not.toBeNull();
    expect(res.conceptsUsed['income.revenue']).toBe(`us-gaap:${REV} + us-gaap:Revenues`);
  });

  it('takes the larger revenue when a candidate concept is only one revenue line', () => {
    const data = buildSyntheticCompanyFacts();
    const g = data.facts['us-gaap']!;
    g['Revenues'] = { units: { USD: g[REV]!.units['USD']!.map((f) => ({ ...f, val: f.val + 5 * M })) } };
    const res = normalizeCompanyFacts(data);
    const base = normalizeCompanyFacts(buildSyntheticCompanyFacts());
    const end = '2023-12-31';
    const pick = (r: typeof res) => r.periods.find((p) => p.periodType === 'FY' && p.periodEnd === end)!.income.revenue!;
    expect(pick(res)).toBe(pick(base) + 5 * M);
  });

  it('does not treat trailing-twelve-month figures in a 10-Q as a fiscal year', () => {
    const data = buildSyntheticCompanyFacts();
    const ni = data.facts['us-gaap']!['NetIncomeLoss']!.units['USD']!;
    ni.push({ start: '2023-07-01', end: '2024-06-30', val: 1, accn: 'ttm', fy: 2024, fp: 'Q2', form: '10-Q', filed: '2024-08-01' });
    const res = normalizeCompanyFacts(data);
    expect(res.periods.filter((p) => p.periodType === 'FY').map((p) => p.periodEnd)).toEqual(['2022-12-31', '2023-12-31']);
  });
});

describe('normalizeCompanyFacts (EBITDA and debt inputs)', () => {
  const fy = (r: ReturnType<typeof normalizeCompanyFacts>) => r.periods.find((p) => p.periodType === 'FY' && p.periodEnd === '2023-12-31')!;

  it('reads D&A from DepreciationDepletionAndAmortization (the common us-gaap tag)', () => {
    const data = buildSyntheticCompanyFacts();
    const g = data.facts['us-gaap']!;
    g['DepreciationDepletionAndAmortization'] = { units: { USD: g['ShareBasedCompensation']!.units['USD']!.map((f) => ({ ...f })) } };
    const res = normalizeCompanyFacts(data);
    expect(fy(res).cashFlow.depreciationAmortization).toBe(fy(res).cashFlow.stockBasedCompensation);
  });

  it('counts debt as zero when the company reports no debt concept at all', () => {
    const data = buildSyntheticCompanyFacts();
    delete data.facts['us-gaap']!['LongTermDebtNoncurrent'];
    delete data.facts['us-gaap']!['LongTermDebtCurrent'];
    const res = normalizeCompanyFacts(data);
    expect(fy(res).balance.totalDebt).toBe(0);
    expect(fy(res).derivedFields).toContain('totalDebt:none-reported');
  });

  it('keeps debt unknown when debt was tagged recently under a concept we do not read', () => {
    const data = buildSyntheticCompanyFacts();
    const g = data.facts['us-gaap']!;
    g['LongTermDebtNoncurrent']!.units['USD'] = g['LongTermDebtNoncurrent']!.units['USD']!.filter((f) => f.end > '2023-12-31');
    delete g['LongTermDebtCurrent'];
    expect(fy(normalizeCompanyFacts(data)).balance.totalDebt).toBeNull();
  });

  it('reads long-term notes (LongTermNotesAndLoans) as long-term debt', () => {
    const data = buildSyntheticCompanyFacts();
    const g = data.facts['us-gaap']!;
    g['LongTermNotesAndLoans'] = g['LongTermDebtNoncurrent']!;
    delete g['LongTermDebtNoncurrent'];
    expect(fy(normalizeCompanyFacts(data)).balance.totalDebt).toBe(110 * M);
  });
});

describe('normalizeCompanyFacts (no annual report yet)', () => {
  it('still builds quarters from 10-Q year-to-date data', () => {
    const data = buildSyntheticCompanyFacts();
    for (const tx of Object.values(data.facts))
      for (const node of Object.values(tx))
        for (const [u, arr] of Object.entries(node.units))
          node.units[u] = arr.filter((f) => f.form === '10-Q' && f.end >= '2024-01-01' && (f.start ?? f.end) >= '2024-01-01');
    const res = normalizeCompanyFacts(data);
    expect(res.periods.filter((p) => p.periodType === 'FY')).toHaveLength(0);
    const qs = res.periods.filter((p) => p.periodType === 'Q');
    expect(qs.length).toBeGreaterThan(0);
    expect(qs.every((p) => p.periodStart! >= '2024-01-01')).toBe(true);
    expect(res.warnings.some((w) => w.includes('Brak raportu rocznego'))).toBe(true);
  });
});
