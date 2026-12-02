import type { Actor, GuardFacts, WorkflowView } from './index.js';

export const mockScenarios = [
  'success',
  'worker_failure',
  'verification_failure',
  'report_violation',
] as const;
export type MockScenario = (typeof mockScenarios)[number];
export const isMockScenario = (value: unknown): value is MockScenario =>
  mockScenarios.some((item) => item === value);
export interface AgentEvent {
  readonly sessionId: string;
  readonly seq: number;
  readonly type: 'progress' | 'completed' | 'failed' | 'cancelled' | 'owner_report_attempt';
  readonly simulated: boolean;
  readonly message: string;
}
export interface AgentRuntimeAdapter {
  readonly id: string;
  probe(): Promise<{
    version: string;
    capabilities: readonly ('simulated' | 'events' | 'cancel' | 'approval')[];
  }>;
  start(input: {
    runId: string;
    taskId: string;
    goal: string;
    workspace: { kind: 'simulated' } | { kind: 'authorized-local'; path: string };
    configuration?: Readonly<Record<string, unknown>>;
  }): Promise<{ sessionId: string }>;
  events(sessionId: string): AsyncIterable<AgentEvent>;
  approve(sessionId: string, approvalId: string, decision: 'allow' | 'deny'): Promise<void>;
  cancel(sessionId: string): Promise<void>;
}
export interface MockCheck {
  readonly simulated: true;
  readonly result: 'pass' | 'fail';
  readonly taskVersion: number;
  readonly commandsExecuted: readonly [];
  readonly exitCode: null;
}
export interface MockReport {
  readonly simulated: true;
  readonly runId: string;
  readonly taskId: string;
  readonly goal: string;
  readonly scenario: MockScenario;
  readonly result: 'simulation_passed';
  readonly issuedBy: { readonly id: string; readonly role: 'LEAD' };
  readonly summary: string;
  readonly createdAt: string;
  readonly commandsExecuted: readonly [];
  readonly commandExitCode: null;
  readonly verificationTaskVersion: number;
  readonly reviewTaskVersion: number;
}
export interface MockArtifact {
  readonly id: string;
  readonly sha256: string;
  readonly storage: 'sqlite-inline';
  readonly relativeName: string;
  readonly content: MockReport;
}
export type MockExecutionState = 'created' | 'running' | 'interrupted' | 'finished';
export interface MockRunSummary {
  readonly runId: string;
  readonly goal: string;
  readonly scenario: MockScenario;
  readonly status: WorkflowView['run']['status'];
  readonly executionState: MockExecutionState;
  readonly createdAt: string;
}
export interface MockRunView extends WorkflowView {
  readonly simulated: true;
  readonly goal: string;
  readonly scenario: MockScenario;
  readonly executionState: MockExecutionState;
  readonly createdAt: string;
  readonly verification: MockCheck | null;
  readonly review: MockCheck | null;
  readonly report: MockArtifact | null;
  readonly lastSeq: number;
}
export interface MockRecord extends MockRunView {
  readonly driverId: string | null;
  readonly driverExpiresAt: string | null;
  readonly sessionId: string | null;
  readonly runtimeSeq: number;
  readonly runtimeResult: 'completed' | 'failed' | 'cancelled' | 'report_violation' | null;
}
export interface MockCreation {
  readonly runId: string;
  readonly taskId: string;
  readonly requestId: string;
  readonly goal: string;
  readonly scenario: MockScenario;
}
export type MockChange =
  | { readonly kind: 'session'; readonly sessionId: string }
  | { readonly kind: 'runtime'; readonly event: AgentEvent }
  | { readonly kind: 'verification' }
  | { readonly kind: 'review' }
  | { readonly kind: 'report'; readonly artifactId: string }
  | { readonly kind: 'finish' };
export interface MockDemoStore {
  create(
    input: MockCreation,
    actor: Actor,
    at: string,
    eventId: string,
  ): { runId: string; replayed: boolean };
  list(): readonly MockRunSummary[];
  read(runId: string, afterSeq?: number, limit?: number): MockRecord;
  claim(runId: string, driverId: string, now: number): boolean;
  touch(runId: string, driverId: string, now: number): void;
  change(
    runId: string,
    driverId: string,
    change: MockChange,
    actor: Actor,
    at: string,
    eventId: string,
  ): void;
  expired(now: number): readonly string[];
  interrupt(runId: string, driverId: string | null, at: string, eventId: string): boolean;
}
export function mockGuardFacts(
  record: MockRecord,
  taskVersion: number | null,
  action: string,
): GuardFacts {
  const version = taskVersion ?? record.tasks[0]?.version ?? -1;
  const validVersion = (check: MockCheck | null) =>
    check !== null &&
    check.result === 'pass' &&
    (check.taskVersion === version ||
      (record.tasks[0]?.status === 'ACCEPTED' && check.taskVersion + 1 === version));
  const stopped =
    record.sessionId === null ||
    record.runtimeResult !== null ||
    record.executionState === 'interrupted';
  return {
    evidenceMode: 'simulated',
    planValidated: record.run.status === 'PLANNING',
    dependenciesSatisfied: true,
    safeToStop: action === 'pause' ? false : stopped,
    safeToRetry: false,
    failureConfirmed: stopped,
    verificationPassed: record.runtimeResult === 'completed' && validVersion(record.verification),
    leadReviewPassed:
      validVersion(record.review) && (action !== 'complete' || record.report !== null),
  };
}
