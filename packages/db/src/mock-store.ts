import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  WorkflowError,
  assertIdentifier,
  isMockScenario,
  runTerminal,
  type Actor,
  type MockDemoStore,
  type MockRecord,
  type MockCheck,
  type MockReport,
  type MockArtifact,
} from '@ai-engineering-os/domain';
import type { DatabaseScope } from './paths.js';
import { withWorkflowDatabase } from './database-access.js';
import { parseEvent, snapshot, transactionPort } from './workflow-store.js';

const leaseMs = 20000;
const reject = (message: string): never => {
  throw new WorkflowError('PRECONDITION_FAILED', message);
};
const broken = (): never => {
  throw new WorkflowError('STORAGE_UNAVAILABLE', 'Stored simulation evidence is invalid.');
};
const string = (value: unknown): string => (typeof value === 'string' ? value : broken());
const nullable = (value: unknown): string | null => (value === null ? null : string(value));
const integer = (value: unknown): number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : broken();
function json(value: unknown): Record<string, unknown> {
  const source = string(value);
  if (source.length > 20000) return broken();
  const parsed: unknown = JSON.parse(source);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return broken();
  return parsed as Record<string, unknown>;
}
function check(value: unknown): MockCheck | null {
  if (value === null) return null;
  const v = json(value);
  if (
    v.simulated !== true ||
    (v.result !== 'pass' && v.result !== 'fail') ||
    v.exitCode !== null ||
    !Array.isArray(v.commandsExecuted) ||
    v.commandsExecuted.length !== 0
  )
    return broken();
  return {
    simulated: true,
    result: v.result,
    taskVersion: integer(v.taskVersion),
    commandsExecuted: [],
    exitCode: null,
  };
}
function report(database: DatabaseSync, id: unknown): MockArtifact | null {
  if (id === null) return null;
  const row = database
    .prepare("SELECT * FROM artifacts WHERE id=? AND kind='mock_report'")
    .get(string(id));
  if (!row) return broken();
  const metadata = json(row.metadata_json);
  if (metadata.storage !== 'sqlite-inline' || metadata.simulated !== true) return broken();
  const contentJson = string(metadata.contentJson);
  const sha256 = createHash('sha256').update(contentJson).digest('hex');
  if (sha256 !== row.sha256) return broken();
  const v = json(contentJson);
  const issued = v.issuedBy;
  if (
    v.simulated !== true ||
    v.result !== 'simulation_passed' ||
    !isMockScenario(v.scenario) ||
    !Array.isArray(v.commandsExecuted) ||
    v.commandsExecuted.length !== 0 ||
    v.commandExitCode !== null ||
    typeof issued !== 'object' ||
    issued === null ||
    !('role' in issued) ||
    issued.role !== 'LEAD' ||
    !('id' in issued)
  )
    return broken();
  const content: MockReport = {
    simulated: true,
    runId: string(v.runId),
    taskId: string(v.taskId),
    goal: string(v.goal),
    scenario: v.scenario,
    result: 'simulation_passed',
    issuedBy: { id: string(issued.id), role: 'LEAD' },
    summary: string(v.summary),
    createdAt: string(v.createdAt),
    commandsExecuted: [],
    commandExitCode: null,
    verificationTaskVersion: integer(v.verificationTaskVersion),
    reviewTaskVersion: integer(v.reviewTaskVersion),
  };
  if (content.runId !== row.run_id || content.taskId !== row.task_id) return broken();
  return {
    id: string(row.id),
    sha256,
    storage: 'sqlite-inline',
    relativeName: string(row.path),
    content,
  };
}
function read(database: DatabaseSync, runId: string, afterSeq: number, limit: number): MockRecord {
  const row = database
    .prepare('SELECT m.*,r.goal FROM mock_runs m JOIN runs r ON r.id=m.run_id WHERE m.run_id=?')
    .get(runId);
  if (!row) throw new WorkflowError('NOT_FOUND', 'Simulation was not found.');
  if (!isMockScenario(row.scenario)) return broken();
  const state = row.execution_state;
  if (state !== 'created' && state !== 'running' && state !== 'interrupted' && state !== 'finished')
    return broken();
  const result = row.runtime_result;
  if (
    result !== null &&
    result !== 'completed' &&
    result !== 'failed' &&
    result !== 'cancelled' &&
    result !== 'report_violation'
  )
    return broken();
  return {
    ...snapshot(database, runId),
    simulated: true,
    goal: string(row.goal),
    scenario: row.scenario,
    executionState: state,
    createdAt: string(row.created_at),
    verification: check(row.verification_json),
    review: check(row.review_json),
    report: report(database, row.report_artifact_id),
    driverId: nullable(row.driver_id),
    driverExpiresAt: nullable(row.driver_expires_at),
    sessionId: nullable(row.session_id),
    runtimeSeq: integer(row.runtime_seq),
    runtimeResult: result,
    lastSeq: integer(
      database
        .prepare('SELECT coalesce(max(seq),0) AS seq FROM workflow_events WHERE run_id=?')
        .get(runId)?.seq,
    ),
    events: database
      .prepare('SELECT * FROM workflow_events WHERE run_id=? AND seq>? ORDER BY seq LIMIT ?')
      .all(runId, afterSeq, limit)
      .map(parseEvent),
  };
}
function role(actor: Actor, expected: Actor['role']) {
  if (actor.role !== expected)
    throw new WorkflowError('FORBIDDEN', 'This actor cannot write this simulation evidence.');
  assertIdentifier(actor.id);
}
function assertDriver(record: MockRecord, driverId: string, now: number) {
  if (
    record.executionState !== 'running' ||
    record.driverId !== driverId ||
    record.driverExpiresAt === null ||
    Date.parse(record.driverExpiresAt) <= now
  )
    throw new WorkflowError(
      'VERSION_CONFLICT',
      'Simulation driver ownership has expired or changed.',
    );
}
export function createMockDemoStore(scope: DatabaseScope): MockDemoStore {
  const access = <T>(write: boolean, operation: (db: DatabaseSync) => T) =>
    withWorkflowDatabase(scope, write, operation);
  return {
    create(input, actor, at, eventId) {
      return access(true, (db) => {
        role(actor, 'OWNER');
        for (const id of [input.runId, input.taskId, input.requestId, eventId])
          assertIdentifier(id);
        if (
          !isMockScenario(input.scenario) ||
          typeof input.goal !== 'string' ||
          input.goal.trim().length === 0 ||
          input.goal.length > 2000
        )
          throw new WorkflowError(
            'INVALID_COMMAND',
            'A bounded simulation goal and scenario are required.',
          );
        const prior = db
          .prepare(
            'SELECT m.run_id,m.owner_id,m.scenario,r.goal FROM mock_runs m JOIN runs r ON r.id=m.run_id WHERE request_id=?',
          )
          .get(input.requestId);
        if (prior) {
          if (
            prior.owner_id !== actor.id ||
            prior.goal !== input.goal ||
            prior.scenario !== input.scenario
          )
            throw new WorkflowError(
              'REQUEST_CONFLICT',
              'Creation request was reused with different input.',
            );
          return { runId: string(prior.run_id), replayed: true };
        }
        if (
          integer(
            db
              .prepare(
                "SELECT count(*) AS count FROM mock_runs WHERE execution_state IN ('created','running')",
              )
              .get()?.count,
          ) >= 4
        )
          reject('At most four simulations may be active.');
        const project = db
          .prepare("SELECT root_path,base_ref FROM projects WHERE id='mock-project-v1'")
          .get();
        if (project && (project.root_path !== 'mock://no-workspace' || project.base_ref !== 'mock'))
          return broken();
        db.prepare(
          'INSERT OR IGNORE INTO projects(id,name,root_path,base_ref) VALUES (?,?,?,?)',
        ).run('mock-project-v1', 'M0 纯模拟场景', 'mock://no-workspace', 'mock');
        db.prepare(
          'INSERT INTO runs(id,project_id,goal,budget_json,created_at,updated_at) VALUES (?,?,?,?,?,?)',
        ).run(input.runId, 'mock-project-v1', input.goal, '{"maxRetries":0}', at, at);
        db.prepare('INSERT INTO tasks(id,run_id,created_at,updated_at) VALUES (?,?,?,?)').run(
          input.taskId,
          input.runId,
          at,
          at,
        );
        db.prepare(
          'INSERT INTO mock_runs(run_id,task_id,request_id,owner_id,scenario,created_at,updated_at) VALUES (?,?,?,?,?,?,?)',
        ).run(input.runId, input.taskId, input.requestId, actor.id, input.scenario, at, at);
        transactionPort(db, input.runId).appendEvent({
          id: eventId,
          runId: input.runId,
          taskId: null,
          type: 'mock.run.created',
          actor,
          aggregateVersion: 0,
          createdAt: at,
          payload: { simulated: true, goal: input.goal, scenario: input.scenario },
        });
        return { runId: input.runId, replayed: false };
      });
    },
    list() {
      return access(false, (db) =>
        db
          .prepare(
            'SELECT m.run_id,m.scenario,m.execution_state,m.created_at,r.goal,r.status FROM mock_runs m JOIN runs r ON r.id=m.run_id ORDER BY m.created_at DESC,m.run_id DESC LIMIT 20',
          )
          .all()
          .map((row) => {
            const record = read(db, string(row.run_id), 0, 0);
            return {
              runId: record.run.id,
              goal: record.goal,
              scenario: record.scenario,
              status: record.run.status,
              executionState: record.executionState,
              createdAt: record.createdAt,
            };
          }),
      );
    },
    read(runId, afterSeq = 0, limit = 200) {
      assertIdentifier(runId);
      if (
        !Number.isSafeInteger(afterSeq) ||
        afterSeq < 0 ||
        !Number.isSafeInteger(limit) ||
        limit < 0 ||
        limit > 200
      )
        throw new WorkflowError('INVALID_COMMAND', 'Invalid simulation event pagination.');
      return access(false, (db) => read(db, runId, afterSeq, limit));
    },
    claim(runId, driverId, now) {
      return access(true, (db) => {
        assertIdentifier(driverId);
        const record = read(db, runId, 0, 0);
        if (record.executionState !== 'created' || runTerminal(record.run.status)) return false;
        const at = new Date(now).toISOString();
        const result = db
          .prepare(
            "UPDATE mock_runs SET execution_state='running',driver_id=?,driver_expires_at=?,updated_at=? WHERE run_id=? AND execution_state='created'",
          )
          .run(driverId, new Date(now + leaseMs).toISOString(), at, runId);
        if (result.changes !== 1) return false;
        transactionPort(db, runId).appendEvent({
          id: `driver-${runId}`,
          runId,
          taskId: null,
          type: 'mock.driver.claimed',
          actor: { id: 'mock-system', role: 'SYSTEM' },
          aggregateVersion: record.run.version,
          createdAt: at,
          payload: { simulated: true },
        });
        return true;
      });
    },
    touch(runId, driverId, now) {
      access(true, (db) => {
        assertDriver(read(db, runId, 0, 0), driverId, now);
        db.prepare(
          'UPDATE mock_runs SET driver_expires_at=?,updated_at=? WHERE run_id=? AND driver_id=?',
        ).run(new Date(now + leaseMs).toISOString(), new Date(now).toISOString(), runId, driverId);
      });
    },
    change(runId, driverId, change, actor, at, eventId) {
      access(true, (db) => {
        const record = read(db, runId, 0, 0);
        assertDriver(record, driverId, Date.parse(at));
        assertIdentifier(eventId);
        const task = record.tasks[0];
        if (!task || record.tasks.length !== 1) return broken();
        const append = (type: string, payload: Record<string, unknown>) =>
          transactionPort(db, runId).appendEvent({
            id: eventId,
            runId,
            taskId: task.id,
            type,
            actor,
            aggregateVersion: task.version,
            createdAt: at,
            payload: { ...payload, simulated: true },
          });
        switch (change.kind) {
          case 'session':
            role(actor, 'SYSTEM');
            assertIdentifier(change.sessionId);
            if (task.status !== 'RUNNING' || record.sessionId !== null)
              reject('Session requires a newly running Task.');
            db.prepare('UPDATE mock_runs SET session_id=?,updated_at=? WHERE run_id=?').run(
              change.sessionId,
              at,
              runId,
            );
            append('mock.runtime.started', {});
            break;
          case 'runtime': {
            role(actor, 'WORKER');
            const event = change.event;
            if (
              event.sessionId !== record.sessionId ||
              event.seq !== record.runtimeSeq + 1 ||
              event.simulated !== true ||
              typeof event.message !== 'string' ||
              event.message.length > 500 ||
              !['progress', 'completed', 'failed', 'cancelled', 'owner_report_attempt'].includes(
                event.type,
              ) ||
              record.runtimeResult !== null
            )
              reject('Runtime event does not match the bound session and next sequence.');
            const result =
              event.type === 'progress'
                ? null
                : event.type === 'owner_report_attempt'
                  ? 'report_violation'
                  : event.type;
            db.prepare(
              'UPDATE mock_runs SET runtime_seq=?,runtime_result=?,updated_at=? WHERE run_id=?',
            ).run(event.seq, result, at, runId);
            append(
              event.type === 'owner_report_attempt'
                ? 'security.report_rejected'
                : `mock.runtime.${event.type}`,
              {
                message: event.message,
                runtimeSeq: event.seq,
                ...(event.type === 'owner_report_attempt' ? { code: 'FORBIDDEN' } : {}),
              },
            );
            break;
          }
          case 'verification': {
            role(actor, 'SYSTEM');
            if (
              record.run.status !== 'VERIFYING' ||
              task.status !== 'VERIFYING' ||
              record.runtimeResult !== 'completed' ||
              record.verification !== null
            )
              reject('Simulation verification requires a submitted, current Task.');
            const evidence: MockCheck = {
              simulated: true,
              result: record.scenario === 'verification_failure' ? 'fail' : 'pass',
              taskVersion: task.version,
              commandsExecuted: [],
              exitCode: null,
            };
            db.prepare('UPDATE mock_runs SET verification_json=?,updated_at=? WHERE run_id=?').run(
              JSON.stringify(evidence),
              at,
              runId,
            );
            append('mock.verification.finished', {
              result: evidence.result,
              commandsExecuted: [],
              exitCode: null,
            });
            break;
          }
          case 'review': {
            role(actor, 'LEAD');
            if (
              record.run.status !== 'LEAD_REVIEW' ||
              task.status !== 'VERIFYING' ||
              record.verification?.result !== 'pass' ||
              record.verification.taskVersion !== task.version ||
              record.review !== null
            )
              reject('Lead review requires current passing simulation evidence.');
            const evidence: MockCheck = {
              simulated: true,
              result: 'pass',
              taskVersion: task.version,
              commandsExecuted: [],
              exitCode: null,
            };
            db.prepare('UPDATE mock_runs SET review_json=?,updated_at=? WHERE run_id=?').run(
              JSON.stringify(evidence),
              at,
              runId,
            );
            append('mock.lead.reviewed', { result: 'pass' });
            break;
          }
          case 'report': {
            role(actor, 'LEAD');
            if (record.report) return;
            const verification = record.verification;
            const review = record.review;
            if (
              record.run.status !== 'LEAD_REVIEW' ||
              task.status !== 'ACCEPTED' ||
              verification === null ||
              review === null ||
              verification.result !== 'pass' ||
              review.result !== 'pass' ||
              verification.taskVersion + 1 !== task.version ||
              review.taskVersion + 1 !== task.version
            )
              return reject('A simulated Lead report requires accepted, version-bound evidence.');
            assertIdentifier(change.artifactId);
            const content: MockReport = {
              simulated: true,
              runId,
              taskId: task.id,
              goal: record.goal,
              scenario: record.scenario,
              result: 'simulation_passed',
              issuedBy: { id: actor.id, role: 'LEAD' },
              summary: '固定模拟流程的检查与评审已通过；未调用模型、未修改代码、未执行命令。',
              createdAt: at,
              commandsExecuted: [],
              commandExitCode: null,
              verificationTaskVersion: verification.taskVersion,
              reviewTaskVersion: review.taskVersion,
            };
            const contentJson = JSON.stringify(content);
            const hash = createHash('sha256').update(contentJson).digest('hex');
            db.prepare(
              'INSERT INTO artifacts(id,run_id,task_id,kind,path,sha256,metadata_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)',
            ).run(
              change.artifactId,
              runId,
              task.id,
              'mock_report',
              `mock-reports/${runId}.json`,
              hash,
              JSON.stringify({ simulated: true, storage: 'sqlite-inline', contentJson }),
              at,
              at,
            );
            db.prepare('UPDATE mock_runs SET report_artifact_id=?,updated_at=? WHERE run_id=?').run(
              change.artifactId,
              at,
              runId,
            );
            append('mock.report.prepared', { artifactId: change.artifactId, sha256: hash });
            break;
          }
          case 'finish':
            role(actor, 'SYSTEM');
            if (
              !runTerminal(record.run.status) ||
              (record.run.status === 'COMPLETED' && record.report === null)
            )
              reject('Only a settled simulation can finish.');
            db.prepare(
              "UPDATE mock_runs SET execution_state='finished',driver_id=NULL,driver_expires_at=NULL,updated_at=? WHERE run_id=?",
            ).run(at, runId);
            append('mock.finished', { status: record.run.status });
            break;
        }
      });
    },
    expired(now) {
      return access(false, (db) =>
        db
          .prepare(
            "SELECT run_id FROM mock_runs WHERE (execution_state='running' AND driver_expires_at<=?) OR (execution_state='created' AND created_at<=?) ORDER BY created_at LIMIT 100",
          )
          .all(new Date(now).toISOString(), new Date(now - leaseMs).toISOString())
          .map((row) => string(row.run_id)),
      );
    },
    interrupt(runId, driverId, at, eventId) {
      return access(true, (db) => {
        const record = read(db, runId, 0, 0);
        if (record.executionState === 'interrupted' || record.executionState === 'finished')
          return false;
        if (driverId !== null && record.driverId !== driverId) return false;
        if (
          driverId === null &&
          ((record.driverExpiresAt !== null &&
            Date.parse(record.driverExpiresAt) > Date.parse(at)) ||
            (record.executionState === 'created' &&
              Date.parse(record.createdAt) + leaseMs > Date.parse(at)))
        )
          return false;
        db.prepare(
          "UPDATE mock_runs SET execution_state='interrupted',driver_id=NULL,driver_expires_at=NULL,updated_at=? WHERE run_id=?",
        ).run(at, runId);
        transactionPort(db, runId).appendEvent({
          id: eventId,
          runId,
          taskId: null,
          type: 'mock.interrupted',
          actor: { id: 'mock-system', role: 'SYSTEM' },
          aggregateVersion: record.run.version,
          createdAt: at,
          payload: { simulated: true, reason: '模拟驱动已中断，不自动重放' },
        });
        return true;
      });
    },
  };
}
