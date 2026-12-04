/** Queue message contract. Keep messages small (< 128 KB); large payloads go to R2. */
export type JobMessage =
  | { type: 'universe.import'; jobId: number }
  | { type: 'universe.chunk'; jobId: number; rows: Array<{ cik: string; name: string; symbol: string; exchange: string | null }> }
  | { type: 'company.fundamentals'; jobId?: number; companyId: number; cik: string }
  | { type: 'company.compute'; companyId: number }
  | { type: 'quotes.batch'; jobId?: number; items: Array<{ companyId: number; securityId: number; symbol: string }> }
  | { type: 'company.prices'; companyId: number; securityId: number; symbol: string }
  | { type: 'company.news'; companyId: number; symbol: string }
  | { type: 'company.insider'; companyId: number; symbol: string }
  | { type: 'company.crosscheck'; companyId: number; symbol: string }
  | { type: 'alerts.evaluate' }
  | { type: 'report.generate'; reportId: number };
