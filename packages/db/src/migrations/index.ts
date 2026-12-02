import { foundation } from './0001-foundation.js';
import { auditGuards } from './0002-audit-guards.js';
import { workflowControls } from './0003-workflow-controls.js';
import { mockRuns } from './0004-mock-runs.js';
import type { Migration } from './types.js';

export const migrations: readonly Migration[] = Object.freeze([
  foundation,
  auditGuards,
  workflowControls,
  mockRuns,
]);
