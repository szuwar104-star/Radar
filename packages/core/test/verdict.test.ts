import { describe, expect, it } from 'vitest';
import { computeVerdict } from '../src/verdict';

const base = { quality: 70, growth: 60, valuation: 65, risk: 40, sharesGrowthYoY: 0.01 };

describe('computeVerdict', () => {
  it('KUPUJ when every buy condition holds', () => {
    const v = computeVerdict(base);
    expect(v.code).toBe('buy');
    expect(v.label).toBe('KUPUJ');
    expect(v.notes).toEqual([]);
    expect(v.reasons.length).toBe(5);
  });

  it('OBSERWUJ with the missing condition named', () => {
    const v = computeVerdict({ ...base, valuation: 40 });
    expect(v.code).toBe('watch');
    expect(v.notes.join(' ')).toContain('Wycena 40/100');
  });

  it('UNIKAJ on any red flag, with the reason', () => {
    expect(computeVerdict({ ...base, quality: 20 }).code).toBe('avoid');
    expect(computeVerdict({ ...base, risk: 80 }).code).toBe('avoid');
    const dil = computeVerdict({ ...base, sharesGrowthYoY: 0.25 });
    expect(dil.code).toBe('avoid');
    expect(dil.reasons[0]).toContain('+25,0%');
    expect(computeVerdict({ ...base, valuation: 10, growth: 30 }).code).toBe('avoid');
  });

  it('expensive but fast-growing is not an automatic UNIKAJ', () => {
    expect(computeVerdict({ ...base, valuation: 10, growth: 80 }).code).toBe('watch');
  });

  it('provisional verdict without a price', () => {
    const v = computeVerdict({ ...base, valuation: null });
    expect(v.code).toBe('strong_nv');
    expect(v.notes.at(-1)).toContain('wyceny');
    expect(computeVerdict({ ...base, valuation: null, growth: 20 }).code).toBe('watch_nv');
    // Price-independent red flags still mean UNIKAJ.
    expect(computeVerdict({ ...base, valuation: null, quality: 20 }).code).toBe('avoid');
    expect(computeVerdict({ ...base, valuation: null, sharesGrowthYoY: 0.2 }).code).toBe('avoid');
  });

  it('SBC above 15% of revenue is a red flag, with or without a price', () => {
    expect(computeVerdict({ ...base, sbcToRevenue: 0.2 }).code).toBe('avoid');
    expect(computeVerdict({ ...base, valuation: null, sbcToRevenue: 0.2 }).reasons[0]).toContain('SBC');
    expect(computeVerdict({ ...base, sbcToRevenue: 0.1 }).code).toBe('buy');
  });

  it('no verdict when quality or growth is missing', () => {
    const v = computeVerdict({ ...base, growth: null });
    expect(v.code).toBeNull();
    expect(v.notes[0]).toContain('wzrostu');
  });

  it('missing risk keeps a good company at OBSERWUJ', () => {
    expect(computeVerdict({ ...base, risk: null }).code).toBe('watch');
  });
});
