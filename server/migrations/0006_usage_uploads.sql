-- Receipts identify individual uploads and expire after the retry window.
CREATE TABLE usage_uploads (
  upload_id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL,
  received_at INTEGER NOT NULL
) WITHOUT ROWID;

CREATE INDEX usage_uploads_received_at ON usage_uploads (received_at);
