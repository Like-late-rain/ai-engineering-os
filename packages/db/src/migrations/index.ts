import { foundation } from './0001-foundation.js';
import { auditGuards } from './0002-audit-guards.js';
import type { Migration } from './types.js';

export const migrations: readonly Migration[] = Object.freeze([foundation, auditGuards]);
