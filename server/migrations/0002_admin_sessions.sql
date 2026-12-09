-- Admin dashboard sessions. Only SHA-256(token) is stored; the token itself lives in the cookie.
CREATE TABLE admin_sessions (
  token_hash TEXT PRIMARY KEY, -- lowercase hex SHA-256 of the cookie token
  created INTEGER NOT NULL,    -- unix ms
  expires INTEGER NOT NULL,    -- unix ms, created + 7 days
  last_seen INTEGER NOT NULL   -- unix ms, refreshed at most every few minutes
) WITHOUT ROWID;
