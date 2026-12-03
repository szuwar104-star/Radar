import type { ScoreModel } from './scoring';

/**
 * Starting scoring models. These thresholds are explicit, editable starting
 * points — not financial truths. Models are versioned; changing a threshold
 * should bump `version` so score history stays interpretable.
 *
 * Ratios are fractions (0.25 = 25%).
 */

const pct = (x: number) => x / 100;

export const QUALITY_DEFAULT: ScoreModel = {
  id: 'quality-default',
  version: 1,
  scoreType: 'quality',
  label: 'Quality Score',
  sectors: [],
  minCoverage: 0.5,
  direction: 'Higher = stronger profitability, cash generation and balance sheet.',
  categories: [
    {
      key: 'profitability',
      label: 'Profitability',
      weight: 25,
      rules: [
        { input: 'grossMargin', label: 'Gross margin', weight: 1, knots: [[pct(10), 10], [pct(30), 40], [pct(50), 70], [pct(70), 95]] },
        { input: 'operatingMargin', label: 'Operating margin', weight: 1.5, knots: [[pct(-20), 0], [pct(0), 30], [pct(15), 70], [pct(30), 95]] },
        { input: 'netMargin', label: 'Net margin', weight: 1, knots: [[pct(-20), 0], [pct(0), 30], [pct(10), 65], [pct(25), 95]] },
      ],
    },
    {
      key: 'cashflow',
      label: 'Cash flow generation',
      weight: 20,
      rules: [
        { input: 'fcfMargin', label: 'FCF margin', weight: 2, knots: [[pct(-20), 0], [pct(0), 35], [pct(10), 70], [pct(25), 95]] },
        { input: 'sbcToOcf', label: 'SBC / operating cash flow (lower is better)', weight: 1, knots: [[pct(5), 90], [pct(20), 60], [pct(50), 20], [pct(100), 0]] },
      ],
    },
    {
      key: 'returns',
      label: 'Return on capital',
      weight: 25,
      rules: [
        { input: 'roic', label: 'ROIC', weight: 2, knots: [[pct(0), 10], [pct(8), 45], [pct(15), 75], [pct(30), 98]] },
        { input: 'roe', label: 'ROE', weight: 1, knots: [[pct(0), 10], [pct(10), 50], [pct(20), 80], [pct(35), 95]] },
      ],
    },
    {
      key: 'balance',
      label: 'Balance sheet',
      weight: 20,
      rules: [
        { input: 'netDebtToEbitda', label: 'Net debt / EBITDA (lower is better)', weight: 2, knots: [[-1, 95], [0, 85], [2, 60], [4, 25], [6, 5]] },
        { input: 'currentRatio', label: 'Current ratio', weight: 1, knots: [[0.5, 10], [1, 45], [1.5, 75], [2.5, 90]] },
        { input: 'interestCoverage', label: 'Interest coverage', weight: 1, knots: [[1, 5], [3, 40], [8, 75], [20, 95]] },
      ],
    },
    {
      key: 'stability',
      label: 'Margin stability',
      weight: 10,
      rules: [
        { input: 'grossMarginStdev', label: 'Gross margin volatility (lower is better)', weight: 1, knots: [[pct(1), 95], [pct(3), 75], [pct(8), 35], [pct(15), 5]] },
        { input: 'revenueDeclineYears', label: 'Fiscal years with revenue decline (of last 5)', weight: 1, knots: [[0, 95], [1, 70], [2, 40], [4, 5]] },
      ],
    },
  ],
};

/** Banks & insurers: margins on "revenue" and EBITDA-based leverage are not meaningful. */
export const QUALITY_FINANCIALS: ScoreModel = {
  id: 'quality-financials',
  version: 1,
  scoreType: 'quality',
  label: 'Quality Score (financials model)',
  sectors: ['bank', 'financial', 'insurance', 'capital markets'],
  minCoverage: 0.5,
  direction: 'Higher = stronger returns on equity and assets, lower dilution. Bank-specific capital ratios not yet available from free sources.',
  categories: [
    {
      key: 'returns',
      label: 'Returns',
      weight: 60,
      rules: [
        { input: 'roe', label: 'ROE', weight: 2, knots: [[pct(0), 5], [pct(8), 40], [pct(12), 70], [pct(18), 95]] },
        { input: 'roa', label: 'ROA', weight: 1, knots: [[pct(0), 5], [pct(0.7), 40], [pct(1.2), 75], [pct(2), 95]] },
      ],
    },
    {
      key: 'profitability',
      label: 'Profitability',
      weight: 40,
      rules: [
        { input: 'netMargin', label: 'Net margin', weight: 1, knots: [[pct(0), 10], [pct(15), 50], [pct(25), 80], [pct(35), 95]] },
        { input: 'sharesGrowthYoY', label: 'Share count growth (lower is better)', weight: 1, knots: [[pct(-3), 90], [pct(0), 75], [pct(3), 45], [pct(10), 5]] },
      ],
    },
  ],
};

export const GROWTH_DEFAULT: ScoreModel = {
  id: 'growth-default',
  version: 1,
  scoreType: 'growth',
  label: 'Growth Score',
  sectors: [],
  minCoverage: 0.5,
  direction: 'Higher = faster and accelerating growth in revenue, profit and cash flow.',
  categories: [
    {
      key: 'revenue',
      label: 'Revenue growth',
      weight: 35,
      rules: [
        { input: 'revenueGrowthYoY', label: 'Revenue growth YoY', weight: 2, knots: [[pct(-10), 0], [pct(0), 20], [pct(10), 50], [pct(25), 80], [pct(50), 98]] },
        { input: 'revenueCagr3y', label: 'Revenue CAGR 3y', weight: 1, knots: [[pct(-5), 0], [pct(0), 20], [pct(10), 55], [pct(25), 85], [pct(40), 98]] },
      ],
    },
    {
      key: 'acceleration',
      label: 'Revenue acceleration',
      weight: 15,
      rules: [
        { input: 'revenueAccelerationPp', label: 'Latest quarter YoY minus avg of prior 2 quarters YoY', weight: 1, knots: [[pct(-15), 5], [pct(-5), 30], [pct(0), 50], [pct(5), 75], [pct(15), 98]] },
      ],
    },
    {
      key: 'earnings',
      label: 'Earnings & gross profit growth',
      weight: 25,
      rules: [
        { input: 'epsGrowthYoY', label: 'Diluted EPS growth YoY', weight: 1, knots: [[pct(-20), 5], [pct(0), 30], [pct(15), 60], [pct(40), 90]] },
        { input: 'grossProfitGrowthYoY', label: 'Gross profit growth YoY', weight: 1, knots: [[pct(-10), 0], [pct(0), 20], [pct(15), 60], [pct(35), 92]] },
      ],
    },
    {
      key: 'margins',
      label: 'Margin expansion',
      weight: 15,
      rules: [
        { input: 'grossMarginChangeYoY', label: 'Gross margin change YoY', weight: 1, knots: [[pct(-5), 5], [pct(0), 50], [pct(3), 80], [pct(6), 95]] },
        { input: 'operatingMarginChangeYoY', label: 'Operating margin change YoY', weight: 1, knots: [[pct(-8), 5], [pct(0), 50], [pct(4), 80], [pct(10), 95]] },
      ],
    },
    {
      key: 'cash',
      label: 'FCF growth',
      weight: 10,
      rules: [{ input: 'fcfGrowthYoY', label: 'FCF growth YoY', weight: 1, knots: [[pct(-30), 5], [pct(0), 35], [pct(20), 70], [pct(50), 95]] }],
    },
  ],
};

export const VALUATION_DEFAULT: ScoreModel = {
  id: 'valuation-default',
  version: 1,
  scoreType: 'valuation',
  label: 'Valuation Score',
  sectors: [],
  minCoverage: 0.4,
  direction:
    'Higher = cheaper relative to growth, cash generation, peers and own history. A low score is not a sell signal; fast growers often justify higher multiples.',
  categories: [
    {
      key: 'growth_adjusted',
      label: 'Growth-adjusted multiples',
      weight: 35,
      rules: [
        { input: 'evToSalesPerGrowth', label: 'EV/Sales ÷ revenue growth (%)', weight: 1, knots: [[0.1, 95], [0.3, 75], [0.6, 45], [1.2, 15], [2, 5]] },
        { input: 'peg', label: 'PEG (trailing)', weight: 1, knots: [[0.5, 95], [1, 75], [2, 40], [3.5, 10]] },
      ],
    },
    {
      key: 'cash_yield',
      label: 'Cash flow yield',
      weight: 25,
      rules: [{ input: 'fcfYield', label: 'FCF yield', weight: 1, knots: [[pct(-5), 5], [pct(0), 25], [pct(3), 55], [pct(6), 80], [pct(10), 95]] }],
    },
    {
      key: 'peers',
      label: 'Relative to industry peers',
      weight: 25,
      rules: [
        { input: 'evToSalesVsPeers', label: 'EV/Sales ÷ peer median', weight: 1, knots: [[0.5, 90], [0.8, 70], [1, 50], [1.5, 25], [2.5, 5]] },
        { input: 'evToEbitdaVsPeers', label: 'EV/EBITDA ÷ peer median', weight: 1, knots: [[0.5, 90], [0.8, 70], [1, 50], [1.5, 25], [2.5, 5]] },
      ],
    },
    {
      key: 'history',
      label: 'Relative to own history',
      weight: 15,
      rules: [{ input: 'evToSalesVsHistory', label: 'EV/Sales ÷ own 3-year median', weight: 1, knots: [[0.5, 90], [0.8, 70], [1, 50], [1.5, 25], [2.5, 5]] }],
    },
  ],
};

export const RISK_DEFAULT: ScoreModel = {
  id: 'risk-default',
  version: 1,
  scoreType: 'risk',
  label: 'Risk Score',
  sectors: [],
  minCoverage: 0.4,
  direction: 'Higher = MORE risk. This convention is used everywhere in the application.',
  categories: [
    {
      key: 'leverage',
      label: 'Debt & financing',
      weight: 25,
      rules: [
        { input: 'netDebtToEbitda', label: 'Net debt / EBITDA', weight: 2, knots: [[0, 5], [2, 30], [4, 70], [6, 95]] },
        { input: 'interestCoverage', label: 'Interest coverage', weight: 1, knots: [[1, 95], [3, 60], [8, 25], [20, 5]] },
        { input: 'cashRunwayYears', label: 'Cash runway at current FCF burn (years)', weight: 1, knots: [[0.5, 98], [1, 85], [2, 55], [4, 20]] },
      ],
    },
    {
      key: 'cash_burn',
      label: 'Cash flow & profitability',
      weight: 25,
      rules: [
        { input: 'fcfMargin', label: 'FCF margin', weight: 1, knots: [[pct(-30), 95], [pct(-10), 75], [pct(0), 45], [pct(10), 15]] },
        { input: 'operatingMarginChangeYoY', label: 'Operating margin change YoY', weight: 1, knots: [[pct(-10), 90], [pct(-3), 60], [pct(0), 40], [pct(5), 15]] },
      ],
    },
    {
      key: 'dilution',
      label: 'Dilution & SBC',
      weight: 25,
      rules: [
        { input: 'sharesGrowthYoY', label: 'Share count growth YoY', weight: 1.5, knots: [[pct(-2), 5], [pct(1), 20], [pct(5), 55], [pct(15), 95]] },
        { input: 'sbcToRevenue', label: 'SBC / revenue', weight: 1, knots: [[pct(1), 5], [pct(5), 30], [pct(15), 70], [pct(30), 95]] },
      ],
    },
    {
      key: 'volatility',
      label: 'Price volatility',
      weight: 15,
      rules: [{ input: 'volatility1y', label: 'Annualised volatility (1y daily)', weight: 1, knots: [[pct(15), 10], [pct(30), 40], [pct(50), 70], [pct(80), 95]] }],
    },
    {
      key: 'data',
      label: 'Data quality',
      weight: 10,
      rules: [{ input: 'dataCoverage', label: 'Share of core metrics available (low coverage = more risk)', weight: 1, knots: [[0.3, 95], [0.6, 60], [0.85, 25], [1, 5]] }],
    },
  ],
};

export const RISK_FINANCIALS: ScoreModel = {
  ...RISK_DEFAULT,
  id: 'risk-financials',
  label: 'Risk Score (financials model)',
  sectors: ['bank', 'financial', 'insurance', 'capital markets'],
  direction: 'Higher = MORE risk. EBITDA-based leverage is excluded for financial companies.',
  categories: RISK_DEFAULT.categories
    .filter((c) => c.key !== 'leverage' && c.key !== 'cash_burn')
    .concat([
      {
        key: 'earnings',
        label: 'Earnings deterioration',
        weight: 25,
        rules: [{ input: 'epsGrowthYoY', label: 'Diluted EPS growth YoY', weight: 1, knots: [[pct(-30), 95], [pct(-10), 65], [pct(0), 40], [pct(15), 10]] }],
      },
    ]),
};

/**
 * Section 7 research-priority composite. "Competitive position" and "Industry
 * outlook" are qualitative inputs that only exist after an AI research report
 * (or manual review) supplies them; until then coverage is reduced and shown.
 */
export const COMPOSITE_DEFAULT: ScoreModel = {
  id: 'composite-default',
  version: 1,
  scoreType: 'composite',
  label: 'Research Priority Score',
  sectors: [],
  minCoverage: 0.5,
  direction: 'Higher = more worth researching. Not a buy recommendation and not a prediction of returns.',
  categories: [
    { key: 'growth', label: 'Growth', weight: 25, rules: [{ input: 'growthScore', label: 'Growth Score', weight: 1, knots: [[0, 0], [100, 100]] }] },
    { key: 'valuation', label: 'Valuation', weight: 20, rules: [{ input: 'valuationScore', label: 'Valuation Score', weight: 1, knots: [[0, 0], [100, 100]] }] },
    { key: 'competitive', label: 'Competitive position', weight: 15, rules: [{ input: 'competitivePosition', label: 'Competitive position (0–100, from reviewed research)', weight: 1, knots: [[0, 0], [100, 100]] }] },
    { key: 'industry', label: 'Industry outlook', weight: 15, rules: [{ input: 'industryOutlook', label: 'Industry outlook (0–100, from reviewed research)', weight: 1, knots: [[0, 0], [100, 100]] }] },
    { key: 'balance', label: 'Cash flow & balance sheet', weight: 10, rules: [{ input: 'qualityScore', label: 'Quality Score', weight: 1, knots: [[0, 0], [100, 100]] }] },
    { key: 'dilution', label: 'Dilution & SBC (inverted)', weight: 10, rules: [{ input: 'sharesGrowthYoY', label: 'Share count growth YoY', weight: 1, knots: [[-0.02, 95], [0.01, 75], [0.05, 40], [0.15, 5]] }] },
    { key: 'insider', label: 'Insider activity', weight: 5, rules: [{ input: 'insiderNetBuyScore', label: 'Open-market insider net buying (0–100)', weight: 1, knots: [[0, 0], [100, 100]] }] },
  ],
};

export const DEFAULT_MODELS: ScoreModel[] = [
  QUALITY_DEFAULT,
  QUALITY_FINANCIALS,
  GROWTH_DEFAULT,
  VALUATION_DEFAULT,
  RISK_DEFAULT,
  RISK_FINANCIALS,
  COMPOSITE_DEFAULT,
];
