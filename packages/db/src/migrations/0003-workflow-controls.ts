import type { Migration } from './types.js';

export const workflowControls: Migration = Object.freeze({
  version: 3,
  name: '0003-workflow-controls',
  sql: `
ALTER TABLE runs ADD COLUMN resume_status TEXT CHECK (
  resume_status IS NULL OR resume_status IN ('PLANNING','READY','RUNNING','VERIFYING','LEAD_REVIEW')
);
ALTER TABLE runs ADD COLUMN cancellation_requested INTEGER NOT NULL DEFAULT 0
  CHECK (cancellation_requested IN (0,1));
CREATE UNIQUE INDEX idx_workflow_events_request ON workflow_events(
  run_id, json_extract(payload_json, '$.requestId')
) WHERE json_type(payload_json, '$.requestId') = 'text';
`,
});
