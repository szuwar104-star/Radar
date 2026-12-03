import { cagr, clamp, isNum, safeDiv } from './math';
import { annuals, latestTwelveMonths } from './periods';
import { freeCashFlow } from './metrics';
import type { FinancialPeriod, Num } from './types';

export interface DcfAssumptions {
  /** Starting revenue (12-month) in reporting currency. */
  baseRevenue: number;
  /** Revenue growth per year for years 1..horizon. Linearly fades from `growthStart` to `growthEnd`. */
  growthStart: number;
  growthEnd: number;
  /** FCF margin fades linearly from `fcfMarginStart` to `fcfMarginEnd`. */
  fcfMarginStart: number;
  fcfMarginEnd: number;
  discountRate: number;
  terminalGrowth: number;
  horizonYears: number;
  netDebt: number; // positive = debt
  sharesOutstanding: number;
}

export interface DcfYear {
  year: number;
  revenue: number;
  growth: number;
  fcfMargin: number;
  fcf: number;
  discountFactor: number;
  presentValue: number;
}

export interface DcfResult {
  years: DcfYear[];
  pvForecast: number;
  terminalValue: number;
  pvTerminal: number;
  enterpriseValue: number;
  equityValue: number;
  valuePerShare: number;
  terminalShareOfValue: number;
  warnings: string[];
}

export class DcfInputError extends Error {}

/**
 * Two-stage FCF DCF (unlevered FCF approximated by OCF − capex).
 * Throws DcfInputError when inputs make the model meaningless.
 */
export function runDcf(a: DcfAssumptions): DcfResult {
  const warnings: string[] = [];
  if (!(a.baseRevenue > 0)) throw new DcfInputError('Base revenue must be positive');
  if (!(a.sharesOutstanding > 0)) throw new DcfInputError('Shares outstanding must be positive');
  if (!(a.discountRate > a.terminalGrowth)) throw new DcfInputError('Discount rate must exceed terminal growth');
  if (a.horizonYears < 3 || a.horizonYears > 20) throw new DcfInputError('Horizon must be 3–20 years');
  if (a.terminalGrowth > 0.04) warnings.push('Terminal growth above 4% implies perpetual growth faster than most economies.');
  if (a.discountRate < 0.06) warnings.push('Discount rate below 6% is unusually low for equities.');

  const years: DcfYear[] = [];
  let revenue = a.baseRevenue;
  let pv = 0;
  for (let y = 1; y <= a.horizonYears; y++) {
    const t = a.horizonYears === 1 ? 1 : (y - 1) / (a.horizonYears - 1);
    const g = a.growthStart + (a.growthEnd - a.growthStart) * t;
    const m = a.fcfMarginStart + (a.fcfMarginEnd - a.fcfMarginStart) * t;
    revenue = revenue * (1 + g);
    const fcf = revenue * m;
    const df = 1 / Math.pow(1 + a.discountRate, y);
    pv += fcf * df;
    years.push({ year: y, revenue, growth: g, fcfMargin: m, fcf, discountFactor: df, presentValue: fcf * df });
  }
  const lastFcf = years[years.length - 1]!.fcf;
  const terminalValue = (lastFcf * (1 + a.terminalGrowth)) / (a.discountRate - a.terminalGrowth);
  const pvTerminal = terminalValue / Math.pow(1 + a.discountRate, a.horizonYears);
  const enterpriseValue = pv + pvTerminal;
  const equityValue = enterpriseValue - a.netDebt;
  const terminalShareOfValue = enterpriseValue !== 0 ? pvTerminal / enterpriseValue : 0;
  if (terminalShareOfValue > 0.75) warnings.push(`Terminal value is ${(terminalShareOfValue * 100).toFixed(0)}% of enterprise value — result is highly sensitive to terminal assumptions.`);
  if (lastFcf <= 0) warnings.push('Final-year FCF is not positive; terminal value is not meaningful.');
  return {
    years,
    pvForecast: pv,
    terminalValue,
    pvTerminal,
    enterpriseValue,
    equityValue,
    valuePerShare: equityValue / a.sharesOutstanding,
    terminalShareOfValue,
    warnings,
  };
}

export interface ScenarioSet {
  available: boolean;
  reason?: string;
  inputs: {
    baseRevenue: Num;
    historicalRevenueCagr3y: Num;
    historicalFcfMargin: Num;
    netDebt: Num;
    sharesOutstanding: Num;
  };
  bear?: DcfAssumptions;
  base?: DcfAssumptions;
  bull?: DcfAssumptions;
  notes: string[];
}

/**
 * Build bear/base/bull assumptions from history. Every assumption is shown to
 * the user and editable; these are starting points, not forecasts.
 */
export function buildScenarios(periods: FinancialPeriod[], sharesOutstanding: Num): ScenarioSet {
  const view = latestTwelveMonths(periods);
  const fys = annuals(periods);
  const rev = view?.income.revenue ?? null;
  const fcf = view ? freeCashFlow(view) : null;
  const fcfMargin = safeDiv(fcf, rev);
  const hist3 = fys.length >= 4 ? cagr(fys[fys.length - 4]!.income.revenue, fys[fys.length - 1]!.income.revenue, 3) : null;
  const bal = view?.balance;
  const cash = isNum(bal?.cashAndEquivalents) ? bal!.cashAndEquivalents! + (bal!.shortTermInvestments ?? 0) : null;
  const netDebt = isNum(bal?.totalDebt) && isNum(cash) ? bal!.totalDebt! - cash : null;

  const inputs = { baseRevenue: rev, historicalRevenueCagr3y: hist3, historicalFcfMargin: fcfMargin, netDebt, sharesOutstanding };
  const missing = Object.entries(inputs)
    .filter(([k, v]) => !isNum(v) && k !== 'historicalRevenueCagr3y')
    .map(([k]) => k);
  if (missing.length) return { available: false, reason: `Missing inputs: ${missing.join(', ')}`, inputs, notes: [] };
  if (!(rev! > 0)) return { available: false, reason: 'Revenue is not positive', inputs, notes: [] };

  const g = clamp(hist3 ?? 0.05, -0.1, 0.5);
  const m = clamp(fcfMargin!, -0.5, 0.5);
  const notes = [
    hist3 === null ? 'No 3-year revenue CAGR available; base growth starts at 5%.' : `Base growth starts at the 3-year revenue CAGR (${(hist3 * 100).toFixed(1)}%), clamped to −10%…50%.`,
    `Base FCF margin starts at the latest 12-month FCF margin (${(fcfMargin! * 100).toFixed(1)}%).`,
    'Growth fades linearly toward the end-of-horizon rate; terminal growth 2.5% (base).',
    'Discount rates are generic starting points (bear 11%, base 9.5%, bull 8.5%), not a company-specific cost of capital.',
  ];
  const common = { baseRevenue: rev!, netDebt: netDebt!, sharesOutstanding: sharesOutstanding!, horizonYears: 10 };
  const targetMargin = Math.max(m, 0.1);
  return {
    available: true,
    inputs,
    notes,
    bear: { ...common, growthStart: g * 0.5, growthEnd: 0.02, fcfMarginStart: m, fcfMarginEnd: Math.max(m, 0.05) * 0.8, discountRate: 0.11, terminalGrowth: 0.02 },
    base: { ...common, growthStart: g, growthEnd: 0.03, fcfMarginStart: m, fcfMarginEnd: targetMargin, discountRate: 0.095, terminalGrowth: 0.025 },
    bull: { ...common, growthStart: g * 1.3, growthEnd: 0.04, fcfMarginStart: m, fcfMarginEnd: targetMargin * 1.3, discountRate: 0.085, terminalGrowth: 0.03 },
  };
}
