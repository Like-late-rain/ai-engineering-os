import { describe, expect, it } from 'vitest';
import {
  parseMockRun,
  parseMockHistory,
  parseMockEvent,
  workflowPostStatus,
  readLocalConfig,
} from '../src/index.js';

// Transport fixtures only; real report hashing is exercised in DB integration tests.
function fixture() {
  const at = '2026-12-01T00:00:00Z';
  const check = {
    simulated: true,
    result: 'pass',
    taskVersion: 5,
    commandsExecuted: [],
    exitCode: null,
  };
  return {
    simulated: true,
    goal: '模拟需求',
    scenario: 'success',
    executionState: 'finished',
    createdAt: at,
    lastSeq: 1,
    run: {
      id: 'run',
      projectId: 'mock-project-v1',
      status: 'COMPLETED',
      version: 6,
      resumeStatus: null,
      cancellationRequested: false,
      maxRetries: 0,
    },
    tasks: [
      {
        id: 'task',
        runId: 'run',
        status: 'ACCEPTED',
        version: 6,
        assigneeId: null,
        leaseExpiresAt: null,
        retryCount: 0,
      },
    ],
    events: [
      {
        id: 'event',
        runId: 'run',
        taskId: null,
        seq: 1,
        type: 'mock.run.created',
        actor: { id: 'owner', role: 'OWNER' },
        aggregateVersion: 0,
        createdAt: at,
        payload: { simulated: true },
      },
    ],
    verification: check,
    review: check,
    report: {
      id: 'artifact',
      sha256: 'a'.repeat(64),
      storage: 'sqlite-inline',
      relativeName: 'mock-reports/run.json',
      content: {
        simulated: true,
        runId: 'run',
        taskId: 'task',
        goal: '模拟需求',
        scenario: 'success',
        result: 'simulation_passed',
        issuedBy: { id: 'mock-lead', role: 'LEAD' },
        summary: '仅模拟，无命令执行',
        createdAt: at,
        commandsExecuted: [],
        commandExitCode: null,
        verificationTaskVersion: 5,
        reviewTaskVersion: 5,
      },
    },
  };
}
describe('browser-safe Mock DTO validation', () => {
  it('accepts the explicit simulated, version-bound report shape', () => {
    expect(parseMockRun(fixture())?.run.status).toBe('COMPLETED');
  });
  it.each([
    (v: ReturnType<typeof fixture>) => ({ ...v, simulated: false }),
    (v: ReturnType<typeof fixture>) => ({ ...v, report: null }),
    (v: ReturnType<typeof fixture>) => ({ ...v, run: { ...v.run, status: 'invented' } }),
    (v: ReturnType<typeof fixture>) => ({
      ...v,
      verification: { ...v.verification, taskVersion: 4 },
    }),
    (v: ReturnType<typeof fixture>) => ({ ...v, review: { ...v.review, result: 'fail' } }),
    (v: ReturnType<typeof fixture>) => ({ ...v, tasks: [{ ...v.tasks[0], runId: 'other' }] }),
    (v: ReturnType<typeof fixture>) => ({ ...v, events: [{ ...v.events[0], runId: 'other' }] }),
    (v: ReturnType<typeof fixture>) => ({ ...v, events: [v.events[0], v.events[0]] }),
    (v: ReturnType<typeof fixture>) => ({
      ...v,
      report: {
        ...v.report,
        content: { ...v.report.content, issuedBy: { id: 'worker', role: 'WORKER' } },
      },
    }),
    (v: ReturnType<typeof fixture>) => ({
      ...v,
      report: {
        ...v.report,
        content: { ...v.report.content, commandsExecuted: ['pnpm test'], commandExitCode: 0 },
      },
    }),
    (v: ReturnType<typeof fixture>) => ({
      ...v,
      report: { ...v.report, relativeName: '../escape.json' },
    }),
    (v: ReturnType<typeof fixture>) => ({ ...v, scenario: 'real-model' }),
  ])('rejects malformed or misleading success response %#', (change) => {
    expect(parseMockRun(change(fixture()))).toBeNull();
  });
  it('rejects unsafe event identity, actor, timestamp and duplicate history IDs', () => {
    const event = fixture().events[0];
    expect(parseMockEvent({ ...event, seq: -1 })).toBeNull();
    expect(parseMockEvent({ ...event, actor: { id: 'x', role: 'ADMIN' } })).toBeNull();
    expect(parseMockEvent({ ...event, createdAt: 'not-a-date' })).toBeNull();
    const row = {
      runId: 'run',
      goal: '模拟需求',
      scenario: 'success',
      status: 'COMPLETED',
      executionState: 'finished',
      createdAt: '2026-12-01T00:00:00Z',
    };
    expect(parseMockHistory([row])).toHaveLength(1);
    expect(parseMockHistory([row, row])).toBeNull();
    expect(
      parseMockHistory(Array.from({ length: 21 }, (_, i) => ({ ...row, runId: `run-${i}` }))),
    ).toBeNull();
  });
  it.each([false, true])('allows only explicit mock write routes with proxy=%s', (proxied) => {
    const config = readLocalConfig({}),
      prefix = proxied ? '/api' : '';
    for (const path of ['/mock-runs', '/mock-runs/run/cancel', '/mock-runs/run/report'])
      expect(
        workflowPostStatus(prefix + path, config.webOrigin, 'application/json', config, proxied),
      ).toBe(200);
    for (const path of ['/mock-runs/run/stream', '/mock-runs/run/tasks', '/mock-runs/../cancel'])
      expect(
        workflowPostStatus(prefix + path, config.webOrigin, 'application/json', config, proxied),
      ).toBe(405);
  });
});
