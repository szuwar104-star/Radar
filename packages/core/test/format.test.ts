import { describe, expect, it } from 'vitest';
import { fmtMoney, fmtNumber, fmtPct, fmtRatio, DASH } from '../src/format';

const nb = (s: string) => s.replace(/\u00a0/g, ' ');

describe('Polish number formatting', () => {
  it('uses decimal comma and Polish magnitudes', () => {
    expect(nb(fmtMoney(2.21e9))).toBe('2,21 mld $');
    expect(nb(fmtMoney(-15.4e6, 'PLN'))).toBe('−15,4 mln zł');
    expect(nb(fmtMoney(3.5e12, 'EUR'))).toBe('3,50 bln €');
    expect(fmtPct(0.3901)).toBe('39,0%');
    expect(fmtRatio(35.12)).toBe('35,1×');
    expect(nb(fmtNumber(110_500_000))).toBe('110,50 mln');
  });
  it('never formats a missing value as zero', () => {
    expect(fmtMoney(null)).toBe(DASH);
    expect(fmtPct(Number.NaN)).toBe(DASH);
  });
});
