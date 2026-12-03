import type { Num } from './types';
import type { FieldUnit } from './screener';

export const DASH = '—';

export function fmtMoney(v: Num, currency = 'USD'): string {
  if (v === null || !Number.isFinite(v)) return DASH;
  const abs = Math.abs(v);
  const sign = v < 0 ? '−' : '';
  const sym = currency === 'USD' ? '$' : `${currency} `;
  if (abs >= 1e12) return `${sign}${sym}${(abs / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${sign}${sym}${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}${sym}${(abs / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `${sign}${sym}${(abs / 1e3).toFixed(1)}K`;
  return `${sign}${sym}${abs.toFixed(2)}`;
}

export function fmtPct(v: Num, digits = 1): string {
  if (v === null || !Number.isFinite(v)) return DASH;
  return `${v < 0 ? '−' : ''}${Math.abs(v * 100).toFixed(digits)}%`;
}

export function fmtRatio(v: Num, digits = 1): string {
  if (v === null || !Number.isFinite(v)) return DASH;
  return `${v < 0 ? '−' : ''}${Math.abs(v).toFixed(digits)}×`;
}

export function fmtNumber(v: Num): string {
  if (v === null || !Number.isFinite(v)) return DASH;
  const abs = Math.abs(v);
  if (abs >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
  return v.toFixed(abs < 10 ? 2 : 0);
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
