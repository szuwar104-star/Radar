import { describe, expect, it } from 'vitest';
import { buildReportPrompt, companyLine, describeFilter } from './reportPrompt';

const row = {
  symbol: 'ACME',
  name: 'Acme Corp',
  verdict: 'buy',
  sector: 'Technology',
  industry: 'Semiconductors',
  marketCap: 12.34e9,
  price: 101.5,
  priceAsOf: '2026-12-04T00:00:00Z',
  revenueGrowthYoY: 0.253,
  operatingMargin: 0.21,
  fcfMargin: 0.18,
  freeCashFlow: 850e6,
  roic: 0.164,
  netDebtToEbitda: -0.4,
  sharesGrowthYoY: 0.004,
  peg: 1.1,
  riskScore: 22,
  currency: 'USD',
};

describe('report prompt', () => {
  it('formats a company line with app metrics and dashes for gaps', () => {
    const line = companyLine(row, 0);
    expect(line).toContain('1. ACME – Acme Corp | Technology / Semiconductors | sygnał: KUPUJ');
    expect(line).toContain('kap. 12,3 mld USD; cena 101,50 USD (z 2026-12-04)');
    expect(line).toContain('przychody r/r +25%');
    expect(line).toContain('FCF 18% (FCF 850 mln USD); ROIC 16%');
    expect(line).toContain('dług netto/EBITDA -0,4×; liczba akcji r/r +0,4%');
    expect(line).toContain('C/Z —, PEG 1,1×');
    expect(line).toContain('ryzyko 22');
  });

  it('describes filters in the units the user types', () => {
    expect(describeFilter({ field: 'roic', op: 'gt', value: 0.12 })).toBe('ROIC > 12%');
    expect(describeFilter({ field: 'verdict', op: 'in', value: ['buy', 'strong_nv'] })).toBe('Sygnał ∈ KUPUJ/MOCNE · BEZ WYCENY');
    expect(describeFilter({ field: 'freeCashFlow', op: 'notNull' })).toBe('Wolne przepływy (FCF) ma wartość');
  });

  it('builds a Polish prompt asking Claude to fill gaps and rank by lowest risk', () => {
    const text = buildReportPrompt({ date: '2026-12-05', rows: [row], total: 42, filters: [{ field: 'peg', op: 'lt', value: 1.5 }], presetName: 'Najatrakcyjniejsze', tabLabel: 'Warto kupić' });
    expect(text).toContain('Poniżej 1 z 42 spółek');
    expect(text).toContain('gotowy filtr „Najatrakcyjniejsze”, zakładka „Warto kupić”');
    expect(text).toContain('PEG < 1.5×');
    expect(text).toContain('MA200');
    expect(text).toContain('forward C/Z');
    expect(text).toContain('Ranking od najmniejszego ryzyka');
    expect(text).not.toMatch(/\n\n\n/);
  });
});
