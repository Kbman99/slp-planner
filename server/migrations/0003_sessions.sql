-- Per-session event streams (POST /v1/session). session_id is a random id the client makes for one
-- app session and then throws away; nothing here links two sessions together. Deliberately no
-- receive timestamps, IPs or other request data. Rows with day older than 90 days are deleted by the
-- daily cron (see scheduled() in src/index.ts).
CREATE TABLE sessions (
  session_id TEXT PRIMARY KEY, -- 22 chars [A-Za-z0-9_-], random per app session
  day TEXT NOT NULL,           -- YYYY-MM-DD, client's local day when the session started
  version TEXT NOT NULL,
  platform TEXT NOT NULL,      -- win | mac | linux
  events INTEGER NOT NULL,     -- events received so far: max(seq + chunk length)
  duration INTEGER NOT NULL    -- seconds: largest t received
) WITHOUT ROWID;

CREATE INDEX sessions_day ON sessions (day);

CREATE TABLE session_events (
  session_id TEXT NOT NULL,
  seq INTEGER NOT NULL,        -- event index within the session
  key TEXT NOT NULL,           -- same key rules as usage_daily.key
  t INTEGER NOT NULL,          -- seconds since session start
  PRIMARY KEY (session_id, seq)
) WITHOUT ROWID;
