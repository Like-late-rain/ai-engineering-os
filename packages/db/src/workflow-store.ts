import {
  WorkflowError,
  isRunStatus,
  isTaskStatus,
  assertIdentifier,
  type Actor,
  type Aggregate,
  type Approval,
  type ApprovalBinding,
  type RunSnapshot,
  type TaskSnapshot,
  type WorkflowEvent,
  type WorkflowStore,
  type WorkflowTransaction,
} from '@ai-engineering-os/domain';
import type { DatabaseSync } from 'node:sqlite';
import { openConnection } from './connection.js';
import { resolveDatabaseLocation, type DatabaseScope } from './paths.js';
import { assertManagedOrEmpty, readHistory, verifySchemaObjects } from './migrate.js';
import { migrations } from './migrations/index.js';

const corrupt = (): never => {
  throw new WorkflowError('STORAGE_UNAVAILABLE', 'Stored workflow data is invalid.');
};
function text(value: unknown): string {
  if (typeof value !== 'string') return corrupt();
  return value;
}
function integer(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return corrupt();
  return value;
}
function nullableText(value: unknown): string | null {
  return value === null ? null : text(value);
}
function object(value: unknown): Record<string, unknown> {
  const parsed: unknown = JSON.parse(text(value));
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return corrupt();
  return parsed as Record<string, unknown>;
}
function actor(value: unknown): Actor {
  const parsed = object(value);
  const id = text(parsed.id);
  assertIdentifier(id);
  const role = parsed.role;
  if (role !== 'OWNER' && role !== 'LEAD' && role !== 'WORKER' && role !== 'SYSTEM')
    return corrupt();
  return { id, role };
}
function parseEvent(row: Record<string, unknown>): WorkflowEvent {
  return {
    id: text(row.id),
    runId: text(row.run_id),
    taskId: nullableText(row.task_id),
    seq: integer(row.seq),
    type: text(row.type),
    actor: actor(row.actor_json),
    aggregateVersion: integer(row.aggregate_version),
    createdAt: text(row.created_at),
    payload: object(row.payload_json),
  };
}
function snapshot(database: DatabaseSync, runId: string): Aggregate {
  const row = database.prepare('SELECT * FROM runs WHERE id = ?').get(runId);
  if (!row) throw new WorkflowError('NOT_FOUND', 'Run was not found.');
  if (
    !isRunStatus(row.status) ||
    !(row.resume_status === null || isRunStatus(row.resume_status)) ||
    ![0, 1].includes(integer(row.cancellation_requested))
  )
    return corrupt();
  const budget = object(row.budget_json);
  const maxRetries = budget.maxRetries === undefined ? 2 : integer(budget.maxRetries);
  const run: RunSnapshot = {
    id: text(row.id),
    projectId: text(row.project_id),
    status: row.status,
    version: integer(row.version),
    resumeStatus: row.resume_status,
    cancellationRequested: row.cancellation_requested === 1,
    maxRetries,
  };
  const tasks: TaskSnapshot[] = database
    .prepare('SELECT * FROM tasks WHERE run_id = ? ORDER BY created_at,id')
    .all(runId)
    .map((task) => {
      if (!isTaskStatus(task.status)) return corrupt();
      return {
        id: text(task.id),
        runId: text(task.run_id),
        status: task.status,
        version: integer(task.version),
        assigneeId: nullableText(task.assignee_id),
        leaseExpiresAt: nullableText(task.lease_expires_at),
        retryCount: integer(task.retry_count),
      };
    });
  return { run, tasks };
}
function transactionPort(database: DatabaseSync, runId: string): WorkflowTransaction {
  return {
    snapshot: () => snapshot(database, runId),
    findRequest(requestId) {
      const row = database
        .prepare(
          "SELECT * FROM workflow_events WHERE run_id=? AND json_extract(payload_json,'$.requestId')=?",
        )
        .get(runId, requestId);
      return row ? parseEvent(row) : null;
    },
    approval(id): Approval | null {
      const row = database
        .prepare('SELECT * FROM approvals WHERE id=? AND run_id=?')
        .get(id, runId);
      if (!row) return null;
      const decision = row.decision;
      if (decision !== 'pending' && decision !== 'allow' && decision !== 'deny') return corrupt();
      return {
        id: text(row.id),
        runId: text(row.run_id),
        digest: text(row.action_digest),
        decision,
        expiresAt: text(row.expires_at),
      };
    },
    hasPendingApproval: () =>
      database
        .prepare("SELECT 1 FROM approvals WHERE run_id=? AND decision='pending' LIMIT 1")
        .get(runId) !== undefined,
    waitingApproval(taskId, version): ApprovalBinding | null {
      const row = database
        .prepare(
          "SELECT payload_json FROM workflow_events WHERE run_id=? AND task_id IS ? AND aggregate_version=? AND json_extract(payload_json,'$.to')='WAITING_APPROVAL' ORDER BY seq DESC LIMIT 1",
        )
        .get(runId, taskId, version);
      if (!row) return null;
      const binding = object(row.payload_json).approval;
      if (
        typeof binding !== 'object' ||
        binding === null ||
        !('id' in binding) ||
        !('digest' in binding)
      )
        return corrupt();
      return { id: text(binding.id), digest: text(binding.digest) };
    },
    updateRun(before, after, at) {
      const result = database
        .prepare(
          'UPDATE runs SET status=?,version=?,resume_status=?,cancellation_requested=?,updated_at=? WHERE id=? AND version=? AND status=?',
        )
        .run(
          after.status,
          after.version,
          after.resumeStatus,
          after.cancellationRequested ? 1 : 0,
          at,
          runId,
          before.version,
          before.status,
        );
      if (result.changes !== 1)
        throw new WorkflowError('VERSION_CONFLICT', 'The Run version has changed.');
    },
    updateTask(before, after, at) {
      const result = database
        .prepare(
          'UPDATE tasks SET status=?,version=?,assignee_id=?,lease_expires_at=?,retry_count=?,updated_at=? WHERE id=? AND run_id=? AND version=? AND status=?',
        )
        .run(
          after.status,
          after.version,
          after.assigneeId,
          after.leaseExpiresAt,
          after.retryCount,
          at,
          before.id,
          runId,
          before.version,
          before.status,
        );
      if (result.changes !== 1)
        throw new WorkflowError('VERSION_CONFLICT', 'The Task version has changed.');
    },
    appendEvent(event) {
      const seq = integer(
        database
          .prepare('SELECT coalesce(max(seq),0)+1 AS next FROM workflow_events WHERE run_id=?')
          .get(runId)?.next,
      );
      database
        .prepare(
          'INSERT INTO workflow_events(id,run_id,task_id,seq,type,actor_json,payload_json,aggregate_version,created_at) VALUES (?,?,?,?,?,?,?,?,?)',
        )
        .run(
          event.id,
          runId,
          event.taskId,
          seq,
          event.type,
          JSON.stringify(event.actor),
          JSON.stringify(event.payload),
          event.aggregateVersion,
          event.createdAt,
        );
      return { ...event, seq };
    },
  };
}

export function createWorkflowStore(scope: DatabaseScope): WorkflowStore {
  function access<T>(write: boolean, operation: (database: DatabaseSync) => T): T {
    let database: DatabaseSync | undefined;
    try {
      const location = resolveDatabaseLocation(scope);
      if (!location.exists)
        throw new WorkflowError(
          'STORAGE_UNAVAILABLE',
          'Initialize the managed database explicitly.',
        );
      database = openConnection(location.filename, !write);
      database.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
      assertManagedOrEmpty(database);
      const history = readHistory(database);
      if (history.length !== migrations.length)
        throw new WorkflowError('STORAGE_UNAVAILABLE', 'The workflow schema is not ready.');
      verifySchemaObjects(database, history.length);
      // All writes below are short, synchronous application operations, never Agent SQL.
      const result = operation(database);
      if (typeof result === 'object' && result !== null && 'then' in result)
        throw new WorkflowError('INVALID_COMMAND', 'Workflow transactions must be synchronous.');
      database.exec(write ? 'COMMIT' : 'ROLLBACK');
      return result;
    } catch (error) {
      if (database?.isTransaction) database.exec('ROLLBACK');
      if (error instanceof WorkflowError) throw error;
      throw new WorkflowError(
        'STORAGE_UNAVAILABLE',
        'The workflow store could not complete the operation.',
        { cause: error },
      );
    } finally {
      database?.close();
    }
  }
  return {
    transact: <T>(runId: string, operation: (tx: WorkflowTransaction) => T) =>
      access(true, (database) => operation(transactionPort(database, runId))),
    read: (runId, afterSeq, limit) =>
      access(false, (database) => ({
        ...snapshot(database, runId),
        events: database
          .prepare('SELECT * FROM workflow_events WHERE run_id=? AND seq>? ORDER BY seq LIMIT ?')
          .all(runId, afterSeq, limit)
          .map(parseEvent),
      })),
  };
}
