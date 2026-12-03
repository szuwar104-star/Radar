import { isNum, safeDiv, stdev } from './math';
import { annuals, quarterlyYoY, quarters } from './periods';
import { computeScore, selectModel, type ScoreModel, type ScoreResult, type ScoreType } from './scoring';
import { DEFAULT_MODELS } from './scoring-models';
import type { FinancialPeriod, MetricKey, MetricSet, Num } from './types';

export interface ScoreContext {
  /** Industry peer medians, computed from the screener table for the same industry. */
  peerMedians?: Partial<Record<'evToSales' | 'evToEbitda', Num>>;
  /** Median EV/Sales over the trailing 3 years (needs price history). */
  historicalEvToSalesMedian?: Num;
  /** Annualised daily-return volatility over 1y. */
  volatility1y?: Num;
  /** Qualitative inputs from reviewed AI research (0–100). */
  competitivePosition?: Num;
  industryOutlook?: Num;
  insiderNetBuyScore?: Num;
}

/** Core metrics used to judge data coverage for the risk "data quality" input. */
export const CORE_METRICS: MetricKey[] = [
  'revenueGrowthYoY',
  'grossMargin',
  'operatingMargin',
  'netMargin',
  'fcfMargin',
  'netDebt',
  'currentRatio',
  'sharesGrowthYoY',
  'marketCap',
  'evToSales',
];

export function deriveInputs(periods: FinancialPeriod[], metrics: MetricSet, ctx: ScoreContext = {}): Record<string, Num> {
  const v = (k: MetricKey): Num => metrics[k]?.value ?? null;
  const inputs: Record<string, Num> = {};
  for (const [k, m] of Object.entries(metrics)) inputs[k] = m?.value ?? null;

  // Margin stability (last up to 5 fiscal years)
  const fys = annuals(periods).slice(-5);
  const gms = fys.map((p) => safeDiv(p.income.grossProfit, p.income.revenue)).filter(isNum);
  inputs.grossMarginStdev = gms.length >= 3 ? stdev(gms) : null;
  let declines = 0;
  let comparisons = 0;
  for (let i = 1; i < fys.length; i++) {
    const a = fys[i - 1]!.income.revenue;
    const b = fys[i]!.income.revenue;
    if (isNum(a) && isNum(b)) {
      comparisons++;
      if (b < a) declines++;
    }
  }
  inputs.revenueDeclineYears = comparisons >= 3 ? declines : null;

  // Revenue acceleration (percentage points, as fraction)
  const yoy = quarterlyYoY(quarters(periods), (p) => p.income.revenue);
  const last3 = yoy.slice(-3).map((x) => x.value);
  inputs.revenueAccelerationPp =
    last3.length === 3 && last3.every(isNum) ? last3[2]! - (last3[0]! + last3[1]!) / 2 : null;

  // Valuation relative inputs
  const evs = v('evToSales');
  const g = v('revenueGrowthYoY');
  inputs.evToSalesPerGrowth = isNum(evs) && isNum(g) && g > 0.01 ? evs / (g * 100) : null;
  inputs.evToSalesVsPeers = safeDiv(evs, ctx.peerMedians?.evToSales ?? null);
  inputs.evToEbitdaVsPeers = safeDiv(v('evToEbitda'), ctx.peerMedians?.evToEbitda ?? null);
  inputs.evToSalesVsHistory = safeDiv(evs, ctx.historicalEvToSalesMedian ?? null);

  // Risk inputs
  const fcf = v('freeCashFlow');
  const cash = v('cash');
  inputs.cashRunwayYears = isNum(fcf) && isNum(cash) ? (fcf >= 0 ? 10 : cash / -fcf) : null;
  inputs.volatility1y = ctx.volatility1y ?? null;
  const covered = CORE_METRICS.filter((k) => isNum(v(k))).length;
  inputs.dataCoverage = covered / CORE_METRICS.length;

  inputs.competitivePosition = ctx.competitivePosition ?? null;
  inputs.industryOutlook = ctx.industryOutlook ?? null;
  inputs.insiderNetBuyScore = ctx.insiderNetBuyScore ?? null;
  return inputs;
}

export interface AllScores {
  quality: ScoreResult;
  growth: ScoreResult;
  valuation: ScoreResult;
  risk: ScoreResult;
  composite: ScoreResult;
}

export function scoreCompany(
  periods: FinancialPeriod[],
  metrics: MetricSet,
  sector: string | null,
  ctx: ScoreContext = {},
  models: ScoreModel[] = DEFAULT_MODELS,
): AllScores {
  const inputs = deriveInputs(periods, metrics, ctx);
  const run = (t: ScoreType) => computeScore(selectModel(models, t, sector), inputs);
  const quality = run('quality');
  const growth = run('growth');
  const valuation = run('valuation');
  const risk = run('risk');
  const composite = computeScore(selectModel(models, 'composite', sector), {
    ...inputs,
    qualityScore: quality.value,
    growthScore: growth.value,
    valuationScore: valuation.value,
  });
  return { quality, growth, valuation, risk, composite };
}

/** Annualised volatility from a list of closes (ascending by date). */
export function annualisedVolatility(closes: number[]): Num {
  if (closes.length < 60) return null;
  const rets: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    const a = closes[i - 1]!;
    const b = closes[i]!;
    if (a > 0 && b > 0) rets.push(Math.log(b / a));
  }
  const sd = stdev(rets);
  return sd === null ? null : sd * Math.sqrt(252);
}
