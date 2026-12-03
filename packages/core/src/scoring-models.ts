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
  label: 'Ocena jakości',
  sectors: [],
  minCoverage: 0.5,
  direction: 'Wyżej = lepsza rentowność, generowanie gotówki i bilans.',
  categories: [
    {
      key: 'profitability',
      label: 'Rentowność',
      weight: 25,
      rules: [
        { input: 'grossMargin', label: 'Marża brutto', weight: 1, knots: [[pct(10), 10], [pct(30), 40], [pct(50), 70], [pct(70), 95]] },
        { input: 'operatingMargin', label: 'Marża operacyjna', weight: 1.5, knots: [[pct(-20), 0], [pct(0), 30], [pct(15), 70], [pct(30), 95]] },
        { input: 'netMargin', label: 'Marża netto', weight: 1, knots: [[pct(-20), 0], [pct(0), 30], [pct(10), 65], [pct(25), 95]] },
      ],
    },
    {
      key: 'cashflow',
      label: 'Generowanie gotówki',
      weight: 20,
      rules: [
        { input: 'fcfMargin', label: 'Marża FCF', weight: 2, knots: [[pct(-20), 0], [pct(0), 35], [pct(10), 70], [pct(25), 95]] },
        { input: 'sbcToOcf', label: 'SBC / przepływy operacyjne (niżej = lepiej)', weight: 1, knots: [[pct(5), 90], [pct(20), 60], [pct(50), 20], [pct(100), 0]] },
      ],
    },
    {
      key: 'returns',
      label: 'Zwrot z kapitału',
      weight: 25,
      rules: [
        { input: 'roic', label: 'ROIC', weight: 2, knots: [[pct(0), 10], [pct(8), 45], [pct(15), 75], [pct(30), 98]] },
        { input: 'roe', label: 'ROE', weight: 1, knots: [[pct(0), 10], [pct(10), 50], [pct(20), 80], [pct(35), 95]] },
      ],
    },
    {
      key: 'balance',
      label: 'Bilans',
      weight: 20,
      rules: [
        { input: 'netDebtToEbitda', label: 'Dług netto / EBITDA (niżej = lepiej)', weight: 2, knots: [[-1, 95], [0, 85], [2, 60], [4, 25], [6, 5]] },
        { input: 'currentRatio', label: 'Płynność bieżąca', weight: 1, knots: [[0.5, 10], [1, 45], [1.5, 75], [2.5, 90]] },
        { input: 'interestCoverage', label: 'Pokrycie odsetek', weight: 1, knots: [[1, 5], [3, 40], [8, 75], [20, 95]] },
      ],
    },
    {
      key: 'stability',
      label: 'Stabilność marż',
      weight: 10,
      rules: [
        { input: 'grossMarginStdev', label: 'Zmienność marży brutto (niżej = lepiej)', weight: 1, knots: [[pct(1), 95], [pct(3), 75], [pct(8), 35], [pct(15), 5]] },
        { input: 'revenueDeclineYears', label: 'Lata obrotowe ze spadkiem przychodów (z ostatnich 5)', weight: 1, knots: [[0, 95], [1, 70], [2, 40], [4, 5]] },
      ],
    },
  ],
};

/** Banks & insurers: margins on "revenue" and EBITDA-based leverage are not meaningful. */
export const QUALITY_FINANCIALS: ScoreModel = {
  id: 'quality-financials',
  version: 1,
  scoreType: 'quality',
  label: 'Ocena jakości (model dla finansów)',
  sectors: ['bank', 'financial', 'insurance', 'capital markets'],
  minCoverage: 0.5,
  direction: 'Wyżej = wyższe zwroty z kapitału i aktywów, mniejsze rozwodnienie. Wskaźniki kapitałowe banków nie są jeszcze dostępne z darmowych źródeł.',
  categories: [
    {
      key: 'returns',
      label: 'Zwroty',
      weight: 60,
      rules: [
        { input: 'roe', label: 'ROE', weight: 2, knots: [[pct(0), 5], [pct(8), 40], [pct(12), 70], [pct(18), 95]] },
        { input: 'roa', label: 'ROA', weight: 1, knots: [[pct(0), 5], [pct(0.7), 40], [pct(1.2), 75], [pct(2), 95]] },
      ],
    },
    {
      key: 'profitability',
      label: 'Rentowność',
      weight: 40,
      rules: [
        { input: 'netMargin', label: 'Marża netto', weight: 1, knots: [[pct(0), 10], [pct(15), 50], [pct(25), 80], [pct(35), 95]] },
        { input: 'sharesGrowthYoY', label: 'Wzrost liczby akcji (niżej = lepiej)', weight: 1, knots: [[pct(-3), 90], [pct(0), 75], [pct(3), 45], [pct(10), 5]] },
      ],
    },
  ],
};

export const GROWTH_DEFAULT: ScoreModel = {
  id: 'growth-default',
  version: 1,
  scoreType: 'growth',
  label: 'Ocena wzrostu',
  sectors: [],
  minCoverage: 0.5,
  direction: 'Wyżej = szybszy i przyspieszający wzrost przychodów, zysków i przepływów pieniężnych.',
  categories: [
    {
      key: 'revenue',
      label: 'Wzrost przychodów',
      weight: 35,
      rules: [
        { input: 'revenueGrowthYoY', label: 'Wzrost przychodów r/r', weight: 2, knots: [[pct(-10), 0], [pct(0), 20], [pct(10), 50], [pct(25), 80], [pct(50), 98]] },
        { input: 'revenueCagr3y', label: 'CAGR przychodów 3 l.', weight: 1, knots: [[pct(-5), 0], [pct(0), 20], [pct(10), 55], [pct(25), 85], [pct(40), 98]] },
      ],
    },
    {
      key: 'acceleration',
      label: 'Przyspieszenie przychodów',
      weight: 15,
      rules: [
        { input: 'revenueAccelerationPp', label: 'Wzrost r/r ostatniego kwartału minus średnia z 2 poprzednich', weight: 1, knots: [[pct(-15), 5], [pct(-5), 30], [pct(0), 50], [pct(5), 75], [pct(15), 98]] },
      ],
    },
    {
      key: 'earnings',
      label: 'Wzrost zysków i zysku brutto',
      weight: 25,
      rules: [
        { input: 'epsGrowthYoY', label: 'Wzrost rozwodnionego EPS r/r', weight: 1, knots: [[pct(-20), 5], [pct(0), 30], [pct(15), 60], [pct(40), 90]] },
        { input: 'grossProfitGrowthYoY', label: 'Wzrost zysku brutto r/r', weight: 1, knots: [[pct(-10), 0], [pct(0), 20], [pct(15), 60], [pct(35), 92]] },
      ],
    },
    {
      key: 'margins',
      label: 'Poprawa marż',
      weight: 15,
      rules: [
        { input: 'grossMarginChangeYoY', label: 'Zmiana marży brutto r/r', weight: 1, knots: [[pct(-5), 5], [pct(0), 50], [pct(3), 80], [pct(6), 95]] },
        { input: 'operatingMarginChangeYoY', label: 'Zmiana marży operacyjnej r/r', weight: 1, knots: [[pct(-8), 5], [pct(0), 50], [pct(4), 80], [pct(10), 95]] },
      ],
    },
    {
      key: 'cash',
      label: 'Wzrost FCF',
      weight: 10,
      rules: [{ input: 'fcfGrowthYoY', label: 'Wzrost FCF r/r', weight: 1, knots: [[pct(-30), 5], [pct(0), 35], [pct(20), 70], [pct(50), 95]] }],
    },
  ],
};

export const VALUATION_DEFAULT: ScoreModel = {
  id: 'valuation-default',
  version: 1,
  scoreType: 'valuation',
  label: 'Ocena wyceny',
  sectors: [],
  minCoverage: 0.4,
  direction:
    'Wyżej = taniej względem wzrostu, generowania gotówki, konkurencji i własnej historii. Niska ocena nie jest sygnałem sprzedaży; szybko rosnące spółki często uzasadniają wyższe mnożniki.',
  categories: [
    {
      key: 'growth_adjusted',
      label: 'Mnożniki skorygowane o wzrost',
      weight: 35,
      rules: [
        { input: 'evToSalesPerGrowth', label: 'EV/Sales ÷ wzrost przychodów (%)', weight: 1, knots: [[0.1, 95], [0.3, 75], [0.6, 45], [1.2, 15], [2, 5]] },
        { input: 'peg', label: 'PEG (historyczny)', weight: 1, knots: [[0.5, 95], [1, 75], [2, 40], [3.5, 10]] },
      ],
    },
    {
      key: 'cash_yield',
      label: 'Rentowność przepływów',
      weight: 25,
      rules: [{ input: 'fcfYield', label: 'Rentowność FCF', weight: 1, knots: [[pct(-5), 5], [pct(0), 25], [pct(3), 55], [pct(6), 80], [pct(10), 95]] }],
    },
    {
      key: 'peers',
      label: 'Na tle konkurencji z branży',
      weight: 25,
      rules: [
        { input: 'evToSalesVsPeers', label: 'EV/Sales ÷ mediana konkurencji', weight: 1, knots: [[0.5, 90], [0.8, 70], [1, 50], [1.5, 25], [2.5, 5]] },
        { input: 'evToEbitdaVsPeers', label: 'EV/EBITDA ÷ mediana konkurencji', weight: 1, knots: [[0.5, 90], [0.8, 70], [1, 50], [1.5, 25], [2.5, 5]] },
      ],
    },
    {
      key: 'history',
      label: 'Na tle własnej historii',
      weight: 15,
      rules: [{ input: 'evToSalesVsHistory', label: 'EV/Sales ÷ własna mediana z 3 lat', weight: 1, knots: [[0.5, 90], [0.8, 70], [1, 50], [1.5, 25], [2.5, 5]] }],
    },
  ],
};

export const RISK_DEFAULT: ScoreModel = {
  id: 'risk-default',
  version: 1,
  scoreType: 'risk',
  label: 'Ocena ryzyka',
  sectors: [],
  minCoverage: 0.4,
  direction: 'Wyżej = WIĘKSZE ryzyko. Ta konwencja obowiązuje w całej aplikacji.',
  categories: [
    {
      key: 'leverage',
      label: 'Dług i finansowanie',
      weight: 25,
      rules: [
        { input: 'netDebtToEbitda', label: 'Dług netto / EBITDA', weight: 2, knots: [[0, 5], [2, 30], [4, 70], [6, 95]] },
        { input: 'interestCoverage', label: 'Pokrycie odsetek', weight: 1, knots: [[1, 95], [3, 60], [8, 25], [20, 5]] },
        { input: 'cashRunwayYears', label: 'Na ile lat wystarczy gotówki przy obecnym spalaniu FCF', weight: 1, knots: [[0.5, 98], [1, 85], [2, 55], [4, 20]] },
      ],
    },
    {
      key: 'cash_burn',
      label: 'Przepływy i rentowność',
      weight: 25,
      rules: [
        { input: 'fcfMargin', label: 'Marża FCF', weight: 1, knots: [[pct(-30), 95], [pct(-10), 75], [pct(0), 45], [pct(10), 15]] },
        { input: 'operatingMarginChangeYoY', label: 'Zmiana marży operacyjnej r/r', weight: 1, knots: [[pct(-10), 90], [pct(-3), 60], [pct(0), 40], [pct(5), 15]] },
      ],
    },
    {
      key: 'dilution',
      label: 'Rozwodnienie i SBC',
      weight: 25,
      rules: [
        { input: 'sharesGrowthYoY', label: 'Wzrost liczby akcji r/r', weight: 1.5, knots: [[pct(-2), 5], [pct(1), 20], [pct(5), 55], [pct(15), 95]] },
        { input: 'sbcToRevenue', label: 'SBC / przychody', weight: 1, knots: [[pct(1), 5], [pct(5), 30], [pct(15), 70], [pct(30), 95]] },
      ],
    },
    {
      key: 'volatility',
      label: 'Zmienność kursu',
      weight: 15,
      rules: [{ input: 'volatility1y', label: 'Zmienność roczna (dzienne notowania z 1 roku)', weight: 1, knots: [[pct(15), 10], [pct(30), 40], [pct(50), 70], [pct(80), 95]] }],
    },
    {
      key: 'data',
      label: 'Jakość danych',
      weight: 10,
      rules: [{ input: 'dataCoverage', label: 'Odsetek dostępnych kluczowych wskaźników (mniej danych = większe ryzyko)', weight: 1, knots: [[0.3, 95], [0.6, 60], [0.85, 25], [1, 5]] }],
    },
  ],
};

export const RISK_FINANCIALS: ScoreModel = {
  ...RISK_DEFAULT,
  id: 'risk-financials',
  label: 'Ocena ryzyka (model dla finansów)',
  sectors: ['bank', 'financial', 'insurance', 'capital markets'],
  direction: 'Wyżej = WIĘKSZE ryzyko. Dla spółek finansowych pomijamy zadłużenie liczone względem EBITDA.',
  categories: RISK_DEFAULT.categories
    .filter((c) => c.key !== 'leverage' && c.key !== 'cash_burn')
    .concat([
      {
        key: 'earnings',
        label: 'Pogorszenie zysków',
        weight: 25,
        rules: [{ input: 'epsGrowthYoY', label: 'Wzrost rozwodnionego EPS r/r', weight: 1, knots: [[pct(-30), 95], [pct(-10), 65], [pct(0), 40], [pct(15), 10]] }],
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
  label: 'Priorytet analizy',
  sectors: [],
  minCoverage: 0.5,
  direction: 'Wyżej = bardziej warto przeanalizować. To nie jest rekomendacja zakupu ani prognoza stóp zwrotu.',
  categories: [
    { key: 'growth', label: 'Wzrost', weight: 25, rules: [{ input: 'growthScore', label: 'Ocena wzrostu', weight: 1, knots: [[0, 0], [100, 100]] }] },
    { key: 'valuation', label: 'Wycena', weight: 20, rules: [{ input: 'valuationScore', label: 'Ocena wyceny', weight: 1, knots: [[0, 0], [100, 100]] }] },
    { key: 'competitive', label: 'Pozycja konkurencyjna', weight: 15, rules: [{ input: 'competitivePosition', label: 'Pozycja konkurencyjna (0–100, z zweryfikowanej analizy)', weight: 1, knots: [[0, 0], [100, 100]] }] },
    { key: 'industry', label: 'Perspektywy branży', weight: 15, rules: [{ input: 'industryOutlook', label: 'Perspektywy branży (0–100, z zweryfikowanej analizy)', weight: 1, knots: [[0, 0], [100, 100]] }] },
    { key: 'balance', label: 'Przepływy i bilans', weight: 10, rules: [{ input: 'qualityScore', label: 'Ocena jakości', weight: 1, knots: [[0, 0], [100, 100]] }] },
    { key: 'dilution', label: 'Rozwodnienie i SBC (odwrócone)', weight: 10, rules: [{ input: 'sharesGrowthYoY', label: 'Wzrost liczby akcji r/r', weight: 1, knots: [[-0.02, 95], [0.01, 75], [0.05, 40], [0.15, 5]] }] },
    { key: 'insider', label: 'Transakcje insiderów', weight: 5, rules: [{ input: 'insiderNetBuyScore', label: 'Przewaga zakupów insiderów na rynku (0–100)', weight: 1, knots: [[0, 0], [100, 100]] }] },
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
