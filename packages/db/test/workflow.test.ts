import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WorkflowService } from '@ai-engineering-os/orchestration';
import {
  WorkflowError,
  type Actor,
  type GuardFacts,
  type TransitionRequest,
} from '@ai-engineering-os/domain';
import { createWorkflowStore } from '../src/index.js';
import { closeFixtures, migratedFixture, fixtureScope, seed } from './helpers.js';

afterEach(closeFixtures);
const owner: Actor = { id: 'owner', role: 'OWNER' },
  lead: Actor = { id: 'lead', role: 'LEAD' },
  system: Actor = { id: 'system', role: 'SYSTEM' },
  worker: Actor = { id: 'worker', role: 'WORKER' };
const fullFacts: GuardFacts = {
  planValidated: true,
  dependenciesSatisfied: true,
  verificationPassed: true,
  leadReviewPassed: true,
  evidenceMode: 'simulated',
  safeToStop: true,
  safeToRetry: true,
  failureConfirmed: true,
};
function setup(facts: GuardFacts = fullFacts) {
  const fixture = migratedFixture();
  seed(fixture.database);
  fixture.database.exec("UPDATE runs SET status='RUNNING' WHERE id='r1'");
  let clock = Date.parse('2026-12-01T00:00:00Z'),
    counter = 0;
  const store = createWorkflowStore(fixture.scope);
  const service = new WorkflowService({
    store,
    now: () => clock,
    newId: () => `event-${++counter}`,
    guards: { inspect: () => facts },
  });
  const command = (
    action: string,
    expectedVersion: number,
    extra: Partial<TransitionRequest> = {},
  ): TransitionRequest => ({
    action,
    expectedVersion,
    requestId: `request-${++counter}`,
    reason: 'fixture reason',
    ...extra,
  });
  const task = (
    action: string,
    version: number,
    actor: Actor,
    extra: Partial<TransitionRequest> = {},
  ) => service.applyTask('r1', 't1', command(action, version, extra), actor);
  const running = () => {
    task('queue', 0, lead);
    task('claim', 1, system, { assigneeId: 'worker', leaseMs: 10000 });
    task('start', 2, worker);
  };
  return {
    ...fixture,
    store,
    service,
    command,
    task,
    running,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}
function expectCode(operation: () => unknown, code: string) {
  try {
    operation();
    throw new Error('Expected a workflow rejection.');
  } catch (error) {
    expect(error).toBeInstanceOf(WorkflowError);
    if (!(error instanceof WorkflowError)) throw error;
    expect(error.code).toBe(code);
  }
}

describe('real SQLite state and event transactions', () => {
  it('returns a rejected verification to execution through an explicit Run rework action', () => {
    const f = setup();
    f.running();
    f.task('submit', 3, worker);
    f.service.applyRun('r1', f.command('verify', 0), system);
    f.task('verify', 4, system);
    f.task('rework', 5, lead);
    const rejected = f.service.read('r1');
    expectCode(
      () => f.service.applyRun('r1', f.command('review', 1), system),
      'PRECONDITION_FAILED',
    );
    expect(f.service.read('r1')).toEqual(rejected);
    f.service.applyRun('r1', f.command('rework', 1), lead);
    f.task('retry', 6, lead);
    f.task('claim', 7, system, { assigneeId: 'worker', leaseMs: 10000 });
    f.task('start', 8, worker);
    f.task('submit', 9, worker);
    f.task('verify', 10, system);
    f.task('accept', 11, lead);
    f.service.applyRun('r1', f.command('verify', 2), system);
    f.service.applyRun('r1', f.command('review', 3), system);
    f.service.applyRun('r1', f.command('complete', 4), lead);
    expect(f.service.read('r1').run).toMatchObject({ status: 'COMPLETED', version: 5 });
    expect(f.service.read('r1').tasks[0]).toMatchObject({
      status: 'ACCEPTED',
      retryCount: 1,
      version: 12,
    });
  });
  it('runs an explicitly simulated fixture through Task and Run acceptance, then reconnects', () => {
    const f = setup();
    f.running();
    f.task('submit', 3, worker);
    f.task('verify', 4, system);
    f.task('accept', 5, lead);
    f.service.applyRun('r1', f.command('verify', 0), system);
    f.service.applyRun('r1', f.command('review', 1), system);
    f.service.applyRun('r1', f.command('complete', 2), lead);
    const view = f.service.read('r1');
    expect(view.run.status).toBe('COMPLETED');
    expect(view.run.version).toBe(3);
    expect(view.tasks[0]?.version).toBe(6);
    expect(view.events.map((event) => event.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(view.events.every((event) => event.payload.evidenceMode === 'simulated')).toBe(true);
    f.database.close();
    expect(createWorkflowStore(f.scope).read('r1', 0, 100)).toEqual(view);
    expect(f.service.read('r1', 2, 2).events.map((event) => event.seq)).toEqual([3, 4]);
  });
  it('replays only an identical request and rejects changed actor or command identity', () => {
    const f = setup();
    const command = f.command('queue', 0);
    const first = f.service.applyTask('r1', 't1', command, lead);
    expect(f.service.applyTask('r1', 't1', command, lead)).toEqual({ ...first, replayed: true });
    const before = f.service.read('r1');
    expectCode(
      () => f.service.applyTask('r1', 't1', { ...command, action: 'claim' }, lead),
      'REQUEST_CONFLICT',
    );
    expectCode(() => f.service.applyTask('r1', 't1', command, owner), 'REQUEST_CONFLICT');
    expect(f.service.read('r1')).toEqual(before);
  });
  it.each([
    ['invalid edge', (f: ReturnType<typeof setup>) => f.task('submit', 0, worker)],
    ['stale version', (f: ReturnType<typeof setup>) => f.task('queue', 9, lead)],
    ['Worker management', (f: ReturnType<typeof setup>) => f.task('queue', 0, worker)],
    [
      'missing Task',
      (f: ReturnType<typeof setup>) =>
        f.service.applyTask('r1', 'absent', f.command('queue', 0), lead),
    ],
    [
      'cross Run Task',
      (f: ReturnType<typeof setup>) => f.service.applyTask('r2', 't1', f.command('queue', 0), lead),
    ],
  ] as const)('keeps snapshot and events unchanged after %s', (_name, operation) => {
    const f = setup();
    const before = f.service.read('r1');
    expect(() => operation(f)).toThrow(WorkflowError);
    expect(f.service.read('r1')).toEqual(before);
  });
  it('rolls back a snapshot update if event insertion fails', () => {
    const f = setup();
    const before = f.service.read('r1');
    f.database.exec(
      "CREATE TRIGGER injected_event_failure BEFORE INSERT ON workflow_events BEGIN SELECT RAISE(ABORT,'injected failure'); END;",
    );
    expectCode(() => f.task('queue', 0, lead), 'STORAGE_UNAVAILABLE');
    expect(f.service.read('r1')).toEqual(before);
  });
  it('retains CAS checks even inside the serialized repository transaction', () => {
    const f = setup();
    const before = f.service.read('r1');
    expectCode(
      () =>
        f.store.transact('r1', (tx) => {
          const run = tx.snapshot().run;
          tx.updateRun(
            { ...run, version: 99 },
            { ...run, status: 'PAUSED', version: 100 },
            new Date().toISOString(),
          );
        }),
      'VERSION_CONFLICT',
    );
    expect(f.service.read('r1')).toEqual(before);
  });
  it('refuses asynchronous transaction callbacks and rolls back their synchronous writes', () => {
    const f = setup();
    const before = f.service.read('r1');
    expectCode(
      () =>
        f.store.transact('r1', (tx) => {
          const run = tx.snapshot().run;
          tx.updateRun(run, { ...run, status: 'PAUSED', version: 1 }, new Date().toISOString());
          return Promise.resolve('invalid callback');
        }),
      'INVALID_COMMAND',
    );
    expect(f.service.read('r1')).toEqual(before);
  });
  it('defaults to rejecting acceptance when trusted evidence is missing', () => {
    const f = setup({});
    f.database.exec("UPDATE tasks SET status='VERIFYING' WHERE id='t1'");
    const before = f.service.read('r1');
    expectCode(() => f.task('accept', 0, lead), 'PRECONDITION_FAILED');
    expect(f.service.read('r1')).toEqual(before);
  });
  it('persists safe pause state and blocks child work until recovery is confirmed', () => {
    const f = setup();
    f.service.applyRun('r1', f.command('pause', 0), owner);
    expect(f.service.read('r1').run).toMatchObject({
      status: 'PAUSED',
      resumeStatus: 'RUNNING',
      version: 1,
    });
    const before = f.service.read('r1');
    expect(() => f.task('queue', 0, lead)).toThrow();
    expect(f.service.read('r1')).toEqual(before);
    f.service.applyRun('r1', f.command('resume', 1), owner);
    expect(f.service.read('r1').run).toMatchObject({
      status: 'RUNNING',
      resumeStatus: null,
      version: 2,
    });
  });
  it('records cancellation before stopping and refuses to claim completion while Tasks are active', () => {
    const f = setup();
    f.running();
    const request = f.command('request_cancel', 0);
    f.service.applyRun('r1', request, owner);
    const before = f.service.read('r1');
    expect(before.run).toMatchObject({ status: 'RUNNING', cancellationRequested: true });
    expectCode(
      () => f.service.applyRun('r1', f.command('cancel', 1), system),
      'PRECONDITION_FAILED',
    );
    expect(() => f.task('submit', 3, worker)).toThrow();
    expect(f.service.read('r1')).toEqual(before);
    f.task('cancel', 3, system);
    f.service.applyRun('r1', f.command('cancel', 1), system);
    expect(f.service.read('r1').run.status).toBe('CANCELLED');
    expect(f.service.applyRun('r1', request, owner).replayed).toBe(true);
  });
  it('rejects expired leases and recovers only confirmed unused claims', () => {
    const f = setup();
    f.task('queue', 0, lead);
    f.task('claim', 1, system, { assigneeId: 'worker', leaseMs: 1000 });
    f.advance(1000);
    const before = f.service.read('r1');
    expectCode(() => f.task('start', 2, worker), 'PRECONDITION_FAILED');
    expect(f.service.read('r1')).toEqual(before);
    f.task('recover', 2, system);
    expect(f.service.read('r1').tasks[0]).toMatchObject({
      status: 'QUEUED',
      assigneeId: null,
      leaseExpiresAt: null,
    });
  });
  it('blocks expired active execution instead of replaying unknown side effects', () => {
    const f = setup();
    f.running();
    f.advance(10000);
    f.task('recover', 3, system);
    expect(f.service.read('r1').tasks[0]?.status).toBe('BLOCKED');
  });
  it('binds approval resume to the saved event, digest, Run, lease and expiry', () => {
    const f = setup();
    f.running();
    const digest = 'a'.repeat(64);
    f.database
      .prepare(
        'INSERT INTO approvals(id,run_id,action,action_digest,expires_at) VALUES (?,?,?,?,?)',
      )
      .run('approval', 'r1', 'fixture', digest, '2030-01-01T00:00:00Z');
    f.task('wait_approval', 3, worker, { approval: { id: 'approval', digest } });
    const before = f.service.read('r1');
    expectCode(() => f.task('resume', 4, worker), 'PRECONDITION_FAILED');
    expect(f.service.read('r1')).toEqual(before);
    f.database.exec(
      "UPDATE approvals SET decision='allow',decided_by='owner',decided_at='2026-12-01T00:00:00Z'",
    );
    f.task('resume', 4, worker);
    expect(f.service.read('r1').tasks[0]?.status).toBe('RUNNING');
    expectCode(
      () => f.task('wait_approval', 5, worker, { approval: { id: 'approval', digest } }),
      'PRECONDITION_FAILED',
    );
  });
  it('rejects forged or expired approval bindings without partial changes', () => {
    const f = setup();
    f.running();
    const digest = 'a'.repeat(64);
    f.database
      .prepare(
        'INSERT INTO approvals(id,run_id,action,action_digest,expires_at) VALUES (?,?,?,?,?)',
      )
      .run('approval', 'r2', 'fixture', digest, '2030-01-01T00:00:00Z');
    const before = f.service.read('r1');
    expectCode(
      () => f.task('wait_approval', 3, worker, { approval: { id: 'approval', digest } }),
      'PRECONDITION_FAILED',
    );
    expect(f.service.read('r1')).toEqual(before);
    f.database.exec("UPDATE approvals SET run_id='r1',expires_at='2026-12-01T00:00:00Z'");
    expectCode(
      () => f.task('wait_approval', 3, worker, { approval: { id: 'approval', digest } }),
      'PRECONDITION_FAILED',
    );
    expect(f.service.read('r1')).toEqual(before);
  });
  it('does not initialize a missing store on workflow reads', () => {
    const scope = fixtureScope();
    expectCode(() => createWorkflowStore(scope).read('r1', 0, 100), 'STORAGE_UNAVAILABLE');
    expect(existsSync(join(scope.repositoryRoot, 'data'))).toBe(false);
  });
  it.each([
    [-1, 100],
    [0, 0],
    [0, 201],
    [0, 1.5],
    [NaN, 10],
  ])('rejects pagination %j / %j before reading', (after, limit) => {
    const f = setup();
    expectCode(() => f.service.read('r1', after, limit), 'INVALID_COMMAND');
  });
});

describe('two independent Node processes against one real SQLite database', () => {
  async function claimPair(twoTasks: boolean) {
    const f = setup();
    f.database.exec("UPDATE tasks SET status='QUEUED' WHERE id='t1'");
    if (twoTasks)
      f.database.exec("INSERT INTO tasks(id,run_id,status) VALUES ('t2','r1','QUEUED')");
    const dbEntry = new URL('../dist/index.js', import.meta.url).href;
    const serviceEntry = new URL('../../orchestration/dist/index.js', import.meta.url).href;
    const code = `import {randomUUID} from 'node:crypto'; import {createWorkflowStore} from ${JSON.stringify(dbEntry)}; import {WorkflowService} from ${JSON.stringify(serviceEntry)}; const service=new WorkflowService({store:createWorkflowStore({repositoryRoot:process.argv[1]}),now:Date.now,newId:randomUUID});try{const result=service.applyTask('r1',process.argv[3],{action:'claim',expectedVersion:0,requestId:process.argv[2],assigneeId:process.argv[2],leaseMs:60000},{id:'system',role:'SYSTEM'});console.log(JSON.stringify({code:'OK',seq:result.event.seq}));}catch(error){console.log(JSON.stringify({code:error.code}));}`;
    const execute = promisify(execFile);
    const results = await Promise.all(
      [0, 1].map(async (index) => {
        const { stdout } = await execute(
          process.execPath,
          [
            '--input-type=module',
            '-e',
            code,
            f.scope.repositoryRoot,
            `worker-${index}`,
            twoTasks ? `t${index + 1}` : 't1',
          ],
          { timeout: 15000 },
        );
        const result: unknown = JSON.parse(stdout);
        if (
          typeof result !== 'object' ||
          result === null ||
          !('code' in result) ||
          typeof result.code !== 'string'
        )
          throw new Error('Invalid child result.');
        return result.code;
      }),
    );
    return { f, results };
  }
  it('permits exactly one claimant for the same Task version', async () => {
    const { f, results } = await claimPair(false);
    expect(results.sort()).toEqual(['OK', 'VERSION_CONFLICT']);
    expect(f.service.read('r1').events).toHaveLength(1);
    expect(f.service.read('r1').tasks[0]?.version).toBe(1);
  }, 20000);
  it('allocates unique consecutive Run sequence numbers for different Tasks', async () => {
    const { f, results } = await claimPair(true);
    expect(results).toEqual(['OK', 'OK']);
    expect(f.service.read('r1').events.map((event) => event.seq)).toEqual([1, 2]);
  }, 20000);
});
