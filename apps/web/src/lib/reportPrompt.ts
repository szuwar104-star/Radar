import { FIELD_BY_KEY, VERDICT_LABEL, type ScreenerFilter, type VerdictCode } from '@equity-radar/core';
import { scaleFor } from './screener';

/** Columns fetched from /screener for the research prompt (one line per company). */
export const PROMPT_COLUMNS = [
  'symbol',
  'name',
  'verdict',
  'sector',
  'industry',
  'marketCap',
  'price',
  'priceAsOf',
  'perf3m',
  'distFrom52wHigh',
  'revenueGrowthYoY',
  'revenueCagr3y',
  'epsGrowthYoY',
  'grossMargin',
  'operatingMargin',
  'fcfMargin',
  'freeCashFlow',
  'roic',
  'netDebtToEbitda',
  'sharesGrowthYoY',
  'sbcToRevenue',
  'pe',
  'peg',
  'evToSales',
  'fcfYield',
  'qualityScore',
  'growthScore',
  'valuationScore',
  'riskScore',
  'fundamentalsAsOf',
];

/** At most this many companies go into one prompt, so Claude can verify each of them properly. */
export const PROMPT_MAX = 30;

export type PromptRow = Record<string, unknown> & { currency?: string | null };

export interface PromptInput {
  date: string;
  rows: PromptRow[];
  total: number;
  filters: ScreenerFilter[];
  presetName?: string;
  tabLabel?: string;
  search?: string;
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const dec = (v: number, d: number) => v.toFixed(d).replace('.', ',');
const pct = (v: unknown, signed = false) => (num(v) ? `${signed && v > 0 ? '+' : ''}${dec(v * 100, Math.abs(v) >= 0.1 ? 0 : 1)}%` : '—');
const ratio = (v: unknown) => (num(v) ? `${dec(v, 1)}×` : '—');
const money = (v: unknown, cur: string) => {
  if (!num(v)) return '—';
  const a = Math.abs(v);
  if (a >= 1e9) return `${dec(v / 1e9, 1)} mld ${cur}`;
  if (a >= 1e6) return `${dec(v / 1e6, 0)} mln ${cur}`;
  return `${dec(v, 0)} ${cur}`;
};
const score = (v: unknown) => (num(v) ? String(Math.round(v)) : '—');
const day = (v: unknown) => (v ? String(v).slice(0, 10) : '—');

/** Human-readable filter, in the units the user types them in (%, $M, ×). */
export function describeFilter(f: ScreenerFilter): string {
  const label = FIELD_BY_KEY.get(f.field)?.label ?? f.field;
  const ops: Record<string, string> = { gt: '>', gte: '≥', lt: '<', lte: '≤', between: 'między', in: '∈', contains: 'zawiera', eq: '=', notNull: 'ma wartość', isNull: 'brak danych' };
  const { factor, suffix } = scaleFor(f.field);
  const fmt = (v: unknown) => (typeof v === 'number' ? `${+(v / factor).toPrecision(6)}${suffix}` : Array.isArray(v) ? v.map((x) => (f.field === 'verdict' && x in VERDICT_LABEL ? VERDICT_LABEL[x as VerdictCode] : x)).join('/') : String(v ?? ''));
  const value = f.op === 'notNull' || f.op === 'isNull' ? '' : ` ${fmt(f.value)}${f.value2 !== undefined ? `–${fmt(f.value2)}` : ''}`;
  return `${label} ${ops[f.op] ?? f.op}${value}`;
}

/** One company as a compact, labelled line: everything the app knows that matters for the ranking. */
export function companyLine(r: PromptRow, i: number): string {
  const cur = r.currency || 'USD';
  const code = r.verdict as VerdictCode | null;
  const head = `${i + 1}. ${String(r.symbol)} – ${String(r.name ?? '')} | ${String(r.sector ?? '—')}${r.industry ? ` / ${String(r.industry)}` : ''} | sygnał: ${code && code in VERDICT_LABEL ? VERDICT_LABEL[code] : 'brak'}`;
  const market = `kap. ${money(r.marketCap, cur)}; cena ${num(r.price) ? `${dec(r.price, 2)} ${cur}` : '—'} (z ${day(r.priceAsOf)}); 3M ${pct(r.perf3m, true)}; od szczytu 52 tyg. ${pct(r.distFrom52wHigh, true)}`;
  const growth = `przychody r/r ${pct(r.revenueGrowthYoY, true)}, CAGR 3 l. ${pct(r.revenueCagr3y, true)}, EPS r/r ${pct(r.epsGrowthYoY, true)}`;
  const quality = `marża brutto ${pct(r.grossMargin)}, operac. ${pct(r.operatingMargin)}, FCF ${pct(r.fcfMargin)} (FCF ${money(r.freeCashFlow, cur)}); ROIC ${pct(r.roic)}`;
  const health = `dług netto/EBITDA ${ratio(r.netDebtToEbitda)}; liczba akcji r/r ${pct(r.sharesGrowthYoY, true)}; SBC/przychody ${pct(r.sbcToRevenue)}`;
  const value = `C/Z ${ratio(r.pe)}, PEG ${ratio(r.peg)}, EV/S ${ratio(r.evToSales)}, rentowność FCF ${pct(r.fcfYield)}`;
  const scores = `oceny: jakość ${score(r.qualityScore)}, wzrost ${score(r.growthScore)}, wycena ${score(r.valuationScore)}, ryzyko ${score(r.riskScore)} (fundamenty z ${day(r.fundamentalsAsOf)})`;
  return [head, `   ${market}`, `   ${growth}`, `   ${quality}`, `   ${health}`, `   ${value}`, `   ${scores}`].join('\n');
}

/**
 * A ready-to-paste research prompt in Polish: the companies the Skaner found, with the app's metrics,
 * plus instructions for Claude to fill in what the app does not have (live prices, analyst targets,
 * forward P/E, MA200, catalysts, risks) and to rank them from the lowest risk.
 */
export function buildReportPrompt(input: PromptInput): string {
  const { date, rows, total, filters, presetName, tabLabel, search } = input;
  const conditions = filters.map(describeFilter);
  const scope = [
    presetName ? `gotowy filtr „${presetName}”` : null,
    tabLabel ? `zakładka „${tabLabel}”` : null,
    search ? `wyszukiwanie „${search}”` : null,
  ].filter(Boolean);
  const truncated = total > rows.length;

  return [
    `Analiza spółek z Equity Radar – weryfikacja i ranking najmniejszego ryzyka (${date})`,
    '',
    `Poniżej ${rows.length} ${truncated ? `z ${total} ` : ''}spółek, które przeszły skaner mojej aplikacji Equity Radar${scope.length ? ` (${scope.join(', ')})` : ''}.`,
    conditions.length ? `Warunki skanera (wszystkie muszą być spełnione): ${conditions.join('; ')}.` : 'Skaner bez dodatkowych warunków.',
    truncated ? `Lista jest ucięta do ${rows.length} pierwszych pozycji według sortowania skanera.` : '',
    '',
    'CEL',
    'Zweryfikuj te spółki i wskaż te o najlepszym stosunku potencjału do ryzyka w horyzoncie 3–12 miesięcy. Fundamenty są już przefiltrowane przez aplikację; Twoim zadaniem jest uzupełnić to, czego aplikacja nie ma, i wydać ocenę.',
    '',
    'DANE Z APLIKACJI',
    'Źródło: SEC EDGAR (10-K/10-Q, dane TTM) i ceny dzienne. Mogą być nieaktualne o kilka dni lub mieć luki („—” = brak danych w aplikacji).',
    'Sygnał KUPUJ / OBSERWUJ / UNIKAJ to przesiew według stałych reguł, nie rekomendacja. Oceny 0–100; przy „ryzyko” wyżej = ryzykowniej.',
    '',
    ...rows.map(companyLine),
    '',
    'CO MASZ UZUPEŁNIĆ (aplikacja tego nie ma)',
    'Dla każdej spółki sprawdź w aktualnych źródłach:',
    '- aktualną cenę i kapitalizację (podaj datę notowania),',
    '- konsensus analityków: średnią cenę docelową, rozpiętość celów, liczbę rekomendacji kupuj/trzymaj/sprzedaj i potencjał do celu w %,',
    '- forward C/Z (na kolejne 12 miesięcy lub następny rok obrotowy) i jego porównanie z historią spółki i sektorem,',
    '- trend techniczny: położenie ceny względem MA200 i MA50,',
    '- rewizje prognoz EPS i przychodów w ostatnich 90 dniach (w górę czy w dół),',
    '- katalizatory na 3–12 miesięcy z datami: wyniki, kontrakty, premiery produktów, decyzje regulacyjne, Investor Day,',
    '- ryzyka: koncentracja klientów, zależność od jednego produktu lub kontraktu, cykliczność, regulacje, geopolityka, wysoka wycena względem wzrostu,',
    '- transakcje insiderów (Form 4) i zmiany pozycji instytucji (13F) z ostatnich 6 miesięcy,',
    '- czy dane z aplikacji są nadal aktualne; jeśli ostatni raport zmienił obraz (np. spadek marż, emisja akcji), napisz to wprost.',
    '',
    'ŹRÓDŁA',
    'Korzystaj z informacji możliwych do zweryfikowania: SEC EDGAR, komunikaty spółek i transkrypcje earnings calls, prezentacje inwestorskie, Reuters, Bloomberg, WSJ, FT, CNBC, serwisy branżowe oraz dane giełdowe i konsensusy analityków.',
    'Nie zgaduj danych. Jeżeli czegoś nie da się zweryfikować, napisz „brak potwierdzonych danych”. Przy każdej kluczowej liczbie podaj źródło i datę.',
    '',
    'ELIMINACJA',
    'Odrzuć spółkę (i napisz krótko dlaczego), jeżeli: aktualne dane zaprzeczają danym z aplikacji, są sygnały going concern, restatement lub opóźnione raporty, trwa duża emisja rozwadniająca, konsensus jest wyraźnie negatywny, cena spadła poniżej MA200 po rozczarowujących wynikach albo kluczowe ryzyko przeważa nad potencjałem.',
    '',
    'FORMAT ODPOWIEDZI',
    '1. Tabela zbiorcza wszystkich spółek: ticker, aktualna cena, cel analityków i potencjał %, forward C/Z, cena vs MA200 (nad/pod), najważniejszy katalizator, najważniejsze ryzyko, ocena ryzyka (niskie/średnie/wysokie), decyzja (KUPUJ / OBSERWUJ / ODRZUĆ).',
    '2. Ranking od najmniejszego ryzyka: maksymalnie 10 spółek, które przeszły weryfikację. Dla każdej: teza inwestycyjna w 2–3 zdaniach, katalizatory z datami, ryzyka, strefa wejścia, cel na 3–6 i 6–12 miesięcy, poziom, przy którym teza przestaje działać (stop), oraz poziom pewności (wysoki/średni/niski).',
    '3. Lista odrzuconych z jednozdaniowym powodem.',
    '4. Rekomendacja końcowa: 3 spółki, od których zacząłbyś przy ograniczonym budżecie, i dlaczego właśnie te; zaznacz, jeśli lepiej poczekać na niższą cenę lub na konkretne wydarzenie.',
    '',
    'Pisz po polsku, konkretnie i bez marketingowego języka. Oddziel fakty od własnych ocen. To analiza do mojej decyzji, nie porada inwestycyjna.',
  ]
    .filter((l, i, a) => !(l === '' && a[i - 1] === '')) // no double blank lines left by optional parts
    .join('\n');
}
