import type { Num } from './types';
import type { FieldUnit } from './screener';

/**
 * Polish number formatting: decimal comma, non-breaking-space thousands,
 * "tys." / "mln" / "mld" / "bln" magnitudes, currency code after the amount.
 */
export const DASH = '—';
const NBSP = ' ';

function dec(v: number, digits: number): string {
  return v.toFixed(digits).replace('.', ',');
}

export function fmtMoney(v: Num, currency = 'USD'): string {
  if (v === null || !Number.isFinite(v)) return DASH;
  const abs = Math.abs(v);
  const sign = v < 0 ? '−' : '';
  const sym = currency === 'USD' ? '$' : currency === 'PLN' ? 'zł' : currency === 'EUR' ? '€' : currency;
  if (abs >= 1e12) return `${sign}${dec(abs / 1e12, 2)}${NBSP}bln${NBSP}${sym}`;
  if (abs >= 1e9) return `${sign}${dec(abs / 1e9, 2)}${NBSP}mld${NBSP}${sym}`;
  if (abs >= 1e6) return `${sign}${dec(abs / 1e6, 1)}${NBSP}mln${NBSP}${sym}`;
  if (abs >= 1e3) return `${sign}${dec(abs / 1e3, 1)}${NBSP}tys.${NBSP}${sym}`;
  return `${sign}${dec(abs, 2)}${NBSP}${sym}`;
}

export function fmtPct(v: Num, digits = 1): string {
  if (v === null || !Number.isFinite(v)) return DASH;
  return `${v < 0 ? '−' : ''}${dec(Math.abs(v * 100), digits)}%`;
}

export function fmtRatio(v: Num, digits = 1): string {
  if (v === null || !Number.isFinite(v)) return DASH;
  return `${v < 0 ? '−' : ''}${dec(Math.abs(v), digits)}×`;
}

export function fmtNumber(v: Num): string {
  if (v === null || !Number.isFinite(v)) return DASH;
  const abs = Math.abs(v);
  const sign = v < 0 ? '−' : '';
  if (abs >= 1e9) return `${sign}${dec(abs / 1e9, 2)}${NBSP}mld`;
  if (abs >= 1e6) return `${sign}${dec(abs / 1e6, 2)}${NBSP}mln`;
  if (abs >= 1e3) return `${sign}${dec(abs / 1e3, 1)}${NBSP}tys.`;
  return `${sign}${dec(abs, abs < 10 ? 2 : 0)}`;
}

/** Plain decimal with Polish separator, for small numbers in explanations. */
export function fmtDec(v: Num, digits = 2): string {
  if (v === null || !Number.isFinite(v)) return DASH;
  return `${v < 0 ? '−' : ''}${dec(Math.abs(v), digits)}`;
}

export function fmtByUnit(v: unknown, unit: FieldUnit, currency = 'USD'): string {
  if (v === null || v === undefined || v === '') return DASH;
  switch (unit) {
    case 'money':
      return fmtMoney(v as number, currency);
    case 'pct':
      return fmtPct(v as number);
    case 'ratio':
      return fmtRatio(v as number);
    case 'number':
      return fmtNumber(v as number);
    case 'score':
      return typeof v === 'number' ? v.toFixed(0) : DASH;
    default:
      return String(v);
  }
}
