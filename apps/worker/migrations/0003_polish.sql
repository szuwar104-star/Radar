-- Report language (Polish by default) and its editable setting.
ALTER TABLE ai_research_reports ADD COLUMN language TEXT NOT NULL DEFAULT 'pl';
INSERT INTO settings (key, value) VALUES ('ai.report_language', 'pl')
  ON CONFLICT(key) DO NOTHING;
