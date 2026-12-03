import { isNum, piecewise } from './math';
import type { Num } from './types';

export type ScoreType = 'quality' | 'growth' | 'valuation' | 'risk' | 'composite';

export interface ScoreRule {
  /** Name of an input in the inputs map (a MetricKey or a derived input such as `evToSalesVsPeers`). */
  input: string;
  label: string;
  weight: number;
  /** (inputValue, points 0–100) knots, interpolated linearly and clamped at the ends. */
  knots: Array<[number, number]>;
}

export interface ScoreCategory {
  key: string;
  label: string;
  weight: number;
  rules: ScoreRule[];
}

export interface ScoreModel {
  id: string;
  version: number;
  scoreType: ScoreType;
  label: string;
  /** Sectors this model is meant for; empty = default model. Matching is case-insensitive substring. */
  sectors: string[];
  /** Below this share of available weight, the score is not produced at all. */
  minCoverage: number;
  /** Plain-language statement of what a high number means. */
  direction: string;
  categories: ScoreCategory[];
}

export interface RuleResult {
  input: string;
  label: string;
  value: Num;
  points: Num;
  weight: number;
}

export interface CategoryResult {
  key: string;
  label: string;
  weight: number;
  score: Num;
  coverage: number;
  rules: RuleResult[];
}

export interface ScoreResult {
  scoreType: ScoreType;
  modelId: string;
  modelVersion: number;
  /** Final 0–100 score, or null when coverage is below the model minimum. */
  value: Num;
  /** Weighted average of available rules before coverage adjustment. */
  raw: Num;
  /** Share (0–1) of total rule weight that had data. */
  coverage: number;
  confidence: 'high' | 'medium' | 'low' | 'insufficient';
  direction: string;
  categories: CategoryResult[];
  missing: string[];
  explanation: string;
}

/**
 * Score = 50 + (raw − 50) × coverage.
 *
 * Missing inputs are excluded from the weighted average (never treated as 0)
 * and the result is pulled toward the neutral midpoint in proportion to how
 * much data is missing, so incomplete data can never produce an artificially
 * extreme score in either direction.
 */
export function computeScore(model: ScoreModel, inputs: Record<string, Num>): ScoreResult {
  let totalWeight = 0;
  let availableWeight = 0;
  let weightedPoints = 0;
  const missing: string[] = [];
  const categories: CategoryResult[] = [];

  for (const cat of model.categories) {
    const catRuleWeight = cat.rules.reduce((s, r) => s + r.weight, 0);
    let catAvail = 0;
    let catPoints = 0;
    const rules: RuleResult[] = [];
    for (const rule of cat.rules) {
      const v = inputs[rule.input] ?? null;
      const points = isNum(v) ? piecewise(v, rule.knots) : null;
      rules.push({ input: rule.input, label: rule.label, value: isNum(v) ? v : null, points, weight: rule.weight });
      const effective = (cat.weight * rule.weight) / (catRuleWeight || 1);
      totalWeight += effective;
      if (points !== null) {
        availableWeight += effective;
        weightedPoints += effective * points;
        catAvail += rule.weight;
        catPoints += rule.weight * points;
      } else {
        missing.push(rule.input);
      }
    }
    categories.push({
      key: cat.key,
      label: cat.label,
      weight: cat.weight,
      score: catAvail > 0 ? round1(catPoints / catAvail) : null,
      coverage: catRuleWeight > 0 ? catAvail / catRuleWeight : 0,
      rules,
    });
  }

  const coverage = totalWeight > 0 ? availableWeight / totalWeight : 0;
  const raw = availableWeight > 0 ? weightedPoints / availableWeight : null;
  const enough = coverage >= model.minCoverage && raw !== null;
  const value = enough ? round1(50 + (raw - 50) * coverage) : null;
  const confidence: ScoreResult['confidence'] = !enough
    ? 'insufficient'
    : coverage >= 0.85
      ? 'high'
      : coverage >= 0.6
        ? 'medium'
        : 'low';

  const explanation = enough
    ? `${model.label}: średnia ważona ${categories.length} kategorii = ${fmt1(raw)}; ` +
      `dostępne ${Math.round(coverage * 100)}% danych wejściowych, więc wynik jest przyciągany do 50 o ` +
      `${Math.round((1 - coverage) * 100)}% → ${fmt1(value)}. ${model.direction}`
    : `Brak oceny: dostępne jest tylko ${Math.round(coverage * 100)}% wymaganych danych ` +
      `(minimum ${Math.round(model.minCoverage * 100)}%).`;

  return {
    scoreType: model.scoreType,
    modelId: model.id,
    modelVersion: model.version,
    value,
    raw: raw === null ? null : round1(raw),
    coverage: Math.round(coverage * 1000) / 1000,
    confidence,
    direction: model.direction,
    categories,
    missing,
    explanation,
  };
}

/** Pick the most specific model for a sector, falling back to the default (no sectors). */
export function selectModel(models: ScoreModel[], scoreType: ScoreType, sector: string | null): ScoreModel {
  const candidates = models.filter((m) => m.scoreType === scoreType);
  const s = (sector ?? '').toLowerCase();
  const specific = s ? candidates.find((m) => m.sectors.some((x) => s.includes(x.toLowerCase()))) : undefined;
  const fallback = candidates.find((m) => m.sectors.length === 0);
  const chosen = specific ?? fallback;
  if (!chosen) throw new Error(`Brak modelu oceny dla: ${scoreType}`);
  return chosen;
}

function fmt1(v: number | null): string {
  return v === null ? '—' : String(round1(v)).replace('.', ',');
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}
