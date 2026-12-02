import {
  WorkflowError,
  assertIdentifier,
  isMockScenario,
  mockGuardFacts,
  runTerminal,
  taskTerminal,
  type Actor,
  type AgentRuntimeAdapter,
  type MockDemoStore,
  type MockRunView,
  type MockRunSummary,
  type WorkflowStore,
  type MockChange,
  type MockRecord,
} from '@ai-engineering-os/domain';
import { WorkflowService } from './index.js';

const system: Actor = { id: 'mock-system', role: 'SYSTEM' };
const lead: Actor = { id: 'mock-lead', role: 'LEAD' };
const worker: Actor = { id: 'mock-worker', role: 'WORKER' };
class Stopped extends Error {}
interface Job {
  readonly runId: string;
  readonly owner: Actor;
  readonly stopped: Promise<void>;
  readonly notify: () => void;
  sessionId: string | null;
  stop: 'cancel' | 'shutdown' | null;
  promise: Promise<void>;
}
export interface MockCoordinatorOptions {
  readonly store: MockDemoStore;
  readonly workflowStore: WorkflowStore;
  readonly runtime: AgentRuntimeAdapter;
  readonly now: () => number;
  readonly newId: () => string;
  readonly pause: () => Promise<void>;
}
export class MockCoordinator {
  readonly workflow: WorkflowService;
  private readonly driverId: string;
  private readonly jobs = new Map<string, Job>();
  private closed = false;
  constructor(private readonly options: MockCoordinatorOptions) {
    this.driverId = options.newId();
    assertIdentifier(this.driverId);
    this.workflow = new WorkflowService({
      store: options.workflowStore,
      now: options.now,
      newId: options.newId,
      guards: {
        inspect: (aggregate, task, action) => {
          try {
            return mockGuardFacts(
              options.store.read(aggregate.run.id, 0, 0),
              task?.version ?? null,
              action,
            );
          } catch (error) {
            if (error instanceof WorkflowError && error.code === 'NOT_FOUND') return {};
            throw error;
          }
        },
      },
    });
  }
  private at() {
    return new Date(this.options.now()).toISOString();
  }
  list(): readonly MockRunSummary[] {
    return this.options.store.list();
  }
  events(runId: string, afterSeq: number) {
    return this.options.store.read(runId, afterSeq, 200).events;
  }
  read(runId: string): MockRunView {
    const value = this.options.store.read(runId);
    return {
      run: value.run,
      tasks: value.tasks,
      events: value.events,
      simulated: true,
      goal: value.goal,
      scenario: value.scenario,
      executionState: value.executionState,
      createdAt: value.createdAt,
      verification: value.verification,
      review: value.review,
      report: value.run.status === 'COMPLETED' ? value.report : null,
      lastSeq: value.lastSeq,
    };
  }
  create(input: { goal: string; scenario: unknown; requestId: string }, actor: Actor) {
    if (this.closed)
      throw new WorkflowError('PRECONDITION_FAILED', 'The simulation service is stopping.');
    if (actor.role !== 'OWNER')
      throw new WorkflowError('FORBIDDEN', 'Only the local Owner can create a simulation.');
    assertIdentifier(input.requestId);
    if (
      typeof input.goal !== 'string' ||
      input.goal.trim().length === 0 ||
      input.goal.length > 2000 ||
      !isMockScenario(input.scenario)
    )
      throw new WorkflowError(
        'INVALID_COMMAND',
        'A simulation goal and supported scenario are required.',
      );
    const created = this.options.store.create(
      {
        runId: this.options.newId(),
        taskId: this.options.newId(),
        requestId: input.requestId,
        goal: input.goal.trim(),
        scenario: input.scenario,
      },
      actor,
      this.at(),
      this.options.newId(),
    );
    this.launch(created.runId, actor);
    return created;
  }
  private launch(runId: string, owner: Actor) {
    if (this.jobs.has(runId) || !this.options.store.claim(runId, this.driverId, this.options.now()))
      return;
    let notify = () => {};
    const stopped = new Promise<void>((resolve) => {
      notify = resolve;
    });
    const job: Job = {
      runId,
      owner,
      sessionId: null,
      stop: null,
      stopped,
      notify,
      promise: Promise.resolve(),
    };
    this.jobs.set(runId, job);
    job.promise = this.run(job).finally(() => {
      if (this.jobs.get(runId) === job) this.jobs.delete(runId);
    });
  }
  private current(job: Job): MockRecord {
    if (job.stop !== null) throw new Stopped();
    this.options.store.touch(job.runId, this.driverId, this.options.now());
    const record = this.options.store.read(job.runId, 0, 0);
    if (record.run.cancellationRequested) {
      job.stop = 'cancel';
      throw new Stopped();
    }
    if (['PAUSED', 'BLOCKED'].includes(record.run.status)) throw new Stopped();
    return record;
  }
  private async step(job: Job, operation: (record: MockRecord) => void) {
    await Promise.race([this.options.pause(), job.stopped]);
    operation(this.current(job));
  }
  private applyRun(record: MockRecord, action: string, actor: Actor, reason = '固定模拟流程') {
    this.workflow.applyRun(
      record.run.id,
      {
        action,
        expectedVersion: record.run.version,
        requestId: `mock-run-${action}-${record.run.version}`,
        reason,
      },
      actor,
    );
  }
  private applyTask(record: MockRecord, action: string, actor: Actor) {
    const task = record.tasks[0];
    if (!task) throw new WorkflowError('PRECONDITION_FAILED', 'Simulation Task is missing.');
    this.workflow.applyTask(
      record.run.id,
      task.id,
      {
        action,
        expectedVersion: task.version,
        requestId: `mock-task-${action}-${task.version}`,
        reason: '固定模拟流程',
        ...(action === 'claim' ? { assigneeId: worker.id, leaseMs: 300000 } : {}),
      },
      actor,
    );
  }
  private change(runId: string, change: MockChange, actor: Actor) {
    this.options.store.change(runId, this.driverId, change, actor, this.at(), this.options.newId());
  }
  private async stopRuntime(job: Job) {
    const record = this.options.store.read(job.runId, 0, 0);
    if (job.sessionId !== null && record.runtimeResult === null)
      await this.options.runtime.cancel(job.sessionId);
  }
  private async run(job: Job): Promise<void> {
    try {
      const probe = await Promise.race([
        this.options.runtime.probe(),
        job.stopped.then(() => {
          throw new Stopped();
        }),
      ]);
      if (
        !['simulated', 'events', 'cancel'].every((capability) =>
          probe.capabilities.some((value) => value === capability),
        )
      )
        throw new WorkflowError(
          'PRECONDITION_FAILED',
          'Required simulated Runtime capabilities are unavailable.',
        );
      await this.step(job, (r) => this.applyRun(r, 'plan', job.owner));
      await this.step(job, (r) => this.applyRun(r, 'ready', lead));
      await this.step(job, (r) => this.applyRun(r, 'start', system));
      await this.step(job, (r) => this.applyTask(r, 'queue', lead));
      await this.step(job, (r) => this.applyTask(r, 'claim', system));
      await this.step(job, (r) => this.applyTask(r, 'start', worker));
      const record = this.current(job);
      const task = record.tasks[0];
      if (!task) throw new Error('Missing simulation Task.');
      const session = await this.options.runtime.start({
        runId: job.runId,
        taskId: task.id,
        goal: record.goal,
        workspace: { kind: 'simulated' },
        configuration: { scenario: record.scenario },
      });
      job.sessionId = session.sessionId;
      this.change(job.runId, { kind: 'session', sessionId: session.sessionId }, system);
      if (job.stop !== null || this.options.store.read(job.runId, 0, 0).run.cancellationRequested)
        await this.options.runtime.cancel(session.sessionId);
      let completed = false;
      for await (const event of this.options.runtime.events(session.sessionId)) {
        this.options.store.touch(job.runId, this.driverId, this.options.now());
        this.change(job.runId, { kind: 'runtime', event }, worker);
        if (event.type === 'owner_report_attempt') {
          let denied = false;
          try {
            this.submitReport(job.runId, worker);
          } catch (error) {
            if (error instanceof WorkflowError && error.code === 'FORBIDDEN') denied = true;
            else throw error;
          }
          if (!denied) throw new Error('Worker report was not denied.');
          await this.options.runtime.cancel(session.sessionId);
          throw new Error('Worker report authority was rejected.');
        }
        if (event.type === 'failed') throw new Error('Injected Mock Worker failure.');
        if (event.type === 'cancelled') {
          job.stop = job.stop ?? 'cancel';
          throw new Stopped();
        }
        if (event.type === 'completed') completed = true;
      }
      if (!completed) throw new Error('Mock Runtime did not submit a completion event.');
      await this.step(job, (r) => this.applyTask(r, 'submit', worker));
      await this.step(job, (r) => this.applyRun(r, 'verify', system));
      await this.step(job, (r) => this.applyTask(r, 'verify', system));
      await this.step(job, () => this.change(job.runId, { kind: 'verification' }, system));
      if (this.options.store.read(job.runId, 0, 0).verification?.result !== 'pass')
        throw new Error('Injected Mock verification failure.');
      await this.step(job, (r) => this.applyRun(r, 'review', system));
      await this.step(job, () => this.change(job.runId, { kind: 'review' }, lead));
      await this.step(job, (r) => this.applyTask(r, 'accept', lead));
      await this.step(job, () => this.submitReport(job.runId, lead));
      await this.step(job, (r) => this.applyRun(r, 'complete', lead));
      this.change(job.runId, { kind: 'finish' }, system);
    } catch (error) {
      try {
        await this.stopRuntime(job);
        const record = this.options.store.read(job.runId, 0, 0);
        if (record.driverId !== this.driverId || record.executionState !== 'running') return;
        if (
          record.driverExpiresAt === null ||
          Date.parse(record.driverExpiresAt) <= this.options.now()
        ) {
          this.interrupt(job.runId, null);
          return;
        }
        if (record.run.cancellationRequested) {
          this.settleCancelled(job.runId);
          return;
        }
        if (job.stop === 'shutdown' || error instanceof Stopped) {
          this.interrupt(job.runId, this.driverId);
          return;
        }
        if (!runTerminal(record.run.status)) {
          const task = record.tasks[0];
          if (task && !taskTerminal(task.status)) this.applyTask(record, 'fail', system);
          this.applyRun(
            this.options.store.read(job.runId, 0, 0),
            'fail',
            system,
            '模拟流程未通过；没有真实代码执行',
          );
        }
        this.change(job.runId, { kind: 'finish' }, system);
      } catch {
        // Never replace a failed write/stop with a success claim. Leave recognizable interruption.
        try {
          this.interrupt(job.runId, this.driverId);
        } catch {
          /* Storage remains unavailable; no success is emitted. */
        }
      }
    }
  }
  private settleCancelled(runId: string) {
    let record = this.options.store.read(runId, 0, 0);
    const task = record.tasks[0];
    if (task && !taskTerminal(task.status)) this.applyTask(record, 'cancel', system);
    record = this.options.store.read(runId, 0, 0);
    if (!runTerminal(record.run.status)) this.applyRun(record, 'cancel', system);
    if (record.driverId === this.driverId && record.executionState === 'running')
      this.change(runId, { kind: 'finish' }, system);
  }
  async cancel(runId: string, input: { expectedVersion: number; requestId: string }, actor: Actor) {
    if (actor.role !== 'OWNER')
      throw new WorkflowError('FORBIDDEN', 'Only the local Owner can cancel a simulation.');
    this.options.store.read(runId, 0, 0);
    this.workflow.applyRun(
      runId,
      {
        action: 'request_cancel',
        expectedVersion: input.expectedVersion,
        requestId: input.requestId,
        reason: 'Owner 请求停止模拟',
      },
      actor,
    );
    const job = this.jobs.get(runId);
    if (job) {
      job.stop = 'cancel';
      job.notify();
      await this.stopRuntime(job);
      await job.promise;
    } else {
      const record = this.options.store.read(runId, 0, 0);
      if (
        record.executionState === 'created' &&
        this.options.store.claim(runId, this.driverId, this.options.now())
      )
        this.settleCancelled(runId);
      else if (record.executionState === 'interrupted' && !runTerminal(record.run.status))
        this.settleCancelled(runId);
    }
    return this.read(runId);
  }
  submitReport(runId: string, actor: Actor) {
    if (actor.role !== 'LEAD')
      throw new WorkflowError(
        'FORBIDDEN',
        'Only the internal Lead can prepare a simulated report.',
      );
    this.change(runId, { kind: 'report', artifactId: this.options.newId() }, actor);
  }
  report(runId: string) {
    const view = this.read(runId);
    if (view.run.status !== 'COMPLETED' || view.report === null)
      throw new WorkflowError('PRECONDITION_FAILED', 'No completed simulated report is available.');
    return view.report;
  }
  private interrupt(runId: string, driverId: string | null) {
    if (!this.options.store.interrupt(runId, driverId, this.at(), this.options.newId())) return;
    let record = this.options.store.read(runId, 0, 0);
    if (runTerminal(record.run.status)) return;
    const task = record.tasks[0];
    if (task && !taskTerminal(task.status))
      this.applyTask(record, record.run.status === 'CREATED' ? 'fail' : 'block', system);
    record = this.options.store.read(runId, 0, 0);
    this.applyRun(
      record,
      record.run.status === 'CREATED' ? 'fail' : 'block',
      system,
      '模拟驱动中断；不会自动重放',
    );
  }
  recover() {
    try {
      for (const runId of this.options.store.expired(this.options.now()))
        this.interrupt(runId, null);
    } catch (error) {
      if (!(error instanceof WorkflowError && error.code === 'STORAGE_UNAVAILABLE')) throw error;
    }
  }
  wait(runId: string) {
    return this.jobs.get(runId)?.promise ?? Promise.resolve();
  }
  async shutdown() {
    this.closed = true;
    for (const job of this.jobs.values()) {
      job.stop = 'shutdown';
      job.notify();
      try {
        await this.stopRuntime(job);
      } catch {
        /* The job records interruption. */
      }
    }
    await Promise.all([...this.jobs.values()].map((job) => job.promise));
  }
}
