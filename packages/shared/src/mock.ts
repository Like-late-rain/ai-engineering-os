import {
  isMockScenario,
  isRunStatus,
  isTaskStatus,
  type Actor,
  type WorkflowEvent,
  type RunSnapshot,
  type TaskSnapshot,
  type MockRunView,
  type MockRunSummary,
  type MockCheck,
  type MockArtifact,
} from '@ai-engineering-os/domain';
export type {
  MockScenario,
  MockRunView,
  MockRunSummary,
  WorkflowEvent,
} from '@ai-engineering-os/domain';
export { isMockScenario } from '@ai-engineering-os/domain';
export const mockScenarioLabels = {
  success: '正常模拟',
  worker_failure: '开发中断',
  verification_failure: '验证未通过',
  report_violation: '越权报告被拒',
} as const;
const object = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const id = (v: unknown): v is string =>
  typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(v);
const integer = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const date = (v: unknown): v is string =>
  typeof v === 'string' && v.length <= 40 && Number.isFinite(Date.parse(v));
const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 2000;
function execution(v: unknown): v is MockRunView['executionState'] {
  return v === 'created' || v === 'running' || v === 'interrupted' || v === 'finished';
}
function actor(value: unknown): Actor | null {
  const v = object(value);
  if (!v || !id(v.id)) return null;
  const role = v.role;
  if (role !== 'OWNER' && role !== 'LEAD' && role !== 'WORKER' && role !== 'SYSTEM') return null;
  return { id: v.id, role };
}
export function parseMockEvent(value: unknown): WorkflowEvent | null {
  const v = object(value);
  if (
    !v ||
    !id(v.id) ||
    !id(v.runId) ||
    !(v.taskId === null || id(v.taskId)) ||
    !integer(v.seq) ||
    v.seq < 1 ||
    !text(v.type) ||
    !integer(v.aggregateVersion) ||
    !date(v.createdAt)
  )
    return null;
  const by = actor(v.actor),
    payload = object(v.payload);
  if (!by || !payload) return null;
  return {
    id: v.id,
    runId: v.runId,
    taskId: v.taskId,
    seq: v.seq,
    type: v.type,
    actor: by,
    payload,
    aggregateVersion: v.aggregateVersion,
    createdAt: v.createdAt,
  };
}
function run(value: unknown): RunSnapshot | null {
  const v = object(value);
  if (
    !v ||
    !id(v.id) ||
    !id(v.projectId) ||
    !isRunStatus(v.status) ||
    !integer(v.version) ||
    !(v.resumeStatus === null || isRunStatus(v.resumeStatus)) ||
    typeof v.cancellationRequested !== 'boolean' ||
    !integer(v.maxRetries)
  )
    return null;
  return {
    id: v.id,
    projectId: v.projectId,
    status: v.status,
    version: v.version,
    resumeStatus: v.resumeStatus,
    cancellationRequested: v.cancellationRequested,
    maxRetries: v.maxRetries,
  };
}
function task(value: unknown): TaskSnapshot | null {
  const v = object(value);
  if (
    !v ||
    !id(v.id) ||
    !id(v.runId) ||
    !isTaskStatus(v.status) ||
    !integer(v.version) ||
    !integer(v.retryCount) ||
    !(v.assigneeId === null || id(v.assigneeId)) ||
    !(v.leaseExpiresAt === null || date(v.leaseExpiresAt))
  )
    return null;
  return {
    id: v.id,
    runId: v.runId,
    status: v.status,
    version: v.version,
    assigneeId: v.assigneeId,
    leaseExpiresAt: v.leaseExpiresAt,
    retryCount: v.retryCount,
  };
}
function check(value: unknown): MockCheck | null {
  const v = object(value);
  if (
    !v ||
    v.simulated !== true ||
    (v.result !== 'pass' && v.result !== 'fail') ||
    !integer(v.taskVersion) ||
    v.exitCode !== null ||
    !Array.isArray(v.commandsExecuted) ||
    v.commandsExecuted.length !== 0
  )
    return null;
  return {
    simulated: true,
    result: v.result,
    taskVersion: v.taskVersion,
    commandsExecuted: [],
    exitCode: null,
  };
}
function artifact(value: unknown): MockArtifact | null {
  const v = object(value);
  if (
    !v ||
    !id(v.id) ||
    typeof v.sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(v.sha256) ||
    v.storage !== 'sqlite-inline' ||
    typeof v.relativeName !== 'string' ||
    !/^mock-reports\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.json$/.test(v.relativeName)
  )
    return null;
  const content = object(v.content);
  if (
    !content ||
    content.simulated !== true ||
    !id(content.runId) ||
    !id(content.taskId) ||
    !text(content.goal) ||
    !isMockScenario(content.scenario) ||
    content.result !== 'simulation_passed' ||
    !text(content.summary) ||
    !date(content.createdAt) ||
    !integer(content.verificationTaskVersion) ||
    !integer(content.reviewTaskVersion) ||
    content.commandExitCode !== null ||
    !Array.isArray(content.commandsExecuted) ||
    content.commandsExecuted.length !== 0
  )
    return null;
  const by = actor(content.issuedBy);
  if (!by || by.role !== 'LEAD') return null;
  return {
    id: v.id,
    sha256: v.sha256,
    storage: 'sqlite-inline',
    relativeName: v.relativeName,
    content: {
      simulated: true,
      runId: content.runId,
      taskId: content.taskId,
      goal: content.goal,
      scenario: content.scenario,
      result: 'simulation_passed',
      issuedBy: { id: by.id, role: 'LEAD' },
      summary: content.summary,
      createdAt: content.createdAt,
      commandsExecuted: [],
      commandExitCode: null,
      verificationTaskVersion: content.verificationTaskVersion,
      reviewTaskVersion: content.reviewTaskVersion,
    },
  };
}
export function parseMockRun(value: unknown): MockRunView | null {
  const v = object(value);
  if (
    !v ||
    v.simulated !== true ||
    !text(v.goal) ||
    !isMockScenario(v.scenario) ||
    !execution(v.executionState) ||
    !date(v.createdAt) ||
    !integer(v.lastSeq) ||
    !Array.isArray(v.tasks) ||
    v.tasks.length !== 1 ||
    !Array.isArray(v.events) ||
    v.events.length > 200
  )
    return null;
  const r = run(v.run),
    t = task(v.tasks[0]);
  if (!r || !t || t.runId !== r.id) return null;
  const events: WorkflowEvent[] = [];
  let seq = 0;
  for (const raw of v.events) {
    const event = parseMockEvent(raw);
    if (
      !event ||
      event.runId !== r.id ||
      (event.taskId !== null && event.taskId !== t.id) ||
      event.seq <= seq ||
      event.seq > v.lastSeq
    )
      return null;
    seq = event.seq;
    events.push(event);
  }
  const verification = v.verification === null ? null : check(v.verification),
    review = v.review === null ? null : check(v.review),
    report = v.report === null ? null : artifact(v.report);
  if (
    r.status === 'COMPLETED' &&
    (!verification ||
      verification.result !== 'pass' ||
      !review ||
      review.result !== 'pass' ||
      t.status !== 'ACCEPTED' ||
      verification.taskVersion + 1 !== t.version ||
      review.taskVersion + 1 !== t.version)
  )
    return null;
  if (
    (v.verification !== null && !verification) ||
    (v.review !== null && !review) ||
    (v.report !== null && !report) ||
    (r.status === 'COMPLETED' && !report) ||
    (r.status !== 'COMPLETED' && report)
  )
    return null;
  if (
    report &&
    (report.content.runId !== r.id ||
      report.content.taskId !== t.id ||
      report.content.goal !== v.goal ||
      report.content.scenario !== v.scenario)
  )
    return null;
  return {
    run: r,
    tasks: [t],
    events,
    simulated: true,
    goal: v.goal,
    scenario: v.scenario,
    executionState: v.executionState,
    createdAt: v.createdAt,
    verification,
    review,
    report,
    lastSeq: v.lastSeq,
  };
}
export function parseMockHistory(value: unknown): readonly MockRunSummary[] | null {
  if (!Array.isArray(value) || value.length > 20) return null;
  const result: MockRunSummary[] = [];
  const ids = new Set<string>();
  for (const raw of value) {
    const v = object(raw);
    if (
      !v ||
      !id(v.runId) ||
      ids.has(v.runId) ||
      !text(v.goal) ||
      !isMockScenario(v.scenario) ||
      !isRunStatus(v.status) ||
      !execution(v.executionState) ||
      !date(v.createdAt)
    )
      return null;
    ids.add(v.runId);
    result.push({
      runId: v.runId,
      goal: v.goal,
      scenario: v.scenario,
      status: v.status,
      executionState: v.executionState,
      createdAt: v.createdAt,
    });
  }
  return result;
}
