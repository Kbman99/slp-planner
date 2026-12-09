-- Aggregated daily usage counts. No per-install identifier exists anywhere.
-- The row with key '_install_day' counts installs that reported that day.
CREATE TABLE usage_daily (
  day TEXT NOT NULL,          -- YYYY-MM-DD as reported by the client
  key TEXT NOT NULL,
  version TEXT NOT NULL,
  platform TEXT NOT NULL,     -- win | mac | linux
  count INTEGER NOT NULL,
  PRIMARY KEY (day, key, version, platform)
) WITHOUT ROWID;

CREATE INDEX usage_daily_key_day ON usage_daily (key, day);

CREATE TABLE reports (
  id TEXT PRIMARY KEY,
  created INTEGER NOT NULL,   -- unix ms
  kind TEXT NOT NULL CHECK (kind IN ('bug', 'feedback')),
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'seen', 'done')),
  version TEXT NOT NULL,
  platform TEXT NOT NULL,
  title TEXT,
  message TEXT NOT NULL,
  expected TEXT,
  steps TEXT,
  category TEXT,
  rating INTEGER,
  contact TEXT,
  diagnostics TEXT,           -- JSON
  has_screenshot INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX reports_created ON reports (created DESC);

CREATE TABLE report_screenshots (
  id TEXT PRIMARY KEY REFERENCES reports (id) ON DELETE CASCADE,
  data BLOB NOT NULL          -- JPEG bytes
);
