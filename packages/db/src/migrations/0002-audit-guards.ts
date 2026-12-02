import type { Migration } from './types.js';

export const auditGuards: Migration = Object.freeze({
  version: 2,
  name: '0002-audit-guards',
  sql: `
CREATE TRIGGER workflow_events_no_update BEFORE UPDATE ON workflow_events
BEGIN SELECT RAISE(ABORT, 'workflow_events are append-only'); END;

CREATE TRIGGER workflow_events_no_delete BEFORE DELETE ON workflow_events
BEGIN SELECT RAISE(ABORT, 'workflow_events are append-only'); END;

CREATE TRIGGER workflow_events_no_replace BEFORE INSERT ON workflow_events
WHEN EXISTS (SELECT 1 FROM workflow_events WHERE id = NEW.id OR (run_id = NEW.run_id AND seq = NEW.seq))
BEGIN SELECT RAISE(ABORT, 'workflow_events are append-only'); END;
`,
});
