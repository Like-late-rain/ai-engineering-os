import { describe, expect, it } from 'vitest';
import {
  decideRun,
  decideTask,
  runStatuses,
  taskStatuses,
  runTerminal,
  taskTerminal,
  validateRequest,
  WorkflowError,
  type Actor,
  type Aggregate,
  type RunStatus,
  type TaskStatus,
  type DecisionFacts,
  type TransitionRequest,
} from '../src/index.js';

const now = Date.parse('2026-12-01T00:00:00Z');
const owner: Actor = { id: 'owner', role: 'OWNER' };
const lead: Actor = { id: 'lead', role: 'LEAD' };
const system: Actor = { id: 'system', role: 'SYSTEM' };
const worker: Actor = { id: 'worker', role: 'WORKER' };
const binding = { id: 'approval', digest: 'a'.repeat(64) };
const facts: DecisionFacts = {
  planValidated: true,
  dependenciesSatisfied: true,
  verificationPassed: true,
  leadReviewPassed: true,
  evidenceMode: 'simulated',
  safeToStop: true,
  safeToRetry: true,
  failureConfirmed: true,
  pendingApproval: false,
  binding,
  approval: { ...binding, runId: 'run', decision: 'allow', expiresAt: '2030-01-01T00:00:00Z' },
};
const request = (action: string): TransitionRequest => ({
  action,
  expectedVersion: 0,
  requestId: 'request',
  reason: 'fixture reason',
  assigneeId: 'worker',
  leaseMs: 1000,
  approval: binding,
});
function expectForbidden(operation: () => unknown) {
  let caught: unknown;
  try {
    operation();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(WorkflowError);
  if (!(caught instanceof WorkflowError)) throw new Error('Missing workflow rejection.');
  expect(caught.code).toBe('FORBIDDEN');
}
function aggregate(status: RunStatus = 'RUNNING', taskStatus: TaskStatus = 'ACCEPTED'): Aggregate {
  return {
    run: {
      id: 'run',
      projectId: 'project',
      status,
      version: 0,
      resumeStatus: 'RUNNING',
      cancellationRequested: false,
      maxRetries: 2,
    },
    tasks: [
      {
        id: 'task',
        runId: 'run',
        status: taskStatus,
        version: 0,
        assigneeId: 'worker',
        leaseExpiresAt: '2026-12-01T00:00:01Z',
        retryCount: 0,
      },
    ],
  };
}
function taskDecision(
  status: TaskStatus,
  action: string,
  actor: Actor = system,
  overrides: Partial<DecisionFacts> = {},
) {
  const state = aggregate('RUNNING', status);
  const task = state.tasks[0];
  if (!task) throw new Error('Missing fixture.');
  return decideTask(state, task, request(action), actor, { ...facts, ...overrides }, now);
}

describe('explicit Run transition whitelist', () => {
  it('does not finalize failure while child execution is still active or stop is unconfirmed', () => {
    expect(() =>
      decideRun(aggregate('RUNNING', 'RUNNING'), request('fail'), system, facts, now),
    ).toThrow();
    expect(() =>
      decideRun(aggregate(), request('fail'), system, { ...facts, safeToStop: false }, now),
    ).toThrow();
    expect(() => taskDecision('RUNNING', 'fail', system, { safeToStop: false })).toThrow();
  });
  const edges: readonly [string, readonly RunStatus[], Actor, RunStatus][] = [
    ['plan', ['CREATED'], owner, 'PLANNING'],
    ['ready', ['PLANNING'], lead, 'READY'],
    ['start', ['READY'], system, 'RUNNING'],
    ['verify', ['RUNNING'], system, 'VERIFYING'],
    ['review', ['VERIFYING'], system, 'LEAD_REVIEW'],
    ['complete', ['LEAD_REVIEW'], lead, 'COMPLETED'],
    ['rework', ['VERIFYING', 'LEAD_REVIEW'], lead, 'RUNNING'],
    ['pause', ['PLANNING', 'READY', 'RUNNING', 'VERIFYING', 'LEAD_REVIEW'], owner, 'PAUSED'],
    [
      'block',
      ['PLANNING', 'READY', 'RUNNING', 'VERIFYING', 'LEAD_REVIEW', 'WAITING_APPROVAL', 'PAUSED'],
      system,
      'BLOCKED',
    ],
    ['fail', runStatuses.filter((status) => !runTerminal(status)), system, 'FAILED'],
  ];
  for (const [action, sources, actor, to] of edges) {
    it.each(runStatuses)(`${action} from %s respects the whitelist`, (status) => {
      const operation = () =>
        decideRun(
          aggregate(status, action === 'rework' ? 'NEEDS_REWORK' : 'ACCEPTED'),
          request(action),
          actor,
          facts,
          now,
        );
      if (sources.includes(status)) {
        const after = operation();
        expect(after.status).toBe(to);
        expect(after.version).toBe(1);
      } else expect(operation).toThrow(WorkflowError);
    });
  }
  it.each(runStatuses.filter((status) => !runTerminal(status)))(
    'records cancellation without claiming %s has stopped',
    (status) => {
      const after = decideRun(aggregate(status), request('request_cancel'), owner, facts, now);
      expect(after.status).toBe(status);
      expect(after.cancellationRequested).toBe(true);
    },
  );
  it('only cancels after a persisted request, safe stop and terminal Tasks', () => {
    const state = aggregate();
    expect(() => decideRun(state, request('cancel'), system, facts, now)).toThrow();
    const requested = { ...state, run: { ...state.run, cancellationRequested: true } };
    expect(decideRun(requested, request('cancel'), system, facts, now).status).toBe('CANCELLED');
    expect(() =>
      decideRun(
        { ...requested, tasks: aggregate('RUNNING', 'RUNNING').tasks },
        request('cancel'),
        system,
        facts,
        now,
      ),
    ).toThrow();
    expect(() => decideRun(requested, request('start'), system, facts, now)).toThrow();
  });
  it('restores only the saved safe state and validates approval bindings', () => {
    expect(decideRun(aggregate('PAUSED'), request('resume'), owner, facts, now).status).toBe(
      'RUNNING',
    );
    expect(() =>
      decideRun(
        { ...aggregate('PAUSED'), run: { ...aggregate('PAUSED').run, resumeStatus: null } },
        request('resume'),
        owner,
        facts,
        now,
      ),
    ).toThrow();
    expect(
      decideRun(aggregate('WAITING_APPROVAL'), request('resume'), system, facts, now).status,
    ).toBe('RUNNING');
    expect(() =>
      decideRun(
        aggregate('WAITING_APPROVAL'),
        request('resume'),
        system,
        { ...facts, binding: null },
        now,
      ),
    ).toThrow();
  });
  it('cannot promote Worker statements to verification or completion', () => {
    expectForbidden(() =>
      decideRun(aggregate('LEAD_REVIEW'), request('complete'), worker, facts, now),
    );
    expect(() =>
      decideRun(
        aggregate('LEAD_REVIEW'),
        request('complete'),
        lead,
        { ...facts, verificationPassed: false },
        now,
      ),
    ).toThrow();
    expect(() =>
      decideRun(
        aggregate('VERIFYING'),
        request('review'),
        system,
        { ...facts, verificationPassed: false },
        now,
      ),
    ).toThrow();
  });
});

describe('explicit Task transition whitelist', () => {
  const edges: readonly [string, readonly TaskStatus[], Actor, TaskStatus][] = [
    ['queue', ['PENDING'], lead, 'QUEUED'],
    ['claim', ['QUEUED'], system, 'CLAIMED'],
    ['start', ['CLAIMED'], worker, 'RUNNING'],
    ['submit', ['RUNNING'], worker, 'SUBMITTED'],
    ['verify', ['SUBMITTED'], system, 'VERIFYING'],
    ['accept', ['VERIFYING'], lead, 'ACCEPTED'],
    ['rework', ['RUNNING', 'VERIFYING'], lead, 'NEEDS_REWORK'],
    ['retry', ['NEEDS_REWORK'], system, 'QUEUED'],
    ['unblock', ['BLOCKED'], owner, 'QUEUED'],
    ['fail', taskStatuses.filter((status) => !taskTerminal(status)), system, 'FAILED'],
  ];
  for (const [action, sources, actor, to] of edges) {
    it.each(taskStatuses)(`${action} from %s respects the whitelist`, (status) => {
      const operation = () => taskDecision(status, action, actor);
      if (sources.includes(status)) {
        expect(operation().status).toBe(to);
        expect(operation().version).toBe(1);
      } else expect(operation).toThrow(WorkflowError);
    });
  }
  it('does not accept Worker self-review even with passing test facts', () => {
    expectForbidden(() => taskDecision('VERIFYING', 'accept', worker));
    expect(() => taskDecision('VERIFYING', 'accept', lead, { leadReviewPassed: false })).toThrow();
  });
  it('requires matching live leases, including during approved resumes', () => {
    expect(() => taskDecision('CLAIMED', 'start', { id: 'other', role: 'WORKER' })).toThrow();
    const state = aggregate('RUNNING', 'CLAIMED');
    const task = state.tasks[0];
    if (!task) throw new Error('Missing fixture.');
    expect(() =>
      decideTask(
        state,
        { ...task, leaseExpiresAt: new Date(now).toISOString() },
        request('start'),
        worker,
        facts,
        now,
      ),
    ).toThrow();
  });
  it('safely recovers only confirmed expired claims and blocks unknown execution effects', () => {
    for (const status of ['CLAIMED', 'RUNNING', 'WAITING_APPROVAL'] as const) {
      const state = aggregate('RUNNING', status);
      const task = state.tasks[0];
      if (!task) throw new Error('Missing fixture.');
      const expired = { ...task, leaseExpiresAt: new Date(now - 1).toISOString() };
      expect(decideTask(state, expired, request('recover'), system, facts, now).status).toBe(
        status === 'CLAIMED' ? 'QUEUED' : 'BLOCKED',
      );
      expect(
        decideTask(
          state,
          expired,
          request('recover'),
          system,
          { ...facts, safeToRetry: false },
          now,
        ).status,
      ).toBe('BLOCKED');
    }
  });
  it.each(['PAUSED', 'BLOCKED', 'WAITING_APPROVAL'] as const)(
    'blocks new claims while parent Run is %s',
    (status) => {
      const state = aggregate(status, 'QUEUED');
      const task = state.tasks[0];
      if (!task) throw new Error('Missing fixture.');
      expect(() => decideTask(state, task, request('claim'), system, facts, now)).toThrow();
    },
  );
  it('enforces the retry budget and safe stop before rework', () => {
    const state = aggregate('RUNNING', 'NEEDS_REWORK');
    const task = state.tasks[0];
    if (!task) throw new Error('Missing fixture.');
    expect(() =>
      decideTask(state, { ...task, retryCount: 2 }, request('retry'), system, facts, now),
    ).toThrow();
    expect(() => taskDecision('RUNNING', 'rework', lead, { safeToStop: false })).toThrow();
  });
  it('blocks lease recovery when the retry budget has been exhausted', () => {
    const state = aggregate('RUNNING', 'CLAIMED');
    const task = state.tasks[0];
    if (!task) throw new Error('Missing fixture.');
    expect(
      decideTask(
        state,
        { ...task, retryCount: 2, leaseExpiresAt: new Date(now - 1).toISOString() },
        request('recover'),
        system,
        facts,
        now,
      ).status,
    ).toBe('BLOCKED');
  });
  it.each(['pending', 'deny'] as const)('rejects %s approval on resume', (decision) => {
    expect(() =>
      taskDecision('WAITING_APPROVAL', 'resume', worker, {
        approval: { ...binding, runId: 'run', decision, expiresAt: '2030-01-01T00:00:00Z' },
      }),
    ).toThrow();
  });
  it('rejects expired or mismatched approvals and permits the exact binding', () => {
    expect(taskDecision('WAITING_APPROVAL', 'resume', worker).status).toBe('RUNNING');
    for (const approval of [
      null,
      { ...binding, runId: 'other', decision: 'allow', expiresAt: '2030-01-01T00:00:00Z' } as const,
      {
        ...binding,
        runId: 'run',
        decision: 'allow',
        expiresAt: new Date(now).toISOString(),
      } as const,
    ]) {
      expect(() => taskDecision('WAITING_APPROVAL', 'resume', worker, { approval })).toThrow();
    }
  });
});

describe('command validation', () => {
  it.each([-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER])(
    'rejects unsafe version %s',
    (expectedVersion) => {
      expect(() => validateRequest({ ...request('plan'), expectedVersion }, owner)).toThrow();
    },
  );
  it.each(['../escape', '', 'a/b', 'x'.repeat(129)])(
    'rejects request identifier %j',
    (requestId) => {
      expect(() => validateRequest({ ...request('plan'), requestId }, owner)).toThrow();
    },
  );
  it.each([0, -1, 1.5, 300001])('rejects lease duration %s', (leaseMs) => {
    expect(() => validateRequest({ ...request('claim'), leaseMs }, system)).toThrow();
  });
});
