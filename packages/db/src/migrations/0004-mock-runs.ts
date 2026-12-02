import type { Migration } from './types.js';

export const mockRuns: Migration = Object.freeze({
  version: 4,
  name: '0004-mock-runs',
  sql: `
CREATE TABLE mock_runs (
  run_id TEXT PRIMARY KEY NOT NULL REFERENCES runs(id),
  task_id TEXT NOT NULL UNIQUE,
  request_id TEXT NOT NULL UNIQUE,
  owner_id TEXT NOT NULL,
  scenario TEXT NOT NULL CHECK (scenario IN ('success','worker_failure','verification_failure','report_violation')),
  execution_state TEXT NOT NULL DEFAULT 'created' CHECK (execution_state IN ('created','running','interrupted','finished')),
  driver_id TEXT,
  driver_expires_at TEXT CHECK (driver_expires_at IS NULL OR julianday(driver_expires_at) IS NOT NULL),
  session_id TEXT,
  runtime_seq INTEGER NOT NULL DEFAULT 0 CHECK (runtime_seq >= 0),
  runtime_result TEXT CHECK (runtime_result IS NULL OR runtime_result IN ('completed','failed','cancelled','report_violation')),
  verification_json TEXT CHECK (verification_json IS NULL OR (json_valid(verification_json) AND json_type(verification_json) = 'object')),
  review_json TEXT CHECK (review_json IS NULL OR (json_valid(review_json) AND json_type(review_json) = 'object')),
  report_artifact_id TEXT REFERENCES artifacts(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (julianday(created_at) IS NOT NULL),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) CHECK (julianday(updated_at) IS NOT NULL),
  FOREIGN KEY (task_id,run_id) REFERENCES tasks(id,run_id),
  CHECK ((driver_id IS NULL AND driver_expires_at IS NULL) OR (driver_id IS NOT NULL AND driver_expires_at IS NOT NULL))
) STRICT;
CREATE INDEX idx_mock_runs_driver ON mock_runs(execution_state,driver_expires_at);
`,
});
