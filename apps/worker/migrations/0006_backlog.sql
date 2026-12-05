-- Backlog (Remaining Performance Obligations from SEC) and its year-over-year growth in the screener.
-- ADD COLUMN only changes the schema: it writes no rows, so it does not count against the D1 daily write limit.
ALTER TABLE balance_sheets ADD COLUMN remaining_performance_obligation REAL;
ALTER TABLE screener_rows ADD COLUMN rpo_growth_yoy REAL;
