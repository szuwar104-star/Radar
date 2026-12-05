/** Polish display labels for codes stored in the database. */

export const SIGNAL_PL: Record<string, string> = {
  revenue_acceleration: 'przyspieszenie przychodów',
  earnings_acceleration: 'przyspieszenie zysków',
  gross_margin_expansion: 'wzrost marży brutto',
  operating_margin_expansion: 'wzrost marży operacyjnej',
  fcf_turned_positive: 'FCF dodatni',
  became_profitable: 'osiągnięcie zysku',
  high_dilution: 'duże rozwodnienie',
  capex_increase: 'wzrost capex',
  backlog_outpacing_revenue: 'backlog rośnie szybciej niż przychody',
};
export const STATUS_PL: Record<string, string> = { queued: 'w kolejce', running: 'w toku', done: 'gotowy', failed: 'błąd', cancelled: 'anulowany', partial: 'częściowo' };

/** Polish plural: 1 spółka, 2–4 spółki, 5+ spółek. */
export function plSpolki(n: number): string {
  if (n === 1) return 'spółka';
  const d = n % 10;
  const t = n % 100;
  return d >= 2 && d <= 4 && (t < 12 || t > 14) ? 'spółki' : 'spółek';
}

