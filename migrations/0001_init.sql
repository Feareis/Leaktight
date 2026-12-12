-- Scans are split into small queue jobs to fit the Workers free plan
-- (50 external subrequests and 10 ms CPU per invocation). See docs/PLAN.md.

CREATE TABLE scans (
  id TEXT PRIMARY KEY,
  target TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done')),
  created_at INTEGER NOT NULL,
  finished_at INTEGER
);

-- One row per job: page, script:<url>, files, maps:<n>, tables:<n>.
-- The scan moves on when no unit is left 'queued'.
CREATE TABLE scan_units (
  scan_id TEXT NOT NULL REFERENCES scans (id) ON DELETE CASCADE,
  unit_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'done')),
  attempts INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (scan_id, unit_key)
);

-- What the scripts revealed, used once they have all been read.
-- Never data from the scanned site: only URLs, table names and public keys.
CREATE TABLE scan_facts (
  scan_id TEXT NOT NULL REFERENCES scans (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('supabase-url', 'supabase-key', 'table', 'script', 'sourcemap')),
  value TEXT NOT NULL,
  PRIMARY KEY (scan_id, kind, value)
);

CREATE TABLE scan_findings (
  scan_id TEXT NOT NULL REFERENCES scans (id) ON DELETE CASCADE,
  finding_id TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'low')),
  title TEXT NOT NULL,
  detail TEXT NOT NULL,
  fix TEXT NOT NULL,
  PRIMARY KEY (scan_id, finding_id, detail)
);

CREATE TABLE scan_errors (
  scan_id TEXT NOT NULL REFERENCES scans (id) ON DELETE CASCADE,
  message TEXT NOT NULL,
  PRIMARY KEY (scan_id, message)
);
