import {
  WorkflowError,
  assertIdentifier,
  validateRequest,
  decideRun,
  decideTask,
  type Actor,
  type TransitionRequest,
  type WorkflowStore,
  type WorkflowGuards,
  type WorkflowEvent,
  type WorkflowView,
  type ApprovalBinding,
} from '@ai-engineering-os/domain';

export interface WorkflowOptions {
  readonly store: WorkflowStore;
  readonly now: () => number;
  readonly newId: () => string;
  readonly guards?: WorkflowGuards;
}
export interface TransitionResult {
  readonly event: WorkflowEvent;
  readonly replayed: boolean;
}

export class WorkflowService {
  constructor(private readonly options: WorkflowOptions) {}

  read(runId: string, afterSeq = 0, limit = 100): WorkflowView {
    assertIdentifier(runId);
    if (
      !Number.isSafeInteger(afterSeq) ||
      afterSeq < 0 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 200
    )
      throw new WorkflowError(
        'INVALID_COMMAND',
        'Pagination must use safe integers and a limit of 1..200.',
      );
    return this.options.store.read(runId, afterSeq, limit);
  }
  applyRun(runId: string, request: TransitionRequest, actor: Actor): TransitionResult {
    return this.apply(runId, null, request, actor);
  }
  applyTask(
    runId: string,
    taskId: string,
    request: TransitionRequest,
    actor: Actor,
  ): TransitionResult {
    assertIdentifier(taskId);
    return this.apply(runId, taskId, request, actor);
  }
  private apply(
    runId: string,
    taskId: string | null,
    request: TransitionRequest,
    actor: Actor,
  ): TransitionResult {
    assertIdentifier(runId);
    validateRequest(request, actor);
    const fingerprint = JSON.stringify({
      runId,
      taskId,
      action: request.action,
      expectedVersion: request.expectedVersion,
      reason: request.reason ?? null,
      assigneeId: request.assigneeId ?? null,
      leaseMs: request.leaseMs ?? null,
      approval: request.approval
        ? { id: request.approval.id, digest: request.approval.digest }
        : null,
      actor: { id: actor.id, role: actor.role },
    });
    return this.options.store.transact(runId, (tx) => {
      const aggregate = tx.snapshot();
      const previous = tx.findRequest(request.requestId);
      if (previous) {
        if (previous.payload.fingerprint !== fingerprint)
          throw new WorkflowError(
            'REQUEST_CONFLICT',
            'A request identifier was reused for a different command.',
          );
        return { event: previous, replayed: true };
      }
      const task = taskId === null ? null : aggregate.tasks.find((item) => item.id === taskId);
      if (taskId !== null && !task)
        throw new WorkflowError('NOT_FOUND', 'Task was not found in this Run.');
      const before = task ?? aggregate.run;
      if (before.version !== request.expectedVersion)
        throw new WorkflowError('VERSION_CONFLICT', 'The aggregate version has changed.');
      const now = this.options.now();
      if (!Number.isSafeInteger(now) || now < 0 || now > 8640000000000000)
        throw new WorkflowError('PRECONDITION_FAILED', 'The trusted clock is invalid.');
      const at = new Date(now).toISOString();
      const binding: ApprovalBinding | null =
        request.action === 'wait_approval'
          ? (request.approval ?? null)
          : request.action === 'resume'
            ? tx.waitingApproval(taskId, before.version)
            : null;
      const facts = {
        ...this.options.guards?.inspect(aggregate, task ?? null, request.action),
        binding,
        approval: binding ? tx.approval(binding.id) : null,
        pendingApproval: tx.hasPendingApproval(),
      };
      const after = task
        ? decideTask(aggregate, task, request, actor, facts, now)
        : decideRun(aggregate, request, actor, facts, now);
      if (task) tx.updateTask(task, after as typeof task, at);
      else tx.updateRun(aggregate.run, after as typeof aggregate.run, at);
      const eventId = this.options.newId();
      assertIdentifier(eventId);
      const event = tx.appendEvent({
        id: eventId,
        runId,
        taskId,
        type:
          request.action === 'request_cancel'
            ? 'run.cancellation_requested'
            : task
              ? 'task.transitioned'
              : 'run.transitioned',
        actor: { id: actor.id, role: actor.role },
        aggregateVersion: after.version,
        createdAt: at,
        payload: {
          requestId: request.requestId,
          fingerprint,
          action: request.action,
          from: before.status,
          to: after.status,
          reason: request.reason ?? null,
          evidenceMode: facts.evidenceMode ?? null,
          approval: binding,
        },
      });
      return { event, replayed: false };
    });
  }
}
export { MockCoordinator, type MockCoordinatorOptions } from './mock-coordinator.js';
