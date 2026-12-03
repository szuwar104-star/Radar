/** Parser for https://data.sec.gov/submissions/CIK##########.json */

export interface SecSubmissions {
  cik: string | number;
  name: string;
  tickers?: string[];
  exchanges?: string[];
  sic?: string;
  sicDescription?: string;
  fiscalYearEnd?: string; // "MMDD"
  stateOfIncorporation?: string;
  addresses?: { business?: { stateOrCountry?: string; stateOrCountryDescription?: string } };
  website?: string;
  filings: {
    recent: {
      accessionNumber: string[];
      filingDate: string[];
      reportDate: string[];
      form: string[];
      primaryDocument: string[];
      primaryDocDescription?: string[];
    };
  };
}

export interface ParsedFiling {
  accession: string;
  form: string;
  filedAt: string;
  reportDate: string | null;
  url: string;
  description: string | null;
}

export interface ParsedSubmissions {
  cik: string;
  name: string;
  tickers: Array<{ symbol: string; exchange: string | null }>;
  sic: string | null;
  sicDescription: string | null;
  fiscalYearEnd: string | null;
  country: string | null;
  filings: ParsedFiling[];
}

export const padCik = (cik: string | number) => String(cik).replace(/\D/g, '').padStart(10, '0');

const RELEVANT_FORMS = /^(10-K|10-Q|8-K|20-F|40-F|6-K|S-1|S-3|DEF 14A|4|SC 13D|SC 13G|424B\d)(\/A)?$/;

export function parseSubmissions(s: SecSubmissions, limit = 200): ParsedSubmissions {
  const cik = padCik(s.cik);
  const r = s.filings.recent;
  const filings: ParsedFiling[] = [];
  for (let i = 0; i < r.accessionNumber.length && filings.length < limit; i++) {
    const form = r.form[i] ?? '';
    if (!RELEVANT_FORMS.test(form)) continue;
    const accn = r.accessionNumber[i]!;
    const doc = r.primaryDocument[i] ?? '';
    filings.push({
      accession: accn,
      form,
      filedAt: r.filingDate[i] ?? '',
      reportDate: r.reportDate[i] || null,
      url: `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accn.replace(/-/g, '')}/${doc}`,
      description: r.primaryDocDescription?.[i] || null,
    });
  }
  const tickers = (s.tickers ?? []).map((t, i) => ({ symbol: t, exchange: s.exchanges?.[i] ?? null }));
  const biz = s.addresses?.business;
  // SEC uses US state codes for domestic addresses; anything else is a country description.
  const country = biz?.stateOrCountry && /^[A-Z]{2}$/.test(biz.stateOrCountry) && !biz.stateOrCountryDescription ? 'US' : (biz?.stateOrCountryDescription ?? null);
  return {
    cik,
    name: s.name,
    tickers,
    sic: s.sic ?? null,
    sicDescription: s.sicDescription ?? null,
    fiscalYearEnd: s.fiscalYearEnd ?? null,
    country,
    filings,
  };
}

/** https://www.sec.gov/files/company_tickers_exchange.json → rows */
export interface TickerExchangeFile {
  fields: string[]; // ["cik","name","ticker","exchange"]
  data: Array<Array<string | number | null>>;
}

export function parseTickerExchange(file: TickerExchangeFile): Array<{ cik: string; name: string; ticker: string; exchange: string | null }> {
  const idx = (f: string) => file.fields.indexOf(f);
  const ci = idx('cik');
  const ni = idx('name');
  const ti = idx('ticker');
  const ei = idx('exchange');
  if (ci < 0 || ni < 0 || ti < 0) throw new Error('Unexpected company_tickers_exchange.json format');
  const seen = new Set<string>();
  const out: Array<{ cik: string; name: string; ticker: string; exchange: string | null }> = [];
  for (const row of file.data) {
    const ticker = String(row[ti] ?? '').trim().toUpperCase();
    const exchange = ei >= 0 && row[ei] ? String(row[ei]) : null;
    if (!ticker) continue;
    const key = `${ticker}|${exchange ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ cik: padCik(row[ci] as number), name: String(row[ni] ?? ''), ticker, exchange });
  }
  return out;
}
