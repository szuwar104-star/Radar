/**
 * Normalizes SEC EDGAR XBRL "companyfacts" JSON
 * (https://data.sec.gov/api/xbrl/companyfacts/CIK##########.json)
 * into FinancialPeriod rows.
 *
 * Key facts about the source that this code handles:
 *  - 10-Q cash-flow statements are year-to-date (3, 6, 9 months), so quarterly
 *    cash flows are DERIVED by differencing consecutive YTD values.
 *  - 10-Ks report only the full year, so Q4 is DERIVED as FY − 9M YTD.
 *  - Every filing repeats prior-period comparatives; the `fy`/`fp` fields describe
 *    the filing, not the fact. We label periods from the earliest filing that
 *    reported that period, and take values from the latest filing (restatements).
 *  - Different companies use different concepts for the same line item, so each
 *    field has an ordered list of candidate concepts.
 *
 * All derived values are listed in `derivedFields`, and the concept chosen for
 * each field is returned in `conceptsUsed` for traceability.
 */
import {
  emptyBalance,
  emptyCashFlow,
  emptyIncome,
  type BalanceSheet,
  type CashFlowStatement,
  type FinancialPeriod,
  type FiscalPeriod,
  type IncomeStatement,
  type Num,
} from '../types';

export interface SecFact {
  start?: string;
  end: string;
  val: number;
  accn: string;
  fy: number | null;
  fp: string | null;
  form: string;
  filed: string;
  frame?: string;
}

export interface SecCompanyFacts {
  cik: number;
  entityName: string;
  facts: Record<string, Record<string, { label?: string; description?: string; units: Record<string, SecFact[]> }>>;
}

type Taxonomy = 'us-gaap' | 'ifrs-full';
type UnitKind = 'money' | 'perShare' | 'shares';

interface FieldSpec {
  concepts: Record<Taxonomy, string[]>;
  unit: UnitKind;
  /** Flow (duration) items can be differenced; per-share and share counts cannot. */
  additive: boolean;
}

const D = (usgaap: string[], ifrs: string[] = [], unit: UnitKind = 'money', additive = true): FieldSpec => ({
  concepts: { 'us-gaap': usgaap, 'ifrs-full': ifrs },
  unit,
  additive,
});

const INCOME: Record<keyof IncomeStatement, FieldSpec> = {
  revenue: D(
    [
      'RevenueFromContractWithCustomerExcludingAssessedTax',
      'Revenues',
      'SalesRevenueNet',
      'RevenueFromContractWithCustomerIncludingAssessedTax',
      'SalesRevenueGoodsNet',
      'RevenuesNetOfInterestExpense',
    ],
    ['Revenue', 'RevenueFromContractsWithCustomers'],
  ),
  costOfRevenue: D(['CostOfRevenue', 'CostOfGoodsAndServicesSold', 'CostOfGoodsSold', 'CostOfServices'], ['CostOfSales']),
  grossProfit: D(['GrossProfit'], ['GrossProfit']),
  operatingExpenses: D(['OperatingExpenses'], []),
  researchAndDevelopment: D(['ResearchAndDevelopmentExpense', 'ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost'], ['ResearchAndDevelopmentExpense']),
  sellingGeneralAdmin: D(['SellingGeneralAndAdministrativeExpense'], ['SellingGeneralAndAdministrativeExpense']),
  operatingIncome: D(['OperatingIncomeLoss'], ['ProfitLossFromOperatingActivities']),
  interestExpense: D(['InterestExpense', 'InterestExpenseNonoperating', 'InterestExpenseDebt'], ['FinanceCosts']),
  pretaxIncome: D(
    [
      'IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest',
      'IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments',
    ],
    ['ProfitLossBeforeTax'],
  ),
  incomeTax: D(['IncomeTaxExpenseBenefit'], ['IncomeTaxExpenseContinuingOperations']),
  netIncome: D(['NetIncomeLoss', 'ProfitLoss'], ['ProfitLossAttributableToOwnersOfParent', 'ProfitLoss']),
  epsBasic: D(['EarningsPerShareBasic'], ['BasicEarningsLossPerShare'], 'perShare', false),
  epsDiluted: D(['EarningsPerShareDiluted', 'EarningsPerShareBasicAndDiluted'], ['DilutedEarningsLossPerShare'], 'perShare', false),
  sharesBasicWeighted: D(['WeightedAverageNumberOfSharesOutstandingBasic'], ['WeightedAverageShares'], 'shares', false),
  sharesDilutedWeighted: D(['WeightedAverageNumberOfDilutedSharesOutstanding'], ['AdjustedWeightedAverageShares'], 'shares', false),
  depreciationAmortization: D(['DepreciationDepletionAndAmortization', 'DepreciationAndAmortization', 'DepreciationAmortizationAndAccretionNet'], ['DepreciationAndAmortisationExpense']),
};

const CASH: Record<keyof CashFlowStatement, FieldSpec> = {
  operatingCashFlow: D(['NetCashProvidedByUsedInOperatingActivities', 'NetCashProvidedByUsedInOperatingActivitiesContinuingOperations'], ['CashFlowsFromUsedInOperatingActivities']),
  capitalExpenditure: D(['PaymentsToAcquirePropertyPlantAndEquipment', 'PaymentsToAcquireProductiveAssets', 'PaymentsToAcquireOtherPropertyPlantAndEquipment', 'PaymentsForCapitalImprovements'], ['PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities']),
  stockBasedCompensation: D(['ShareBasedCompensation', 'AllocatedShareBasedCompensationExpense'], ['AdjustmentsForSharebasedPayments']),
  shareRepurchase: D(['PaymentsForRepurchaseOfCommonStock'], ['PaymentsToAcquireOrRedeemEntitysShares']),
  shareIssuance: D(['ProceedsFromIssuanceOfCommonStock'], ['ProceedsFromIssuingShares']),
  dividendsPaid: D(['PaymentsOfDividends', 'PaymentsOfDividendsCommonStock'], ['DividendsPaidClassifiedAsFinancingActivities']),
  depreciationAmortization: D(
    ['DepreciationDepletionAndAmortization', 'DepreciationAndAmortization', 'DepreciationAmortizationAndAccretionNet', 'Depreciation'],
    ['AdjustmentsForDepreciationAndAmortisationExpense'],
  ),
};

const BAL: Record<Exclude<keyof BalanceSheet, 'totalDebt' | 'shortTermDebt' | 'longTermDebt'>, FieldSpec> = {
  cashAndEquivalents: D(['CashAndCashEquivalentsAtCarryingValue', 'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents'], ['CashAndCashEquivalents']),
  shortTermInvestments: D(['ShortTermInvestments', 'MarketableSecuritiesCurrent', 'AvailableForSaleSecuritiesDebtSecuritiesCurrent'], ['CurrentFinancialAssetsAtFairValueThroughProfitOrLoss']),
  totalCurrentAssets: D(['AssetsCurrent'], ['CurrentAssets']),
  totalAssets: D(['Assets'], ['Assets']),
  totalCurrentLiabilities: D(['LiabilitiesCurrent'], ['CurrentLiabilities']),
  totalLiabilities: D(['Liabilities'], ['Liabilities']),
  shareholdersEquity: D(['StockholdersEquity', 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest'], ['EquityAttributableToOwnersOfParent', 'Equity']),
  sharesOutstanding: D(['CommonStockSharesOutstanding'], [], 'shares', false),
  remainingPerformanceObligation: D(['RevenueRemainingPerformanceObligation'], []),
};

const DEBT = {
  ltNoncurrent: D(['LongTermDebtNoncurrent', 'LongTermDebtAndCapitalLeaseObligations', 'LongTermNotesPayable', 'LongTermNotesAndLoans'], ['NoncurrentPortionOfNoncurrentBorrowings', 'LongtermBorrowings']),
  ltTotal: D(['LongTermDebt'], []),
  ltCurrent: D(['LongTermDebtCurrent', 'LongTermDebtAndCapitalLeaseObligationsCurrent'], ['CurrentPortionOfNoncurrentBorrowings']),
  debtCurrent: D(['DebtCurrent', 'NotesPayableCurrent'], ['ShorttermBorrowings', 'CurrentBorrowings']),
  stBorrowings: D(['ShortTermBorrowings', 'CommercialPaper'], []),
  // Total debt (current + non-current) as some filers tag it only in the debt note.
  combined: D(['DebtLongtermAndShorttermCombinedAmount', 'LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities', 'DebtAndCapitalLeaseObligations'], []),
};

// ------------------------------------------------------------------ helpers

const DAY = 86_400_000;
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10);
const near = (a: string, b: string, tol = 4) => Math.abs(days(a, b)) <= tol;

interface Resolved {
  /** key `${start}|${end}` for durations, `${end}` for instants */
  byKey: Map<string, { val: number; filed: string; accn: string; form: string; restated: boolean }>;
  firstSeen: Map<string, { fy: number | null; fp: string | null; form: string; filed: string }>;
}

function pickUnit(units: Record<string, SecFact[]>, kind: UnitKind, currency: string | null): SecFact[] | null {
  if (kind === 'shares') return units['shares'] ?? null;
  if (kind === 'perShare') {
    const k = Object.keys(units).find((u) => u.endsWith('/shares') && (!currency || u.startsWith(currency)));
    return k ? units[k]! : null;
  }
  if (currency) return units[currency] ?? null;
  return null;
}

function resolve(facts: SecFact[], instant: boolean): Resolved {
  const byKey: Resolved['byKey'] = new Map();
  const firstSeen: Resolved['firstSeen'] = new Map();
  // Only annual/quarterly report forms (and their amendments) — not 8-K exhibits or S-1s.
  const usable = facts.filter((f) => /^(10-K|10-Q|20-F|40-F|10-KT|10-QT)(\/A)?$/.test(f.form));
  usable.sort((a, b) => a.filed.localeCompare(b.filed));
  for (const f of usable) {
    if (!instant && !f.start) continue;
    const key = instant ? f.end : `${f.start}|${f.end}`;
    const prev = byKey.get(key);
    if (!firstSeen.has(key)) firstSeen.set(key, { fy: f.fy, fp: f.fp, form: f.form, filed: f.filed });
    byKey.set(key, {
      val: f.val,
      filed: f.filed,
      accn: f.accn,
      form: f.form,
      restated: (prev?.restated ?? false) || (prev !== undefined && prev.val !== f.val),
    });
  }
  return { byKey, firstSeen };
}

export interface NormalizeResult {
  cik: number;
  entityName: string;
  taxonomy: Taxonomy;
  currency: string;
  periods: FinancialPeriod[];
  conceptsUsed: Record<string, string>;
  sharesOutstandingDei: { value: number; asOf: string } | null;
  warnings: string[];
}

export function normalizeCompanyFacts(data: SecCompanyFacts, provider = 'sec'): NormalizeResult {
  const warnings: string[] = [];
  const usg = data.facts['us-gaap'] ?? {};
  const ifrs = data.facts['ifrs-full'] ?? {};
  const taxonomy: Taxonomy = Object.keys(ifrs).length > Object.keys(usg).length ? 'ifrs-full' : 'us-gaap';
  const tx = taxonomy === 'us-gaap' ? usg : ifrs;

  // Reporting currency = monetary unit with the most facts across the taxonomy.
  const unitCounts = new Map<string, number>();
  for (const concept of Object.values(tx)) {
    for (const [u, arr] of Object.entries(concept.units)) {
      if (/^[A-Z]{3}$/.test(u)) unitCounts.set(u, (unitCounts.get(u) ?? 0) + arr.length);
    }
  }
  const currency = [...unitCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'USD';
  if (unitCounts.size > 1) warnings.push(`Występuje kilka walut (${[...unitCounts.keys()].join(', ')}); używamy ${currency}.`);

  const conceptsUsed: Record<string, string> = {};

  /**
   * Resolve a field by merging its candidate concepts per period. Companies switch
   * concepts over time (e.g. SalesRevenueNet -> RevenueFromContract... in 2018, or
   * back to Revenues), so taking only the first concept with any facts leaves newer
   * periods empty. For each period the highest-priority concept that reported it
   * wins; with `largest`, the largest value wins instead (used for revenue, where a
   * candidate can be a single revenue line rather than the total).
   */
  const load = (name: string, spec: FieldSpec, instant: boolean, largest = false): Resolved | null => {
    let merged: Resolved | null = null;
    const used: string[] = [];
    for (const c of spec.concepts[taxonomy]) {
      const node = tx[c];
      if (!node) continue;
      const facts = pickUnit(node.units, spec.unit, currency);
      if (!facts || facts.length === 0) continue;
      const r = resolve(facts, instant);
      if (r.byKey.size === 0) continue;
      if (!merged) {
        merged = { byKey: new Map(r.byKey), firstSeen: new Map(r.firstSeen) };
        used.push(c);
        continue;
      }
      let contributed = false;
      for (const [k, v] of r.byKey) {
        const cur = merged.byKey.get(k);
        if (!cur || (largest && v.val > cur.val)) {
          merged.byKey.set(k, v);
          if (!merged.firstSeen.has(k)) merged.firstSeen.set(k, r.firstSeen.get(k)!);
          contributed = true;
        }
      }
      if (contributed) used.push(c);
    }
    if (merged) conceptsUsed[name] = used.map((c) => `${taxonomy}:${c}`).join(' + ');
    return merged;
  };

  // ---- 1. Build the fiscal calendar from anchor concepts
  const anchors = [INCOME.revenue, INCOME.netIncome, CASH.operatingCashFlow]
    .map((s, i) => load(`_anchor${i}`, s, false, i === 0))
    .filter((x): x is Resolved => x !== null);
  for (const k of Object.keys(conceptsUsed)) if (k.startsWith('_anchor')) delete conceptsUsed[k];
  if (anchors.length === 0) {
    return { cik: data.cik, entityName: data.entityName, taxonomy, currency, periods: [], conceptsUsed, sharesOutstandingDei: dei(data), warnings: [...warnings, 'Nie znaleziono danych o przychodach, zysku netto ani przepływach operacyjnych.'] };
  }

  const fyRanges = new Map<string, { start: string; end: string }>(); // keyed by end
  const durations: Array<{ start: string; end: string }> = [];
  for (const a of anchors) {
    for (const key of a.byKey.keys()) {
      const [start, end] = key.split('|') as [string, string];
      const d = days(start, end);
      durations.push({ start, end });
      // A ~12-month duration is a fiscal year only if an annual report introduced it;
      // some 10-Qs disclose trailing-twelve-month figures (e.g. Amazon's FCF table).
      const form = a.firstSeen.get(key)?.form ?? '';
      if (d >= 350 && d <= 380 && /^(10-K|10-KT|20-F|40-F)/.test(form)) fyRanges.set(end, { start, end });
    }
  }
  // Fiscal-year starts: each FY start, plus the day after each FY end (in-progress year).
  const fyStarts = new Set<string>();
  for (const r of fyRanges.values()) {
    fyStarts.add(r.start);
    fyStarts.add(addDays(r.end, 1));
  }
  // No annual report yet (new registrant, or a re-domiciled company under a new CIK):
  // the year-to-date durations in its 10-Qs still start on the fiscal-year start.
  const noAnnualReport = fyStarts.size === 0;
  if (noAnnualReport) {
    // 6- and 9-month year-to-date durations start on a fiscal-year start.
    for (const d of durations) if (days(d.start, d.end) >= 170) fyStarts.add(d.start);
    if (fyStarts.size > 0) {
      warnings.push('Brak raportu rocznego w danych SEC; okresy kwartalne wyznaczono z danych narastających.');
    }
  }
  // Collapse starts that differ by a few days (52/53-week fiscal calendars).
  const startList: string[] = [];
  for (const s of [...fyStarts].sort()) {
    if (!startList.length || !near(startList[startList.length - 1]!, s)) startList.push(s);
  }

  // Quarter grid: for each fiscal-year start, interim end dates from YTD or 3-month facts.
  interface QSlot { fyStart: string; start: string; end: string; index: number; prevEnd: string | null }
  const slots: QSlot[] = [];
  for (const s of startList) {
    const ends = new Set<string>();
    for (const d of durations) {
      const len = days(d.start, d.end);
      if (near(d.start, s) && len >= 80 && len <= 380) ends.add(d.end);
      else if (len >= 80 && len <= 100 && days(s, d.end) > 0 && days(s, d.end) <= 380) {
        ends.add(d.end);
        // Without an annual report, the first 10-Q may be for Q2 or Q3: the day before
        // a 3-month period starts is then also a quarter end.
        if (noAnnualReport && days(s, d.start) > 30) ends.add(addDays(d.start, -1));
      }
    }
    const sorted = [...ends].sort().filter((e, i, arr) => i === 0 || days(arr[i - 1]!, e) > 30);
    // keep at most 4 quarter ends and only those within one fiscal year from s
    const inYear = sorted.filter((e) => days(s, e) <= 380).slice(0, 4);
    let prevEnd: string | null = null;
    inYear.forEach((e, i) => {
      slots.push({ fyStart: s, start: prevEnd ? addDays(prevEnd, 1) : s, end: e, index: i + 1, prevEnd });
      prevEnd = e;
    });
  }
  // A quarter grid entry is only a quarter if it spans ~3 months.
  const qSlots = slots.filter((q) => {
    const len = days(q.start, q.end);
    return len >= 80 && len <= 100;
  });

  // ---- 2. Value lookup per field
  const durationValue = (r: Resolved | null, start: string, end: string) => {
    if (!r) return null;
    for (const [k, v] of r.byKey) {
      const [s, e] = k.split('|') as [string, string];
      if (e === end && near(s, start)) return v;
    }
    return null;
  };
  const instantValue = (r: Resolved | null, end: string) => r?.byKey.get(end) ?? null;

  interface Cell { val: Num; derived: boolean; restated: boolean; accn: string | null }
  const quarterValue = (r: Resolved | null, spec: FieldSpec, q: QSlot): Cell => {
    const direct = durationValue(r, q.start, q.end);
    if (direct) return { val: direct.val, derived: false, restated: direct.restated, accn: direct.accn };
    if (!spec.additive || !r) return { val: null, derived: false, restated: false, accn: null };
    // YTD difference: ytd(fyStart → end) − ytd(fyStart → prevEnd)
    const ytdNow = durationValue(r, q.fyStart, q.end);
    if (!ytdNow) return { val: null, derived: false, restated: false, accn: null };
    if (!q.prevEnd) return { val: ytdNow.val, derived: false, restated: ytdNow.restated, accn: ytdNow.accn };
    const ytdPrev = durationValue(r, q.fyStart, q.prevEnd);
    if (!ytdPrev) return { val: null, derived: false, restated: false, accn: null };
    return { val: ytdNow.val - ytdPrev.val, derived: true, restated: ytdNow.restated || ytdPrev.restated, accn: ytdNow.accn };
  };

  const incomeR = Object.fromEntries(Object.entries(INCOME).map(([k, s]) => [k, load(`income.${k}`, s, false, k === 'revenue')])) as Record<keyof IncomeStatement, Resolved | null>;
  const cashR = Object.fromEntries(Object.entries(CASH).map(([k, s]) => [k, load(`cashFlow.${k}`, s, false)])) as Record<keyof CashFlowStatement, Resolved | null>;
  const balR = Object.fromEntries(Object.entries(BAL).map(([k, s]) => [k, load(`balance.${k}`, s, true)])) as Record<keyof typeof BAL, Resolved | null>;
  const debtR = Object.fromEntries(Object.entries(DEBT).map(([k, s]) => [k, load(`debt.${k}`, s, true)])) as Record<keyof typeof DEBT, Resolved | null>;

  // Latest instant date with any debt fact, to tell "no debt" from "debt tagged under another name".
  const lastDebtFact = Object.values(debtR).reduce<string>((acc, r) => {
    for (const k of r?.byKey.keys() ?? []) if (!k.includes('|') && k > acc) acc = k;
    return acc;
  }, '');
  const debtTaggedSince = (from: string) => lastDebtFact >= from;

  const fillBalance = (end: string, derived: string[]): { bal: BalanceSheet; restated: boolean } => {
    const bal = emptyBalance();
    let restated = false;
    for (const k of Object.keys(BAL) as (keyof typeof BAL)[]) {
      const v = instantValue(balR[k], end);
      if (v) {
        bal[k] = v.val;
        restated ||= v.restated;
      }
    }
    // Debt composition (documented rules — see DATA_SOURCES.md)
    const iv = (k: keyof typeof DEBT) => instantValue(debtR[k], end)?.val ?? null;
    const ltNon = iv('ltNoncurrent');
    const ltTot = iv('ltTotal');
    const ltCur = iv('ltCurrent');
    const debtCur = iv('debtCurrent');
    const stb = iv('stBorrowings');
    const currentPart = debtCur ?? (ltCur !== null || stb !== null ? (ltCur ?? 0) + (stb ?? 0) : null);
    bal.shortTermDebt = currentPart;
    if (ltNon !== null) {
      bal.longTermDebt = ltNon;
      bal.totalDebt = ltNon + (currentPart ?? 0);
      if (currentPart === null) derived.push('totalDebt:no-current-debt-tagged');
    } else if (ltTot !== null) {
      // LongTermDebt includes its current portion
      bal.longTermDebt = ltCur !== null ? ltTot - ltCur : null;
      bal.totalDebt = ltTot + (stb ?? 0);
      derived.push('totalDebt:from-LongTermDebt');
    } else if (iv('combined') !== null) {
      bal.totalDebt = iv('combined');
      derived.push('totalDebt:combined');
    } else if (currentPart !== null) {
      bal.totalDebt = currentPart;
      derived.push('totalDebt:current-only');
    } else if (bal.totalAssets !== null && !debtTaggedSince(addDays(end, -730))) {
      // No debt concept at all in the last two years of filings (e.g. Arista, Palantir):
      // the company reports no borrowings, so count debt as zero instead of "unknown".
      bal.totalDebt = 0;
      derived.push('totalDebt:none-reported');
    }
    if (bal.totalLiabilities === null && bal.totalAssets !== null && bal.shareholdersEquity !== null) {
      bal.totalLiabilities = bal.totalAssets - bal.shareholdersEquity;
      derived.push('totalLiabilities');
    }
    return { bal, restated };
  };

  const label = (end: string, fallbackFp: FiscalPeriod): { fy: number | null; fp: FiscalPeriod | null; filed: string | null; form: string | null } => {
    for (const a of anchors) {
      for (const [k, meta] of a.firstSeen) {
        if (k.endsWith(`|${end}`)) {
          const fp = (meta.fp && ['Q1', 'Q2', 'Q3', 'Q4', 'FY'].includes(meta.fp) ? meta.fp : fallbackFp) as FiscalPeriod;
          return { fy: meta.fy, fp, filed: meta.filed, form: meta.form };
        }
      }
    }
    return { fy: null, fp: fallbackFp, filed: null, form: null };
  };

  const periods: FinancialPeriod[] = [];

  // ---- 3. Fiscal years
  for (const r of [...fyRanges.values()].sort((a, b) => a.end.localeCompare(b.end))) {
    const income = emptyIncome();
    const cashFlow = emptyCashFlow();
    const derived: string[] = [];
    let restated = false;
    let accn: string | null = null;
    for (const k of Object.keys(INCOME) as (keyof IncomeStatement)[]) {
      const v = durationValue(incomeR[k], r.start, r.end);
      if (v) {
        income[k] = v.val;
        restated ||= v.restated;
        accn ??= v.accn;
      }
    }
    for (const k of Object.keys(CASH) as (keyof CashFlowStatement)[]) {
      const v = durationValue(cashR[k], r.start, r.end);
      if (v) {
        cashFlow[k] = v.val;
        restated ||= v.restated;
      }
    }
    deriveGross(income, derived);
    const { bal, restated: br } = fillBalance(r.end, derived);
    const lb = label(r.end, 'FY');
    periods.push({
      periodType: 'FY',
      fiscalYear: lb.fy,
      fiscalPeriod: 'FY',
      periodStart: r.start,
      periodEnd: r.end,
      filedAt: lb.filed,
      form: lb.form,
      accession: accn,
      currency,
      provider,
      restated: restated || br,
      derivedFields: derived,
      income,
      balance: bal,
      cashFlow,
    });
  }

  // ---- 4. Quarters
  for (const q of qSlots.sort((a, b) => a.end.localeCompare(b.end))) {
    const income = emptyIncome();
    const cashFlow = emptyCashFlow();
    const derived: string[] = [];
    let restated = false;
    let accn: string | null = null;
    for (const k of Object.keys(INCOME) as (keyof IncomeStatement)[]) {
      const c = quarterValue(incomeR[k], INCOME[k], q);
      income[k] = c.val;
      if (c.derived) derived.push(`income.${k}`);
      restated ||= c.restated;
      accn ??= c.accn;
    }
    for (const k of Object.keys(CASH) as (keyof CashFlowStatement)[]) {
      const c = quarterValue(cashR[k], CASH[k], q);
      cashFlow[k] = c.val;
      if (c.derived) derived.push(`cashFlow.${k}`);
      restated ||= c.restated;
    }
    deriveGross(income, derived);
    const { bal, restated: br } = fillBalance(q.end, derived);
    const isLast = fyRanges.has(q.end);
    const lb = label(q.end, (`Q${q.index}` as FiscalPeriod));
    periods.push({
      periodType: 'Q',
      fiscalYear: lb.fy,
      fiscalPeriod: isLast ? 'Q4' : ((lb.fp === 'FY' ? `Q${q.index}` : lb.fp) as FiscalPeriod),
      periodStart: q.start,
      periodEnd: q.end,
      filedAt: lb.filed,
      form: lb.form,
      accession: accn,
      currency,
      provider,
      restated: restated || br,
      derivedFields: derived,
      income,
      balance: bal,
      cashFlow,
    });
  }

  return { cik: data.cik, entityName: data.entityName, taxonomy, currency, periods, conceptsUsed, sharesOutstandingDei: dei(data), warnings };
}

function deriveGross(income: IncomeStatement, derived: string[]) {
  if (income.grossProfit === null && income.revenue !== null && income.costOfRevenue !== null) {
    income.grossProfit = income.revenue - income.costOfRevenue;
    derived.push('income.grossProfit');
  }
}

function dei(data: SecCompanyFacts): { value: number; asOf: string } | null {
  const facts = data.facts['dei']?.['EntityCommonStockSharesOutstanding']?.units['shares'];
  if (!facts?.length) return null;
  // Multiple share classes are reported as separate facts with the same date; sum the latest date.
  const latestEnd = facts.reduce((m, f) => (f.end > m ? f.end : m), '');
  const latestFiled = facts.filter((f) => f.end === latestEnd).reduce((m, f) => (f.filed > m ? f.filed : m), '');
  const rows = facts.filter((f) => f.end === latestEnd && f.filed === latestFiled);
  const uniq = new Map(rows.map((r) => [`${r.accn}|${r.val}|${r.frame ?? ''}`, r.val]));
  return { value: [...uniq.values()].reduce((a, b) => a + b, 0), asOf: latestEnd };
}
