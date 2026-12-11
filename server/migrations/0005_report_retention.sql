-- When the daily cron may delete a report (unix ms), set when it is received (REPORT_RETENTION_DAYS).
-- NULL = never deleted automatically. Reports stored before this migration stay NULL on purpose: the owner
-- decides about those, and deletes them one by one from their admin page.
ALTER TABLE reports ADD COLUMN delete_after INTEGER;

CREATE INDEX reports_delete_after ON reports (delete_after) WHERE delete_after IS NOT NULL;
