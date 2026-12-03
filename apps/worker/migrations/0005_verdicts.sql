-- Screening verdict (KUPUJ / OBSERWUJ / UNIKAJ) per company, computed from the scores.
CREATE TABLE IF NOT EXISTS company_verdicts (
  company_id INTEGER PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  verdict TEXT,                -- buy | watch | avoid | NULL (insufficient data)
  reasons_json TEXT NOT NULL,  -- {"reasons": [...], "notes": [...]}
  computed_at TEXT NOT NULL DEFAULT (datetime('now'))
);
ALTER TABLE screener_rows ADD COLUMN verdict TEXT;
CREATE INDEX IF NOT EXISTS idx_screener_verdict ON screener_rows(verdict);
