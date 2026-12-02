import type { MockRunView, MockRunSummary } from '@ai-engineering-os/shared';
// Component fixtures only. Real persistence and report digests are tested against SQLite separately.
export function mockView(
  id = 'run-one',
  status: MockRunView['run']['status'] = 'RUNNING',
): MockRunView {
  const complete = status === 'COMPLETED';
  const at = '2026-12-01T00:00:00Z';
  const check = {
    simulated: true,
    result: 'pass',
    taskVersion: 5,
    commandsExecuted: [],
    exitCode: null,
  } as const;
  const report = complete
    ? ({
        id: `artifact-${id}`,
        sha256: 'a'.repeat(64),
        storage: 'sqlite-inline',
        relativeName: `mock-reports/${id}.json`,
        content: {
          simulated: true,
          runId: id,
          taskId: `task-${id}`,
          goal: `模拟目标 ${id}`,
          scenario: 'success',
          result: 'simulation_passed',
          issuedBy: { id: 'mock-lead', role: 'LEAD' },
          summary: '仅为组件测试夹具，不执行命令。',
          createdAt: at,
          commandsExecuted: [],
          commandExitCode: null,
          verificationTaskVersion: 5,
          reviewTaskVersion: 5,
        },
      } as const)
    : null;
  return {
    simulated: true,
    run: {
      id,
      projectId: 'mock-project-v1',
      status,
      version: complete ? 6 : 3,
      resumeStatus: null,
      cancellationRequested: false,
      maxRetries: 0,
    },
    tasks: [
      {
        id: `task-${id}`,
        runId: id,
        status: complete ? 'ACCEPTED' : status === 'CANCELLED' ? 'CANCELLED' : 'RUNNING',
        version: complete ? 6 : 3,
        assigneeId: complete ? null : 'mock-worker',
        leaseExpiresAt: complete ? null : '2030-01-01T00:00:00Z',
        retryCount: 0,
      },
    ],
    events: [
      {
        id: `event-${id}`,
        runId: id,
        taskId: null,
        seq: 1,
        type: 'mock.run.created',
        actor: { id: 'local-owner', role: 'OWNER' },
        aggregateVersion: 0,
        createdAt: at,
        payload: { simulated: true },
      },
    ],
    goal: `模拟目标 ${id}`,
    scenario: 'success',
    executionState: complete ? 'finished' : 'running',
    createdAt: at,
    verification: complete ? check : null,
    review: complete ? check : null,
    report,
    lastSeq: 1,
  };
}
export function summary(view: MockRunView): MockRunSummary {
  return {
    runId: view.run.id,
    goal: view.goal,
    scenario: view.scenario,
    status: view.run.status,
    executionState: view.executionState,
    createdAt: view.createdAt,
  };
}
