import { describe, expect, it } from 'vitest';
import { computeScore, selectModel, type ScoreModel } from '../src/scoring';
import { DEFAULT_MODELS, RISK_DEFAULT } from '../src/scoring-models';
import { scoreCompany } from '../src/score-inputs';
import { computeMetrics } from '../src/metrics';
import { normalizeCompanyFacts } from '../src/sec/companyfacts';
import { buildSyntheticCompanyFacts } from './fixtures/synthetic-companyfacts';

const toy: ScoreModel = {
  id: 'toy',
  version: 1,
  scoreType: 'quality',
  label: 'Toy',
  sectors: [],
  minCoverage: 0.5,
  direction: 'test',
  categories: [
    { key: 'a', label: 'A', weight: 50, rules: [{ input: 'x', label: 'x', weight: 1, knots: [[0, 0], [1, 100]] }] },
    { key: 'b', label: 'B', weight: 50, rules: [{ input: 'y', label: 'y', weight: 1, knots: [[0, 0], [1, 100]] }] },
  ],
};

describe('computeScore', () => {
  it('scores with full coverage', () => {
    const r = computeScore(toy, { x: 1, y: 0.5 });
    expect(r.value).toBe(75);
    expect(r.coverage).toBe(1);
    expect(r.confidence).toBe('high');
  });

  it('treats missing as unavailable and shrinks toward 50 — never inflates', () => {
    const r = computeScore(toy, { x: 1, y: null });
    expect(r.raw).toBe(100);
    expect(r.coverage).toBe(0.5);
    expect(r.value).toBe(75); // 50 + (100 − 50) × 0.5, not 100
    expect(r.missing).toEqual(['y']);
  });

  it('refuses to score below minimum coverage', () => {
    const r = computeScore({ ...toy, minCoverage: 0.6 }, { x: 1 });
    expect(r.value).toBeNull();
    expect(r.confidence).toBe('insufficient');
    expect(r.explanation).toMatch(/Brak oceny/);
  });

  it('a missing value is not the same as zero', () => {
    const missing = computeScore(toy, { x: 1, y: null });
    const zero = computeScore(toy, { x: 1, y: 0 });
    expect(missing.value).not.toBe(zero.value);
  });
});

describe('model selection', () => {
  it('uses sector-specific model for banks', () => {
    expect(selectModel(DEFAULT_MODELS, 'quality', 'Banks—Regional').id).toBe('quality-financials');
    expect(selectModel(DEFAULT_MODELS, 'quality', 'Semiconductors').id).toBe('quality-default');
    expect(selectModel(DEFAULT_MODELS, 'quality', null).id).toBe('quality-default');
  });
  it('risk direction is explicit: higher = more risk (Polish label)', () => {
    expect(RISK_DEFAULT.direction).toMatch(/Wyżej = WIĘKSZE ryzyko/);
  });
});

describe('scoreCompany on synthetic fixture', () => {
  const periods = normalizeCompanyFacts(buildSyntheticCompanyFacts()).periods;
  const metrics = computeMetrics({ periods, quote: { price: 20, currency: 'USD', asOf: 'x', provider: 't' }, sharesOutstanding: { value: 110_500_000, asOf: 'x' } });
  const s = scoreCompany(periods, metrics, 'Technology');

  it('produces four separate scores plus a composite', () => {
    for (const k of ['quality', 'growth', 'valuation', 'risk'] as const) {
      expect(s[k].value === null || (s[k].value! >= 0 && s[k].value! <= 100)).toBe(true);
    }
    expect(s.growth.value).not.toBeNull();
    expect(s.growth.value!).toBeGreaterThan(60); // fixture grows ~39% with expanding margins
  });

  it('composite shows reduced coverage without qualitative inputs', () => {
    expect(s.composite.missing).toContain('competitivePosition');
    expect(s.composite.coverage).toBeLessThan(1);
  });

  it('valuation lacks peer inputs and says so', () => {
    expect(s.valuation.missing).toContain('evToSalesVsPeers');
  });
});
