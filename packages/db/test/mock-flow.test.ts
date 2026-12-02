import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MockAgentRuntime } from '@ai-engineering-os/agent-runtimes';
import { MockCoordinator } from '@ai-engineering-os/orchestration';
import {
  WorkflowError,
  type Actor,
  type AgentRuntimeAdapter,
  type MockScenario,
} from '@ai-engineering-os/domain';
import { createMockDemoStore, createWorkflowStore } from '../src/index.js';
import { closeFixtures, migratedFixture } from './helpers.js';

const owner: Actor = { id: 'local-owner', role: 'OWNER' },
  worker: Actor = { id: 'mock-worker', role: 'WORKER' };
const coordinators = new Set<MockCoordinator>();
afterEach(async () => {
  for (const coordinator of coordinators) await coordinator.shutdown();
  coordinators.clear();
  closeFixtures();
});
function fixture(
  options: {
    pause?: () => Promise<void>;
    runtime?: AgentRuntimeAdapter;
    runtimePause?: () => Promise<void>;
  } = {},
) {
  const db = migratedFixture();
  const store = createMockDemoStore(db.scope);
  let next = 0;
  const newId = () => `mock-${++next}`;
  const runtime =
    options.runtime ??
    new MockAgentRuntime({ newId, pause: options.runtimePause ?? (() => Promise.resolve()) });
  const coordinator = new MockCoordinator({
    store,
    workflowStore: createWorkflowStore(db.scope),
    runtime,
    now: Date.now,
    newId,
    pause: options.pause ?? (() => Promise.resolve()),
  });
  coordinators.add(coordinator);
  const create = (scenario: MockScenario = 'success', requestId: string = randomUUID()) =>
    coordinator.create({ goal: '明确模拟的搜索功能研发流程', scenario, requestId }, owner);
  return { ...db, store, runtime, coordinator, create };
}
function code(operation: () => unknown, expected: string) {
  let caught: unknown;
  try {
    operation();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(WorkflowError);
  if (!(caught instanceof WorkflowError)) throw caught;
  expect(caught.code).toBe(expected);
}
describe('persisted Mock workflow, not a real model integration', () => {
  it('completes with real persisted events, Lead-only inline content and a verified digest', async () => {
    const f = fixture();
    const { runId } = f.create();
    await f.coordinator.wait(runId);
    const view = f.coordinator.read(runId);
    expect(view.run.status).toBe('COMPLETED');
    expect(view.executionState).toBe('finished');
    expect(view.tasks[0]?.status).toBe('ACCEPTED');
    expect(view.events.map((event) => event.seq)).toEqual(
      Array.from({ length: view.lastSeq }, (_, index) => index + 1),
    );
    expect(view.report?.content).toMatchObject({
      simulated: true,
      issuedBy: { role: 'LEAD' },
      commandsExecuted: [],
      commandExitCode: null,
    });
    expect(view.report?.sha256).toBe(
      createHash('sha256').update(JSON.stringify(view.report?.content)).digest('hex'),
    );
    expect(
      f.database.prepare("SELECT count(*) AS count FROM artifacts WHERE kind='mock_report'").get()
        ?.count,
    ).toBe(1);
    f.database.close();
    expect(createMockDemoStore(f.scope).read(runId).report).toEqual(view.report);
    expect(f.coordinator.list()[0]?.runId).toBe(runId);
  });
  it.each(['worker_failure', 'verification_failure', 'report_violation'] as const)(
    'does not publish a success report for %s',
    async (scenario) => {
      const f = fixture();
      const { runId } = f.create(scenario);
      await f.coordinator.wait(runId);
      const view = f.coordinator.read(runId);
      expect(view.run.status).toBe('FAILED');
      expect(view.report).toBeNull();
      expect(view.executionState).toBe('finished');
      expect(view.events.some((event) => event.payload.action === 'complete')).toBe(false);
      code(() => f.coordinator.report(runId), 'PRECONDITION_FAILED');
      if (scenario === 'verification_failure')
        expect(view.verification).toMatchObject({
          result: 'fail',
          exitCode: null,
          commandsExecuted: [],
        });
      if (scenario === 'report_violation')
        expect(
          view.events.some(
            (event) =>
              event.type === 'security.report_rejected' && event.payload.code === 'FORBIDDEN',
          ),
        ).toBe(true);
    },
  );
  it('enforces creation idempotency without rerunning a completed workflow', async () => {
    const f = fixture();
    const first = f.create('success', 'one-request');
    await f.coordinator.wait(first.runId);
    const before = f.coordinator.read(first.runId);
    expect(f.create('success', 'one-request')).toEqual({ runId: first.runId, replayed: true });
    await f.coordinator.wait(first.runId);
    expect(f.coordinator.read(first.runId)).toEqual(before);
    code(() => f.create('worker_failure', 'one-request'), 'REQUEST_CONFLICT');
    expect(f.database.prepare('SELECT count(*) AS count FROM mock_runs').get()?.count).toBe(1);
  });
  it('rejects Worker report submission before writing evidence', async () => {
    const f = fixture();
    const { runId } = f.create();
    await f.coordinator.wait(runId);
    const before = f.coordinator.read(runId);
    code(() => f.coordinator.submitReport(runId, worker), 'FORBIDDEN');
    expect(f.coordinator.read(runId)).toEqual(before);
  });
  it('does not create half a project/Run/Task when the creation event fails', () => {
    const f = fixture();
    f.database.exec(
      "CREATE TRIGGER injected_create_failure BEFORE INSERT ON workflow_events WHEN NEW.type='mock.run.created' BEGIN SELECT RAISE(ABORT,'injected'); END;",
    );
    code(() => f.create(), 'STORAGE_UNAVAILABLE');
    for (const table of ['projects', 'runs', 'tasks', 'mock_runs', 'workflow_events'])
      expect(f.database.prepare(`SELECT count(*) AS count FROM ${table}`).get()?.count).toBe(0);
  });
  it('rolls back report and reference if its audit event cannot be saved', async () => {
    const f = fixture();
    f.database.exec(
      "CREATE TRIGGER injected_report_failure BEFORE INSERT ON workflow_events WHEN NEW.type='mock.report.prepared' BEGIN SELECT RAISE(ABORT,'injected'); END;",
    );
    const { runId } = f.create();
    await f.coordinator.wait(runId);
    expect(f.coordinator.read(runId).run.status).toBe('FAILED');
    expect(f.database.prepare('SELECT count(*) AS count FROM artifacts').get()?.count).toBe(0);
    expect(
      f.database.prepare('SELECT report_artifact_id FROM mock_runs').get()?.report_artifact_id,
    ).toBeNull();
  });
  it('detects altered inline bytes and refuses to return a previously successful report', async () => {
    const f = fixture();
    const { runId } = f.create();
    await f.coordinator.wait(runId);
    f.database.prepare('UPDATE artifacts SET metadata_json=?').run(
      JSON.stringify({
        simulated: true,
        storage: 'sqlite-inline',
        contentJson: '{"simulated":true,"changed":true}',
      }),
    );
    code(() => f.coordinator.report(runId), 'STORAGE_UNAVAILABLE');
  });
  it('records cancel intent before confirming that an unstarted simulation has stopped', async () => {
    const f = fixture({ pause: () => new Promise<void>(() => {}) });
    const { runId } = f.create();
    const view = await f.coordinator.cancel(
      runId,
      { expectedVersion: 0, requestId: 'stop-before-start' },
      owner,
    );
    expect(view.run.status).toBe('CANCELLED');
    expect(view.report).toBeNull();
    expect(view.events.some((event) => event.type === 'run.cancellation_requested')).toBe(true);
    expect(view.events.some((event) => event.type === 'mock.runtime.started')).toBe(false);
    const before = f.coordinator.read(runId);
    await f.coordinator.cancel(
      runId,
      { expectedVersion: 0, requestId: 'stop-before-start' },
      owner,
    );
    expect(f.coordinator.read(runId)).toEqual(before);
  });
  it('waits for a blocked Runtime cancellation acknowledgement before finalizing', async () => {
    const f = fixture({ runtimePause: () => new Promise<void>(() => {}) });
    const { runId } = f.create();
    await vi.waitFor(() => expect(f.store.read(runId, 0, 0).sessionId).not.toBeNull());
    const before = f.coordinator.read(runId);
    await f.coordinator.cancel(
      runId,
      { expectedVersion: before.run.version, requestId: 'stop-session' },
      owner,
    );
    const after = f.coordinator.read(runId);
    expect(after.run.status).toBe('CANCELLED');
    expect(after.events.some((event) => event.type === 'mock.runtime.cancelled')).toBe(true);
    expect(after.report).toBeNull();
  });
  it('persists graceful interruption and does not start the Runtime again on reopening', async () => {
    const f = fixture({ pause: () => new Promise<void>(() => {}) });
    const { runId } = f.create();
    await f.coordinator.shutdown();
    const saved = createMockDemoStore(f.scope).read(runId);
    expect(saved.executionState).toBe('interrupted');
    expect(saved.run.status).toBe('FAILED');
    expect(saved.report).toBeNull();
    expect(saved.events.some((event) => event.type === 'mock.interrupted')).toBe(true);
    const start = vi.spyOn(f.runtime, 'start');
    f.coordinator.recover();
    expect(start).not.toHaveBeenCalled();
  });
  it('recovers an expired driver as interrupted instead of replaying side effects', () => {
    const f = fixture();
    const now = Date.now();
    f.store.create(
      {
        runId: 'old-run',
        taskId: 'old-task',
        requestId: 'old-request',
        goal: '旧模拟',
        scenario: 'success',
      },
      owner,
      new Date(now - 60000).toISOString(),
      'old-event',
    );
    expect(f.store.claim('old-run', 'old-driver', now - 30000)).toBe(true);
    f.coordinator.recover();
    expect(f.store.read('old-run').executionState).toBe('interrupted');
    code(() => f.store.touch('old-run', 'old-driver', now), 'VERSION_CONFLICT');
    expect(f.store.read('old-run').report).toBeNull();
  });
  it.each([
    { sessionId: 'forged-session', seq: 1, simulated: true },
    { sessionId: 'bound-session', seq: 1, simulated: false },
    { sessionId: 'bound-session', seq: 2, simulated: true },
  ])(
    'prevents an untrusted Runtime frame %j from becoming a completion or report',
    async (frame) => {
      const runtime: AgentRuntimeAdapter = {
        id: 'invalid-fixture',
        probe: () =>
          Promise.resolve({ version: 'test', capabilities: ['simulated', 'events', 'cancel'] }),
        start: () => Promise.resolve({ sessionId: 'bound-session' }),
        async *events() {
          await Promise.resolve();
          yield {
            ...frame,
            type: 'completed',
            message: 'claim passed',
          };
        },
        approve: () => Promise.reject(new Error('unsupported')),
        cancel: () => Promise.resolve(),
      };
      const f = fixture({ runtime });
      const { runId } = f.create();
      await f.coordinator.wait(runId);
      const view = f.coordinator.read(runId);
      expect(view.run.status).toBe('BLOCKED');
      expect(view.report).toBeNull();
      expect(view.events.some((event) => event.type === 'mock.runtime.completed')).toBe(false);
    },
  );
  it('negotiates capabilities before starting an incompatible Runtime', async () => {
    const runtime: AgentRuntimeAdapter = new MockAgentRuntime({
      newId: randomUUID,
      pause: () => Promise.resolve(),
    });
    vi.spyOn(runtime, 'probe').mockResolvedValue({ version: 'unsupported', capabilities: [] });
    const start = vi.spyOn(runtime, 'start');
    const f = fixture({ runtime });
    const { runId } = f.create();
    await f.coordinator.wait(runId);
    expect(f.coordinator.read(runId).run.status).toBe('FAILED');
    expect(start).not.toHaveBeenCalled();
    expect(f.coordinator.read(runId).report).toBeNull();
  });
  it('cancels a pending capability probe without pretending it started execution', async () => {
    const runtime: AgentRuntimeAdapter = new MockAgentRuntime({
      newId: randomUUID,
      pause: () => Promise.resolve(),
    });
    vi.spyOn(runtime, 'probe').mockImplementation(() => new Promise(() => {}));
    const start = vi.spyOn(runtime, 'start');
    const f = fixture({ runtime });
    const { runId } = f.create();
    await f.coordinator.cancel(runId, { expectedVersion: 0, requestId: 'cancel-probe' }, owner);
    expect(f.coordinator.read(runId).run.status).toBe('CANCELLED');
    expect(start).not.toHaveBeenCalled();
  });
  it('rejects unauthorized creation and unsupported inputs without writes', () => {
    const f = fixture();
    code(
      () =>
        f.coordinator.create(
          { goal: 'goal', scenario: 'success', requestId: 'worker-create' },
          worker,
        ),
      'FORBIDDEN',
    );
    code(
      () =>
        f.coordinator.create(
          { goal: 'goal', scenario: 'real-sdk', requestId: 'bad-scenario' },
          owner,
        ),
      'INVALID_COMMAND',
    );
    expect(f.database.prepare('SELECT count(*) AS count FROM runs').get()?.count).toBe(0);
  });
  it('bounds simultaneous creation while allowing exact request replays', async () => {
    const f = fixture({ pause: () => new Promise<void>(() => {}) });
    const runs = [0, 1, 2, 3].map((index) => f.create('success', `bounded-${index}`));
    expect(f.create('success', 'bounded-0').runId).toBe(runs[0]?.runId);
    code(() => f.create('success', 'over-limit'), 'PRECONDITION_FAILED');
    expect(f.database.prepare('SELECT count(*) AS count FROM runs').get()?.count).toBe(4);
    await f.coordinator.shutdown();
  });
  it('allows only one independent process to claim the simulation driver', async () => {
    const f = fixture();
    const now = Date.now();
    f.store.create(
      {
        runId: 'race-run',
        taskId: 'race-task',
        requestId: 'race-request',
        goal: '驱动竞争',
        scenario: 'success',
      },
      owner,
      new Date(now).toISOString(),
      'race-created',
    );
    const entry = new URL('../dist/index.js', import.meta.url).href;
    const source = `import {createMockDemoStore} from ${JSON.stringify(entry)};console.log(JSON.stringify(createMockDemoStore({repositoryRoot:process.argv[1]}).claim('race-run',process.argv[2],Date.now())));`;
    const execute = promisify(execFile);
    const results = await Promise.all(
      ['driver-a', 'driver-b'].map(async (driver) => {
        const { stdout } = await execute(
          process.execPath,
          ['--input-type=module', '-e', source, f.scope.repositoryRoot, driver],
          { timeout: 10000 },
        );
        return stdout.trim();
      }),
    );
    expect(results.sort()).toEqual(['false', 'true']);
    expect(
      f.store.read('race-run').events.filter((event) => event.type === 'mock.driver.claimed'),
    ).toHaveLength(1);
  }, 15000);
});
