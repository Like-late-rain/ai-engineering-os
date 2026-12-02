export const runStatuses = [
  'CREATED',
  'PLANNING',
  'READY',
  'RUNNING',
  'VERIFYING',
  'LEAD_REVIEW',
  'COMPLETED',
  'WAITING_APPROVAL',
  'BLOCKED',
  'PAUSED',
  'FAILED',
  'CANCELLED',
] as const;
export const taskStatuses = [
  'PENDING',
  'QUEUED',
  'CLAIMED',
  'RUNNING',
  'SUBMITTED',
  'VERIFYING',
  'ACCEPTED',
  'NEEDS_REWORK',
  'WAITING_APPROVAL',
  'BLOCKED',
  'FAILED',
  'CANCELLED',
] as const;
export type RunStatus = (typeof runStatuses)[number];
export type TaskStatus = (typeof taskStatuses)[number];
export const isRunStatus = (value: unknown): value is RunStatus =>
  runStatuses.some((status) => status === value);
export const isTaskStatus = (value: unknown): value is TaskStatus =>
  taskStatuses.some((status) => status === value);
export const runTerminal = (status: RunStatus) =>
  ['COMPLETED', 'FAILED', 'CANCELLED'].includes(status);
export const taskTerminal = (status: TaskStatus) =>
  ['ACCEPTED', 'FAILED', 'CANCELLED'].includes(status);
export type Role = 'OWNER' | 'LEAD' | 'WORKER' | 'SYSTEM';
export interface Actor {
  readonly id: string;
  readonly role: Role;
}
export type WorkflowErrorCode =
  | 'INVALID_COMMAND'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'INVALID_TRANSITION'
  | 'VERSION_CONFLICT'
  | 'PRECONDITION_FAILED'
  | 'REQUEST_CONFLICT'
  | 'STORAGE_UNAVAILABLE';
export class WorkflowError extends Error {
  constructor(
    readonly code: WorkflowErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'WorkflowError';
  }
}
export interface RunSnapshot {
  readonly id: string;
  readonly projectId: string;
  readonly status: RunStatus;
  readonly version: number;
  readonly resumeStatus: RunStatus | null;
  readonly cancellationRequested: boolean;
  readonly maxRetries: number;
}
export interface TaskSnapshot {
  readonly id: string;
  readonly runId: string;
  readonly status: TaskStatus;
  readonly version: number;
  readonly assigneeId: string | null;
  readonly leaseExpiresAt: string | null;
  readonly retryCount: number;
}
export interface Aggregate {
  readonly run: RunSnapshot;
  readonly tasks: readonly TaskSnapshot[];
}
export interface ApprovalBinding {
  readonly id: string;
  readonly digest: string;
}
export interface Approval extends ApprovalBinding {
  readonly runId: string;
  readonly decision: 'pending' | 'allow' | 'deny';
  readonly expiresAt: string;
}
export interface TransitionRequest {
  readonly action: string;
  readonly expectedVersion: number;
  readonly requestId: string;
  readonly reason?: string;
  readonly assigneeId?: string;
  readonly leaseMs?: number;
  readonly approval?: ApprovalBinding;
}
// Supplied by deterministic, trusted server services, never request JSON or Agent assertions.
export interface GuardFacts {
  readonly planValidated?: boolean;
  readonly dependenciesSatisfied?: boolean;
  readonly verificationPassed?: boolean;
  readonly leadReviewPassed?: boolean;
  readonly evidenceMode?: 'simulated' | 'verified';
  readonly safeToStop?: boolean;
  readonly safeToRetry?: boolean;
  readonly failureConfirmed?: boolean;
}
export interface DecisionFacts extends GuardFacts {
  readonly binding: ApprovalBinding | null;
  readonly approval: Approval | null;
  readonly pendingApproval: boolean;
}
export interface WorkflowEvent {
  readonly id: string;
  readonly runId: string;
  readonly taskId: string | null;
  readonly seq: number;
  readonly type: string;
  readonly actor: Actor;
  readonly aggregateVersion: number;
  readonly createdAt: string;
  readonly payload: Readonly<Record<string, unknown>>;
}
export interface WorkflowView extends Aggregate {
  readonly events: readonly WorkflowEvent[];
}
export interface WorkflowTransaction {
  snapshot(): Aggregate;
  findRequest(requestId: string): WorkflowEvent | null;
  approval(id: string): Approval | null;
  hasPendingApproval(): boolean;
  waitingApproval(taskId: string | null, version: number): ApprovalBinding | null;
  updateRun(before: RunSnapshot, after: RunSnapshot, at: string): void;
  updateTask(before: TaskSnapshot, after: TaskSnapshot, at: string): void;
  appendEvent(event: Omit<WorkflowEvent, 'seq'>): WorkflowEvent;
}
export interface WorkflowStore {
  transact<T>(runId: string, operation: (tx: WorkflowTransaction) => T): T;
  read(runId: string, afterSeq: number, limit: number): WorkflowView;
}
export interface WorkflowGuards {
  inspect(aggregate: Aggregate, task: TaskSnapshot | null, action: string): GuardFacts;
}
const invalid = (message: string): never => {
  throw new WorkflowError('INVALID_TRANSITION', message);
};
const requireFact = (value: boolean, message: string) => {
  if (!value) throw new WorkflowError('PRECONDITION_FAILED', message);
};
const authorize = (actor: Actor, roles: readonly Role[]) => {
  if (!roles.includes(actor.role))
    throw new WorkflowError('FORBIDDEN', 'This actor cannot perform this action.');
};
export function assertIdentifier(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value))
    throw new WorkflowError('INVALID_COMMAND', 'An identifier is invalid.');
}
export function validateRequest(request: TransitionRequest, actor: Actor): void {
  assertIdentifier(actor.id);
  if (!['OWNER', 'LEAD', 'WORKER', 'SYSTEM'].includes(actor.role))
    throw new WorkflowError('FORBIDDEN', 'Unknown actor.');
  assertIdentifier(request.requestId);
  if (
    !Number.isSafeInteger(request.expectedVersion) ||
    request.expectedVersion < 0 ||
    request.expectedVersion >= Number.MAX_SAFE_INTEGER ||
    typeof request.action !== 'string' ||
    request.action.length > 64
  )
    throw new WorkflowError('INVALID_COMMAND', 'A command version or action is invalid.');
  if (
    request.reason !== undefined &&
    (typeof request.reason !== 'string' ||
      request.reason.trim().length === 0 ||
      request.reason.length > 2000)
  )
    throw new WorkflowError('INVALID_COMMAND', 'A command reason is invalid.');
  if (request.assigneeId !== undefined) assertIdentifier(request.assigneeId);
  if (
    request.leaseMs !== undefined &&
    (!Number.isSafeInteger(request.leaseMs) || request.leaseMs < 1 || request.leaseMs > 300000)
  )
    throw new WorkflowError('INVALID_COMMAND', 'Lease duration must be 1..300000 milliseconds.');
  if (request.approval !== undefined) {
    assertIdentifier(request.approval.id);
    if (
      typeof request.approval.digest !== 'string' ||
      !/^[a-f0-9]{64}$/.test(request.approval.digest)
    )
      throw new WorkflowError('INVALID_COMMAND', 'Approval digest is invalid.');
  }
}
function checkApproval(
  facts: DecisionFacts,
  runId: string,
  now: number,
  decision: 'pending' | 'allow',
) {
  const { approval, binding } = facts;
  requireFact(
    !!approval &&
      !!binding &&
      approval.id === binding.id &&
      approval.digest === binding.digest &&
      approval.runId === runId &&
      approval.decision === decision &&
      Date.parse(approval.expiresAt) > now,
    'A matching unexpired approval is required.',
  );
}
function gate(facts: GuardFacts, review: boolean) {
  requireFact(
    facts.verificationPassed === true &&
      (!review || facts.leadReviewPassed === true) &&
      (facts.evidenceMode === 'simulated' || facts.evidenceMode === 'verified'),
    'Trusted verification and review evidence are required.',
  );
}
const activeRun = (status: RunStatus) =>
  ['PLANNING', 'READY', 'RUNNING', 'VERIFYING', 'LEAD_REVIEW'].includes(status);

export function decideRun(
  aggregate: Aggregate,
  request: TransitionRequest,
  actor: Actor,
  facts: DecisionFacts,
  now: number,
): RunSnapshot {
  const { run, tasks } = aggregate;
  if (runTerminal(run.status)) return invalid('A terminal Run cannot change.');
  if (run.cancellationRequested && !['cancel', 'fail', 'block'].includes(request.action))
    return invalid('Run cancellation blocks new work.');
  let status: RunStatus;
  let resumeStatus = run.resumeStatus;
  let cancellationRequested = run.cancellationRequested;
  switch (request.action) {
    case 'plan':
      authorize(actor, ['OWNER']);
      if (run.status !== 'CREATED') return invalid('Run must be CREATED.');
      status = 'PLANNING';
      break;
    case 'ready':
      authorize(actor, ['LEAD']);
      if (run.status !== 'PLANNING') return invalid('Run must be PLANNING.');
      requireFact(facts.planValidated === true, 'A validated plan is required.');
      status = 'READY';
      break;
    case 'start':
      authorize(actor, ['SYSTEM']);
      if (run.status !== 'READY') return invalid('Run must be READY.');
      requireFact(
        tasks.length > 0 && !facts.pendingApproval,
        'Tasks and settled approvals are required.',
      );
      status = 'RUNNING';
      break;
    case 'verify':
      authorize(actor, ['SYSTEM']);
      if (run.status !== 'RUNNING') return invalid('Run must be RUNNING.');
      requireFact(
        tasks.length > 0 &&
          tasks.every((task) => ['SUBMITTED', 'VERIFYING', 'ACCEPTED'].includes(task.status)),
        'All required Tasks must be submitted.',
      );
      status = 'VERIFYING';
      break;
    case 'review':
      authorize(actor, ['SYSTEM']);
      if (run.status !== 'VERIFYING') return invalid('Run must be VERIFYING.');
      gate(facts, false);
      requireFact(
        tasks.length > 0 && tasks.every((task) => ['VERIFYING', 'ACCEPTED'].includes(task.status)),
        'Tasks requiring rework cannot enter Lead review.',
      );
      status = 'LEAD_REVIEW';
      break;
    case 'rework':
      authorize(actor, ['LEAD', 'SYSTEM']);
      if (!['VERIFYING', 'LEAD_REVIEW'].includes(run.status))
        return invalid('Run must be in verification or review.');
      requireFact(
        !!request.reason &&
          facts.safeToRetry === true &&
          !facts.pendingApproval &&
          tasks.some((task) => ['NEEDS_REWORK', 'BLOCKED'].includes(task.status)),
        'Rework requires a safe retry, reason and rejected Task.',
      );
      status = 'RUNNING';
      resumeStatus = null;
      break;
    case 'complete':
      authorize(actor, ['LEAD']);
      if (run.status !== 'LEAD_REVIEW') return invalid('Run must be LEAD_REVIEW.');
      gate(facts, true);
      requireFact(
        tasks.length > 0 &&
          tasks.every((task) => task.status === 'ACCEPTED') &&
          !facts.pendingApproval,
        'All Tasks and approvals must pass.',
      );
      status = 'COMPLETED';
      break;
    case 'wait_approval':
      authorize(actor, ['SYSTEM']);
      if (!activeRun(run.status)) return invalid('Only an active Run can wait.');
      checkApproval(facts, run.id, now, 'pending');
      resumeStatus = run.status;
      status = 'WAITING_APPROVAL';
      break;
    case 'pause':
      authorize(actor, ['OWNER', 'SYSTEM']);
      if (!activeRun(run.status)) return invalid('Only an active Run can pause.');
      requireFact(facts.safeToStop === true, 'Safe stop must be confirmed.');
      resumeStatus = run.status;
      status = 'PAUSED';
      break;
    case 'block':
      authorize(actor, ['OWNER', 'LEAD', 'SYSTEM']);
      if (!activeRun(run.status) && !['WAITING_APPROVAL', 'PAUSED'].includes(run.status))
        return invalid('Run cannot be blocked from this state.');
      requireFact(!!request.reason, 'A blocking reason is required.');
      if (activeRun(run.status)) resumeStatus = run.status;
      status = 'BLOCKED';
      break;
    case 'resume':
      if (
        !['WAITING_APPROVAL', 'BLOCKED', 'PAUSED'].includes(run.status) ||
        !resumeStatus ||
        !activeRun(resumeStatus)
      )
        return invalid('A saved safe resume state is required.');
      if (run.status === 'WAITING_APPROVAL') {
        authorize(actor, ['SYSTEM']);
        checkApproval(facts, run.id, now, 'allow');
      } else {
        authorize(actor, ['OWNER']);
        requireFact(facts.safeToRetry === true, 'Safe recovery must be confirmed.');
      }
      requireFact(!facts.pendingApproval, 'Pending approvals block recovery.');
      status = resumeStatus;
      resumeStatus = null;
      break;
    case 'request_cancel':
      authorize(actor, ['OWNER']);
      requireFact(!!request.reason, 'A cancellation reason is required.');
      cancellationRequested = true;
      status = run.status;
      break;
    case 'cancel':
      authorize(actor, ['SYSTEM']);
      requireFact(
        run.cancellationRequested &&
          facts.safeToStop === true &&
          tasks.every((task) => taskTerminal(task.status)),
        'Cancellation requires safe stop and terminal Tasks.',
      );
      status = 'CANCELLED';
      break;
    case 'fail':
      authorize(actor, ['SYSTEM']);
      requireFact(
        facts.failureConfirmed === true &&
          facts.safeToStop === true &&
          tasks.every((task) => taskTerminal(task.status)) &&
          !!request.reason,
        'A confirmed failure, safe stop, terminal Tasks and reason are required.',
      );
      status = 'FAILED';
      break;
    default:
      throw new WorkflowError('INVALID_COMMAND', 'Unknown Run action.');
  }
  if (runTerminal(status)) resumeStatus = null;
  return { ...run, status, resumeStatus, cancellationRequested, version: run.version + 1 };
}

export function decideTask(
  aggregate: Aggregate,
  task: TaskSnapshot,
  request: TransitionRequest,
  actor: Actor,
  facts: DecisionFacts,
  now: number,
): TaskSnapshot {
  const { run } = aggregate;
  if (runTerminal(run.status) || taskTerminal(task.status))
    return invalid('A terminal aggregate cannot change.');
  if (run.cancellationRequested && !['cancel', 'fail', 'block'].includes(request.action))
    return invalid('Run cancellation blocks new work.');
  if (
    !run.cancellationRequested &&
    !['cancel', 'fail', 'block', 'recover'].includes(request.action) &&
    run.status !== 'RUNNING' &&
    !['accept', 'verify', 'rework'].includes(request.action)
  )
    return invalid('The parent Run must be RUNNING.');
  if (
    ['accept', 'verify', 'rework'].includes(request.action) &&
    !['RUNNING', 'VERIFYING', 'LEAD_REVIEW'].includes(run.status)
  )
    return invalid('The parent Run is not accepting verification.');
  if (actor.role === 'WORKER') {
    if (!['start', 'submit', 'wait_approval', 'resume'].includes(request.action))
      throw new WorkflowError('FORBIDDEN', 'Workers cannot manage or accept Tasks.');
    requireFact(
      task.assigneeId === actor.id &&
        task.leaseExpiresAt !== null &&
        Date.parse(task.leaseExpiresAt) > now,
      'The Worker must hold a valid matching lease.',
    );
  }
  let status: TaskStatus;
  let assigneeId = task.assigneeId;
  let leaseExpiresAt = task.leaseExpiresAt;
  let retryCount = task.retryCount;
  switch (request.action) {
    case 'queue':
      authorize(actor, ['LEAD', 'SYSTEM']);
      if (task.status !== 'PENDING') return invalid('Task must be PENDING.');
      requireFact(facts.dependenciesSatisfied === true, 'Dependencies must pass.');
      status = 'QUEUED';
      break;
    case 'claim':
      authorize(actor, ['SYSTEM']);
      if (task.status !== 'QUEUED') return invalid('Task must be QUEUED.');
      requireFact(
        !!request.assigneeId && request.leaseMs !== undefined,
        'A lease holder and duration are required.',
      );
      assigneeId = request.assigneeId ?? null;
      leaseExpiresAt = new Date(now + (request.leaseMs ?? 0)).toISOString();
      status = 'CLAIMED';
      break;
    case 'start':
      authorize(actor, ['WORKER']);
      if (task.status !== 'CLAIMED') return invalid('Task must be CLAIMED.');
      status = 'RUNNING';
      break;
    case 'submit':
      authorize(actor, ['WORKER']);
      if (task.status !== 'RUNNING') return invalid('Task must be RUNNING.');
      status = 'SUBMITTED';
      break;
    case 'verify':
      authorize(actor, ['SYSTEM']);
      if (task.status !== 'SUBMITTED') return invalid('Task must be SUBMITTED.');
      status = 'VERIFYING';
      break;
    case 'accept':
      authorize(actor, ['LEAD']);
      if (task.status !== 'VERIFYING') return invalid('Task must be VERIFYING.');
      gate(facts, true);
      requireFact(!facts.pendingApproval, 'Pending approvals block acceptance.');
      status = 'ACCEPTED';
      break;
    case 'rework':
      authorize(actor, ['LEAD', 'SYSTEM']);
      if (!['RUNNING', 'VERIFYING'].includes(task.status))
        return invalid('Task cannot enter rework from this state.');
      requireFact(
        !!request.reason && (task.status !== 'RUNNING' || facts.safeToStop === true),
        'A rework reason and safe execution state are required.',
      );
      status = 'NEEDS_REWORK';
      break;
    case 'retry':
      authorize(actor, ['LEAD', 'SYSTEM']);
      if (task.status !== 'NEEDS_REWORK') return invalid('Task must need rework.');
      requireFact(
        task.retryCount < run.maxRetries && facts.safeToRetry === true,
        'Safe retry within budget is required.',
      );
      retryCount++;
      status = 'QUEUED';
      break;
    case 'unblock':
      authorize(actor, ['OWNER']);
      if (task.status !== 'BLOCKED') return invalid('Task must be BLOCKED.');
      requireFact(
        task.retryCount < run.maxRetries && facts.safeToRetry === true,
        'Safe retry within budget is required.',
      );
      retryCount++;
      status = 'QUEUED';
      break;
    case 'wait_approval':
      authorize(actor, ['WORKER']);
      if (task.status !== 'RUNNING') return invalid('Task must be RUNNING.');
      checkApproval(facts, run.id, now, 'pending');
      status = 'WAITING_APPROVAL';
      break;
    case 'resume':
      authorize(actor, ['WORKER']);
      if (task.status !== 'WAITING_APPROVAL') return invalid('Task must wait for approval.');
      checkApproval(facts, run.id, now, 'allow');
      status = 'RUNNING';
      break;
    case 'recover':
      authorize(actor, ['SYSTEM']);
      if (!['CLAIMED', 'RUNNING', 'WAITING_APPROVAL'].includes(task.status))
        return invalid('Task has no recoverable lease.');
      requireFact(
        task.leaseExpiresAt !== null && Date.parse(task.leaseExpiresAt) <= now,
        'The lease must have expired.',
      );
      status =
        task.status === 'CLAIMED' &&
        facts.safeToRetry === true &&
        run.status === 'RUNNING' &&
        !run.cancellationRequested &&
        task.retryCount < run.maxRetries
          ? 'QUEUED'
          : 'BLOCKED';
      if (status === 'QUEUED') retryCount++;
      break;
    case 'block':
      authorize(actor, ['SYSTEM']);
      requireFact(!!request.reason, 'A blocking reason is required.');
      status = 'BLOCKED';
      if (task.status === 'BLOCKED') return invalid('Task is already blocked.');
      break;
    case 'fail':
      authorize(actor, ['SYSTEM']);
      requireFact(
        facts.failureConfirmed === true && facts.safeToStop === true && !!request.reason,
        'A confirmed failure, safe stop and reason are required.',
      );
      status = 'FAILED';
      break;
    case 'cancel':
      authorize(actor, ['SYSTEM']);
      requireFact(
        run.cancellationRequested && facts.safeToStop === true,
        'A cancellation request and safe stop are required.',
      );
      status = 'CANCELLED';
      break;
    default:
      throw new WorkflowError('INVALID_COMMAND', 'Unknown Task action.');
  }
  if (
    [
      'QUEUED',
      'BLOCKED',
      'NEEDS_REWORK',
      'SUBMITTED',
      'VERIFYING',
      'ACCEPTED',
      'FAILED',
      'CANCELLED',
    ].includes(status)
  ) {
    assigneeId = null;
    leaseExpiresAt = null;
  }
  return { ...task, status, assigneeId, leaseExpiresAt, retryCount, version: task.version + 1 };
}
export * from './mock.js';
