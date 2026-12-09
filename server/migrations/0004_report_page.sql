-- App page a report was sent from (code-chosen id like "caseload"); null for older clients.
ALTER TABLE reports ADD COLUMN page TEXT;

CREATE INDEX reports_page ON reports (page) WHERE page IS NOT NULL;
