-- Fallback storage for small JSON/text documents (AI report context and output)
-- when no R2 bucket is bound. Keys are the same paths that would be used in R2.
CREATE TABLE IF NOT EXISTS blobs (
  key TEXT PRIMARY KEY,
  body TEXT NOT NULL,
  content_type TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
