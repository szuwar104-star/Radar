import { describe, expect, it } from 'vitest';
import { detectSignals } from '../src/signals';
import { buildScenarios, DcfInputError, runDcf } from '../src/dcf';
import { classifyInsiderCode, insiderNetBuyScore } from '../src/insider';
import { normalizeCompanyFacts } from '../src/sec/companyfacts';
import { validateQuery, ScreenerValidationError, toColumn } from '../src/screener';
import { buildSyntheticCompanyFacts } from './fixtures/synthetic-companyfacts';

const periods = normalizeCompanyFacts(buildSyntheticCompanyFacts()).periods;

describe('growth signals', () => {
  const signals = detectSignals(periods);
  const types = signals.map((s) => s.signalType);

  it('detects revenue acceleration with previous/current values and explanation', () => {
    // Fixture quarterly YoY: Q1-24 160/121=32.2%, Q2 190/135=40.7%, Q3 225/150=50%
    const s = signals.find((x) => x.signalType === 'revenue_acceleration')!;
    expect(s).toBeDefined();
    expect(s.currentValue).toBeCloseTo(0.5);
    expect(s.previousValue).toBeCloseTo((160 / 121 - 1 + 190 / 135 - 1) / 2);
    expect(s.explanation).toMatch(/2024-09-30/);
    expect(s.source).toMatch(/^sec:/);
  });

  it('detects margin expansion', () => {
    expect(types).toContain('operating_margin_expansion');
  });

  it('does not report FCF turning positive when year-ago TTM FCF was already positive', () => {
    // Year-ago TTM (to 2023-09-30): OCF 4+6+9+12=31, capex 5+6+6+6=23 → +8
    expect(types).not.toContain('fcf_turned_positive');
  });

  it('lowers confidence when derived (Q4) values are involved', () => {
    const s = signals.find((x) => x.signalType === 'gross_margin_expansion');
    if (s) expect(s.confidence).toBeLessThan(0.9);
  });

  it('emits nothing with insufficient data', () => {
    expect(detectSignals(periods.filter((p) => p.periodType === 'FY'))).toEqual([]);
    expect(detectSignals(periods.slice(0, 3))).toEqual([]);
  });
});

describe('DCF', () => {
  const base = {
    baseRevenue: 1000,
    growthStart: 0.1,
    growthEnd: 0.1,
    fcfMarginStart: 0.1,
    fcfMarginEnd: 0.1,
    discountRate: 0.1,
    terminalGrowth: 0.02,
    horizonYears: 5,
    netDebt: 0,
    sharesOutstanding: 100,
  };

  it('matches a hand-computed constant-growth case', () => {
    const r = runDcf(base);
    let pv = 0;
    let rev = 1000;
    for (let y = 1; y <= 5; y++) {
      rev *= 1.1;
      pv += (rev * 0.1) / Math.pow(1.1, y);
    }
    const tv = (rev * 0.1 * 1.02) / 0.08;
    expect(r.pvForecast).toBeCloseTo(pv, 6);
    expect(r.terminalValue).toBeCloseTo(tv, 6);
    expect(r.valuePerShare).toBeCloseTo((pv + tv / Math.pow(1.1, 5)) / 100, 6);
  });

  it('subtracts net debt', () => {
    expect(runDcf({ ...base, netDebt: 500 }).equityValue).toBeCloseTo(runDcf(base).equityValue - 500);
  });

  it('rejects discount rate ≤ terminal growth', () => {
    expect(() => runDcf({ ...base, discountRate: 0.02 })).toThrow(DcfInputError);
  });

  it('warns when terminal value dominates', () => {
    expect(runDcf({ ...base, discountRate: 0.05, terminalGrowth: 0.04 }).warnings.join(' ')).toMatch(/rezydualn/);
  });

  it('builds scenarios only with sufficient inputs', () => {
    expect(buildScenarios(periods, null).available).toBe(false);
    const s = buildScenarios(periods, 110_500_000);
    expect(s.available).toBe(true);
    expect(s.bear!.growthStart).toBeLessThan(s.base!.growthStart);
    expect(s.bull!.growthStart).toBeGreaterThan(s.base!.growthStart);
  });
});

describe('insider classification', () => {
  it('only P and S are open-market', () => {
    expect(classifyInsiderCode('P').isOpenMarket).toBe(true);
    expect(classifyInsiderCode('F').category).toBe('tax_withholding');
    expect(classifyInsiderCode('M').isOpenMarket).toBe(false);
  });
  it('ignores grants and exercises in the net-buy score', () => {
    expect(insiderNetBuyScore([{ code: 'A', shares: 1000, price: 10 }])).toBeNull();
    expect(insiderNetBuyScore([{ code: 'P', shares: 100, price: 10 }])).toBe(100);
    expect(insiderNetBuyScore([{ code: 'S', shares: 100, price: 10, plan10b5_1: true }, { code: 'P', shares: 100, price: 10 }])).toBeGreaterThan(50);
  });
});

describe('screener query validation', () => {
  it('accepts configurable multi-condition filters', () => {
    const q = validateQuery({
      filters: [
        { field: 'revenueGrowthYoY', op: 'gt', value: 0.2 },
        { field: 'marketCap', op: 'between', value: 5e8, value2: 2e10 },
        { field: 'sector', op: 'in', value: ['Technology'] },
      ],
      sort: { field: 'revenueGrowthYoY', dir: 'desc' },
      pageSize: 500,
    });
    expect(q.pageSize).toBe(200);
    expect(q.filters).toHaveLength(3);
  });
  it('rejects unknown fields and bad values', () => {
    expect(() => validateQuery({ filters: [{ field: 'drop table', op: 'gt', value: 1 }] })).toThrow(ScreenerValidationError);
    expect(() => validateQuery({ filters: [{ field: 'pe', op: 'gt', value: 'x' }] })).toThrow(ScreenerValidationError);
    expect(() => validateQuery({ filters: [{ field: 'pe', op: 'between', value: 5, value2: 1 }] })).toThrow(ScreenerValidationError);
  });
  it('column naming', () => {
    expect(toColumn('revenueGrowthYoY')).toBe('revenue_growth_yoy');
    expect(toColumn('revenueGrowthQoQYoY')).toBe('revenue_growth_lastq');
    expect(toColumn('revenueCagr3y')).toBe('revenue_cagr3y');
  });
});

describe('backlog (RPO)', () => {
  const withRpo = () => {
    const facts = buildSyntheticCompanyFacts();
    const gaap = facts.facts['us-gaap']!;
    const equity = gaap.StockholdersEquity!.units.USD!;
    // RPO grows much faster than revenue: 2024-09-30 (i=10) 1100M vs 2023-09-30 (i=6) 460M.
    gaap.RevenueRemainingPerformanceObligation = { units: { USD: equity.map((f, i) => ({ ...f, val: (100 + i * i * 10) * 1e6 })) } };
    return normalizeCompanyFacts(facts).periods;
  };

  it('reads RPO from SEC and computes its growth', async () => {
    const { computeMetrics } = await import('../src/metrics');
    const ps = withRpo();
    const lastQ = ps.filter((p) => p.periodType === 'Q').at(-1)!;
    expect(lastQ.balance.remainingPerformanceObligation).toBe(1100e6);
    const m = computeMetrics({ periods: ps, quote: null, sharesOutstanding: null });
    expect(m.rpoGrowthYoY?.value).toBeCloseTo(1100 / 460 - 1);
  });

  it('signals backlog growing faster than revenue', () => {
    const s = detectSignals(withRpo()).find((x) => x.signalType === 'backlog_outpacing_revenue');
    expect(s).toBeDefined();
    expect(s!.currentValue).toBe(1100e6);
    expect(s!.previousValue).toBe(460e6);
  });

  it('no backlog signal without RPO data', () => {
    expect(detectSignals(periods).map((x) => x.signalType)).not.toContain('backlog_outpacing_revenue');
  });
});
