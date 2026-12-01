import type { Migration } from './types.js';

export const foundation: Migration = Object.freeze({
  version: 1,
  name: '0001-foundation',
  sql: `
CREATE TABLE projects (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  root_path TEXT NOT NULL CHECK (length(root_path) > 0),
  base_ref TEXT NOT NULL CHECK (length(base_ref) > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (julianday(created_at) IS NOT NULL),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (julianday(updated_at) IS NOT NULL)
) STRICT;

CREATE TABLE runs (
  id TEXT PRIMARY KEY NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id),
  goal TEXT NOT NULL CHECK (length(trim(goal)) > 0),
  status TEXT NOT NULL DEFAULT 'CREATED' CHECK (status IN ('CREATED', 'PLANNING', 'READY', 'RUNNING', 'VERIFYING', 'LEAD_REVIEW', 'COMPLETED', 'WAITING_APPROVAL', 'BLOCKED', 'PAUSED', 'FAILED', 'CANCELLED')),
  budget_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(budget_json) AND json_type(budget_json) = 'object'),
  version INTEGER NOT NULL DEFAULT 0 CHECK (version >= 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (julianday(created_at) IS NOT NULL),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (julianday(updated_at) IS NOT NULL)
) STRICT;

CREATE TABLE tasks (
  id TEXT PRIMARY KEY NOT NULL,
  run_id TEXT NOT NULL REFERENCES runs(id),
  assignee_id TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'QUEUED', 'CLAIMED', 'RUNNING', 'SUBMITTED', 'VERIFYING', 'ACCEPTED', 'NEEDS_REWORK', 'WAITING_APPROVAL', 'BLOCKED', 'FAILED', 'CANCELLED')),
  version INTEGER NOT NULL DEFAULT 0 CHECK (version >= 0),
  lease_expires_at TEXT CHECK (lease_expires_at IS NULL OR julianday(lease_expires_at) IS NOT NULL),
  retry_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (julianday(created_at) IS NOT NULL),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (julianday(updated_at) IS NOT NULL),
  UNIQUE (id, run_id)
) STRICT;

CREATE INDEX idx_tasks_run_status ON tasks(run_id, status);
CREATE INDEX idx_tasks_lease_expires_at ON tasks(lease_expires_at);

CREATE TABLE workflow_events (
  id TEXT PRIMARY KEY NOT NULL,
  run_id TEXT NOT NULL REFERENCES runs(id),
  task_id TEXT,
  seq INTEGER NOT NULL CHECK (seq >= 1),
  type TEXT NOT NULL CHECK (length(trim(type)) > 0),
  actor_json TEXT NOT NULL CHECK (json_valid(actor_json) AND json_type(actor_json) = 'object'),
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json) AND json_type(payload_json) = 'object'),
  aggregate_version INTEGER NOT NULL CHECK (aggregate_version >= 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (julianday(created_at) IS NOT NULL),
  UNIQUE (run_id, seq),
  FOREIGN KEY (task_id, run_id) REFERENCES tasks(id, run_id)
) STRICT;

CREATE INDEX idx_workflow_events_run_created_at ON workflow_events(run_id, created_at);

CREATE TABLE approvals (
  id TEXT PRIMARY KEY NOT NULL,
  run_id TEXT NOT NULL REFERENCES runs(id),
  action TEXT NOT NULL CHECK (length(trim(action)) > 0),
  action_digest TEXT NOT NULL CHECK (length(action_digest) = 64 AND action_digest NOT GLOB '*[^0-9a-f]*'),
  decision TEXT NOT NULL DEFAULT 'pending' CHECK (decision IN ('pending', 'allow', 'deny')),
  decided_by TEXT,
  decided_at TEXT CHECK (decided_at IS NULL OR julianday(decided_at) IS NOT NULL),
  expires_at TEXT NOT NULL CHECK (julianday(expires_at) IS NOT NULL),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (julianday(created_at) IS NOT NULL),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (julianday(updated_at) IS NOT NULL),
  CHECK ((decision = 'pending' AND decided_by IS NULL AND decided_at IS NULL) OR (decision IN ('allow', 'deny') AND decided_by IS NOT NULL AND length(trim(decided_by)) > 0 AND decided_at IS NOT NULL))
) STRICT;

CREATE TABLE artifacts (
  id TEXT PRIMARY KEY NOT NULL,
  run_id TEXT NOT NULL REFERENCES runs(id),
  task_id TEXT,
  kind TEXT NOT NULL CHECK (length(trim(kind)) > 0),
  path TEXT NOT NULL CHECK (
    length(path) > 0 AND instr(path, char(0)) = 0 AND instr(path, char(92)) = 0 AND instr(path, ':') = 0
    AND path NOT LIKE '/%' AND path NOT LIKE '%/' AND path NOT LIKE '%//%'
    AND path NOT IN ('.', '..') AND path NOT LIKE './%' AND path NOT LIKE '../%'
    AND path NOT LIKE '%/./%' AND path NOT LIKE '%/../%' AND path NOT LIKE '%/.' AND path NOT LIKE '%/..'
  ),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
  metadata_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(metadata_json) AND json_type(metadata_json) = 'object'),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (julianday(created_at) IS NOT NULL),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) CHECK (julianday(updated_at) IS NOT NULL),
  FOREIGN KEY (task_id, run_id) REFERENCES tasks(id, run_id)
) STRICT;
`,
});
