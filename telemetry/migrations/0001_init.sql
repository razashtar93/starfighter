-- Starfighter telemetry reports (payload schema v1).
-- One row per session summary. Columns mirror the allowlisted payload
-- (telemetry/schema/payload-v1.md) for cheap threshold queries;
-- payload_json keeps the exact validated report for schema evolution.
-- Deliberately absent: IP address, user-agent, name, email, location,
-- persistent device/player identifier. Retention: 90 days, deleted by
-- the Worker's daily scheduled() handler.

CREATE TABLE IF NOT EXISTS reports (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  received_at      TEXT    NOT NULL, -- ISO-8601 UTC, server clock
  game_version     TEXT    NOT NULL,
  session_id       TEXT    NOT NULL, -- random per page load, not persisted client-side
  chapter          INTEGER NOT NULL,
  zone             TEXT    NOT NULL CHECK (zone IN ('space', 'planet')),
  duration_sec     REAL    NOT NULL,
  outcome          TEXT    NOT NULL CHECK (outcome IN
                     ('playing', 'defeated', 'victory',
                      'chapter-complete', 'error', 'context-lost')),
  frame_avg        REAL    NOT NULL,
  frame_p95        REAL    NOT NULL,
  frame_p99        REAL    NOT NULL,
  frame_max        REAL    NOT NULL,
  spikes50         INTEGER NOT NULL,
  draw_calls_max   INTEGER NOT NULL,
  triangles_max    INTEGER NOT NULL,
  quality          TEXT    NOT NULL CHECK (quality IN ('low', 'auto', 'high')),
  quality_tier_max INTEGER NOT NULL,
  tier_changes     INTEGER NOT NULL,
  pixel_ratio_cap  REAL    NOT NULL,
  viewport         TEXT    NOT NULL,
  dpr              REAL    NOT NULL,
  os_family        TEXT    NOT NULL,
  browser_family   TEXT    NOT NULL,
  gpu_family       TEXT    NOT NULL,
  error_count      INTEGER NOT NULL,
  payload_json     TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reports_received_at ON reports (received_at);
CREATE INDEX IF NOT EXISTS idx_reports_version_outcome
  ON reports (game_version, outcome);
