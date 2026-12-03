-- Jobs created with nothing to process (e.g. a fundamentals import started before
-- the company list existed) never received a message and stayed 'queued'.
UPDATE data_import_jobs SET status = 'done', finished_at = datetime('now'), updated_at = datetime('now')
 WHERE status = 'queued' AND total = 0;
