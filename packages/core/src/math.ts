import type { Num } from './types';

export const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** a / b, or null when either is missing or b is 0. */
export function safeDiv(a: Num, b: Num): Num {
  if (!isNum(a) || !isNum(b) || b === 0) return null;
  return a / b;
}

/** Sum that returns null if ANY input is missing (no silent zero-fill). */
export function strictSum(values: Num[]): Num {
  let total = 0;
  for (const v of values) {
    if (!isNum(v)) return null;
    total += v;
  }
  return total;
}

export function sub(a: Num, b: Num): Num {
  return isNum(a) && isNum(b) ? a - b : null;
}

/**
 * Period-over-period growth. Returns null when the base is missing, zero or
 * negative, because percentage growth off a negative base is not meaningful.
 */
export function growth(current: Num, previous: Num): Num {
  if (!isNum(current) || !isNum(previous) || previous <= 0) return null;
  return current / previous - 1;
}

/** Compound annual growth rate. Requires positive start and end values. */
export function cagr(start: Num, end: Num, years: number): Num {
  if (!isNum(start) || !isNum(end) || start <= 0 || end <= 0 || years <= 0) return null;
  return Math.pow(end / start, 1 / years) - 1;
}

export function avg(values: Num[]): Num {
  const nums = values.filter(isNum);
  if (nums.length === 0) return null;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

export function stdev(values: number[]): Num {
  if (values.length < 2) return null;
  const m = values.reduce((a, b) => a + b, 0) / values.length;
  const v = values.reduce((acc, x) => acc + (x - m) ** 2, 0) / (values.length - 1);
  return Math.sqrt(v);
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
}

/** Linear interpolation of `x` across (x0,y0)…(xn,yn) knots, clamped at the ends. */
export function piecewise(x: number, knots: Array<[number, number]>): number {
  if (knots.length === 0) throw new Error('piecewise: no knots');
  const sorted = [...knots].sort((p, q) => p[0] - q[0]);
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  if (x <= first[0]) return first[1];
  if (x >= last[0]) return last[1];
  for (let i = 1; i < sorted.length; i++) {
    const [x1, y1] = sorted[i]!;
    const [x0, y0] = sorted[i - 1]!;
    if (x <= x1) return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
  }
  return last[1];
}
