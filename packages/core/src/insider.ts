/**
 * SEC Form 4 transaction codes (General Instructions, Item 8).
 * Only P and S are open-market trades. Everything else is mechanical,
 * compensation-related or administrative and must not be read as conviction.
 */
export type InsiderCategory =
  | 'open_market_buy'
  | 'open_market_sell'
  | 'option_exercise'
  | 'tax_withholding'
  | 'grant_award'
  | 'gift'
  | 'other';

const CODE_MAP: Record<string, { category: InsiderCategory; label: string }> = {
  P: { category: 'open_market_buy', label: 'Open-market or private purchase' },
  S: { category: 'open_market_sell', label: 'Open-market or private sale' },
  M: { category: 'option_exercise', label: 'Exercise/conversion of derivative (exempt)' },
  X: { category: 'option_exercise', label: 'Exercise of in/at-the-money derivative' },
  C: { category: 'option_exercise', label: 'Conversion of derivative security' },
  F: { category: 'tax_withholding', label: 'Shares withheld to pay exercise price or tax' },
  A: { category: 'grant_award', label: 'Grant or award from the company' },
  G: { category: 'gift', label: 'Gift' },
  D: { category: 'other', label: 'Disposition to the issuer' },
  J: { category: 'other', label: 'Other acquisition or disposition' },
  W: { category: 'other', label: 'Acquisition or disposition by will or laws of descent' },
  I: { category: 'other', label: 'Discretionary transaction (Rule 16b-3(f))' },
};

export function classifyInsiderCode(code: string | null | undefined): { category: InsiderCategory; label: string; isOpenMarket: boolean } {
  const c = (code ?? '').trim().toUpperCase();
  const m = CODE_MAP[c] ?? { category: 'other' as const, label: c ? `Code ${c}` : 'Unknown' };
  return { ...m, isOpenMarket: m.category === 'open_market_buy' || m.category === 'open_market_sell' };
}

export interface InsiderTx {
  code: string | null;
  shares: number | null;
  price: number | null;
  /** True if reported under a Rule 10b5-1 plan (pre-scheduled). */
  plan10b5_1?: boolean | null;
}

/**
 * 0–100 score from open-market activity only: 50 = neutral/no data.
 * Pre-scheduled 10b5-1 sales are down-weighted; grants, exercises and tax
 * withholding are ignored entirely.
 */
export function insiderNetBuyScore(txs: InsiderTx[]): number | null {
  let buy = 0;
  let sell = 0;
  for (const t of txs) {
    const { category } = classifyInsiderCode(t.code);
    if (t.shares === null || t.price === null) continue;
    const value = Math.abs(t.shares * t.price);
    if (category === 'open_market_buy') buy += value;
    if (category === 'open_market_sell') sell += t.plan10b5_1 ? value * 0.25 : value;
  }
  if (buy === 0 && sell === 0) return null;
  const ratio = (buy - sell) / (buy + sell); // −1 … 1
  return Math.round(50 + ratio * 50);
}
