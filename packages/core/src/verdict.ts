/**
 * A simple, transparent screening verdict built on top of the four scores.
 *
 * It answers "is this worth a closer look as a purchase right now?" with one of
 * three labels and the concrete reasons behind it. Every threshold is listed in
 * VERDICT_RULES so the UI can show exactly how the label was reached. It is a
 * screening signal from historical data, not investment advice.
 */
import { isNum } from './math';
import type { Num } from './types';

export type VerdictCode = 'buy' | 'watch' | 'avoid';

export interface VerdictInputs {
  quality: Num;
  growth: Num;
  valuation: Num;
  /** Higher = MORE risk. */
  risk: Num;
  /** Share count change year over year (0.05 = +5%). */
  sharesGrowthYoY: Num;
}

export interface Verdict {
  /** null when the scores needed for a verdict are missing. */
  code: VerdictCode | null;
  label: string;
  /** Why this label: the facts that decided it, strongest first. */
  reasons: string[];
  /** What would have to change to move up a level (for watch/avoid), or what data is missing. */
  notes: string[];
}

export const VERDICT_LABEL: Record<VerdictCode, string> = { buy: 'KUPUJ', watch: 'OBSERWUJ', avoid: 'UNIKAJ' };

export const VERDICT_RULES = {
  avoid: {
    qualityBelow: 35,
    riskAtLeast: 70,
    dilutionAbove: 0.1,
    expensiveValuationBelow: 25,
    expensiveUnlessGrowthAtLeast: 60,
  },
  buy: {
    qualityAtLeast: 60,
    valuationAtLeast: 50,
    growthAtLeast: 45,
    riskBelow: 60,
    dilutionAtMost: 0.05,
  },
} as const;

export const VERDICT_DISCLAIMER =
  'Sygnał przesiewowy wyliczony z danych historycznych i bieżącej ceny według stałych reguł. To nie jest porada inwestycyjna ani prognoza kursu.';

const s = (v: number) => `${Math.round(v)}/100`;
const pct = (v: number) => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1).replace('.', ',')}%`;

export function computeVerdict(i: VerdictInputs): Verdict {
  const missing: string[] = [];
  if (!isNum(i.quality)) missing.push('ocena jakości (za mało danych finansowych)');
  if (!isNum(i.growth)) missing.push('ocena wzrostu (za mało danych finansowych)');
  if (!isNum(i.valuation)) missing.push('ocena wyceny (brak aktualnej ceny lub zysków; odśwież notowania)');
  if (missing.length) return { code: null, label: 'BRAK DANYCH', reasons: [], notes: missing.map((m) => `Brakuje: ${m}.`) };

  const q = i.quality as number;
  const g = i.growth as number;
  const v = i.valuation as number;
  const r = isNum(i.risk) ? i.risk : null;
  const d = isNum(i.sharesGrowthYoY) ? i.sharesGrowthYoY : null;
  const A = VERDICT_RULES.avoid;
  const B = VERDICT_RULES.buy;

  // 1. Red flags: any one of them means UNIKAJ.
  const red: string[] = [];
  if (q < A.qualityBelow) red.push(`Słaba jakość biznesu: ${s(q)} (próg ${A.qualityBelow}).`);
  if (r !== null && r >= A.riskAtLeast) red.push(`Wysokie ryzyko: ${s(r)} (próg ${A.riskAtLeast}).`);
  if (d !== null && d > A.dilutionAbove) red.push(`Silne rozwodnienie: liczba akcji ${pct(d)} r/r.`);
  if (v < A.expensiveValuationBelow && g < A.expensiveUnlessGrowthAtLeast) red.push(`Bardzo droga wycena (${s(v)}) bez wzrostu, który by ją uzasadniał (wzrost ${s(g)}).`);
  if (red.length) return { code: 'avoid', label: VERDICT_LABEL.avoid, reasons: red, notes: [] };

  // 2. All buy conditions met: KUPUJ.
  const good: string[] = [];
  const gaps: string[] = [];
  (q >= B.qualityAtLeast ? good : gaps).push(q >= B.qualityAtLeast ? `Dobra jakość biznesu: ${s(q)}.` : `Jakość ${s(q)}, potrzeba co najmniej ${B.qualityAtLeast}.`);
  (v >= B.valuationAtLeast ? good : gaps).push(v >= B.valuationAtLeast ? `Rozsądna wycena: ${s(v)}.` : `Wycena ${s(v)}, potrzeba co najmniej ${B.valuationAtLeast} (spółka jest relatywnie droga).`);
  (g >= B.growthAtLeast ? good : gaps).push(g >= B.growthAtLeast ? `Wzrost: ${s(g)}.` : `Wzrost ${s(g)}, potrzeba co najmniej ${B.growthAtLeast}.`);
  if (r === null) gaps.push('Brak oceny ryzyka (potrzebna historia cen).');
  else (r < B.riskBelow ? good : gaps).push(r < B.riskBelow ? `Umiarkowane ryzyko: ${s(r)}.` : `Ryzyko ${s(r)}, potrzeba poniżej ${B.riskBelow}.`);
  if (d !== null) (d <= B.dilutionAtMost ? good : gaps).push(d <= B.dilutionAtMost ? `Bez istotnego rozwodnienia (${pct(d)} r/r).` : `Rozwodnienie ${pct(d)} r/r, potrzeba najwyżej ${pct(B.dilutionAtMost)}.`);

  if (gaps.length === 0) return { code: 'buy', label: VERDICT_LABEL.buy, reasons: good, notes: [] };
  return { code: 'watch', label: VERDICT_LABEL.watch, reasons: good, notes: gaps };
}
