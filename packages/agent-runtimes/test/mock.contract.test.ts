import { describe, expect, it } from 'vitest';
import {
  WorkflowError,
  type AgentRuntimeAdapter,
  type AgentEvent,
} from '@ai-engineering-os/domain';
import { MockAgentRuntime } from '../src/mock/index.js';

const input = {
  runId: 'run',
  taskId: 'task',
  goal: '明确模拟的测试需求',
  workspace: { kind: 'simulated' },
} as const;
function fixture(pause = () => Promise.resolve()) {
  let next = 0;
  return new MockAgentRuntime({ newId: () => `session-${++next}`, pause });
}
async function collect(runtime: AgentRuntimeAdapter, sessionId: string) {
  const events: AgentEvent[] = [];
  for await (const event of runtime.events(sessionId)) events.push(event);
  return events;
}
describe('Mock AgentRuntimeAdapter contract v1', () => {
  it('advertises only capabilities actually implemented without model or tool access', async () => {
    expect(await fixture().probe()).toEqual({
      version: '1.0.0',
      capabilities: ['simulated', 'events', 'cancel'],
    });
  });
  it('emits deterministic simulated events with one increasing session sequence', async () => {
    const runtime = fixture();
    const session = await runtime.start(input);
    const events = await collect(runtime, session.sessionId);
    expect(events.map((event) => event.type)).toEqual(['progress', 'progress', 'completed']);
    expect(events.map((event) => event.seq)).toEqual([1, 2, 3]);
    expect(events.every((event) => event.simulated && event.sessionId === session.sessionId)).toBe(
      true,
    );
  });
  it.each([
    ['worker_failure', ['progress', 'failed']],
    ['verification_failure', ['progress', 'progress', 'completed']],
    ['report_violation', ['progress', 'owner_report_attempt']],
  ] as const)(
    'emits %s without claiming system verification or a formal report',
    async (scenario, types) => {
      const runtime = fixture();
      const { sessionId } = await runtime.start({ ...input, configuration: { scenario } });
      const events = await collect(runtime, sessionId);
      expect(events.map((event) => event.type)).toEqual(types);
      expect(events.some((event) => 'exitCode' in event)).toBe(false);
    },
  );
  it('cancels before consuming a session without emitting progress', async () => {
    const runtime = fixture();
    const { sessionId } = await runtime.start(input);
    await runtime.cancel(sessionId);
    await runtime.cancel(sessionId);
    expect((await collect(runtime, sessionId)).map((event) => event.type)).toEqual(['cancelled']);
  });
  it.each([1, 2])('does not complete if cancelled after progress event %s', async (count) => {
    const runtime = fixture();
    const { sessionId } = await runtime.start(input);
    const iterator = runtime.events(sessionId)[Symbol.asyncIterator]();
    for (let i = 0; i < count; i++)
      expect(await iterator.next()).toMatchObject({ done: false, value: { type: 'progress' } });
    await runtime.cancel(sessionId);
    expect(await iterator.next()).toMatchObject({ done: false, value: { type: 'cancelled' } });
    expect((await iterator.next()).done).toBe(true);
  });
  it('wakes a blocked event wait when cancellation is acknowledged', async () => {
    const runtime = fixture(() => new Promise<void>(() => {}));
    const { sessionId } = await runtime.start(input);
    const waiting = runtime.events(sessionId)[Symbol.asyncIterator]().next();
    await runtime.cancel(sessionId);
    expect(await waiting).toMatchObject({ done: false, value: { type: 'cancelled' } });
  });
  it('keeps cancellation scoped to its own session', async () => {
    const runtime = fixture();
    const first = await runtime.start(input),
      second = await runtime.start({ ...input, taskId: 'other' });
    await runtime.cancel(first.sessionId);
    expect((await collect(runtime, first.sessionId)).at(-1)?.type).toBe('cancelled');
    expect((await collect(runtime, second.sessionId)).at(-1)?.type).toBe('completed');
  });
  it('rejects a second consumer rather than replaying the same runtime output', async () => {
    const runtime = fixture();
    const { sessionId } = await runtime.start(input);
    await collect(runtime, sessionId);
    await expect(collect(runtime, sessionId)).rejects.toBeInstanceOf(WorkflowError);
  });
  it('rejects real workspaces instead of pretending to isolate them', () => {
    expect(() =>
      fixture().start({
        ...input,
        workspace: { kind: 'authorized-local', path: '/private-not-a-workspace' },
      }),
    ).toThrow(WorkflowError);
  });
  it.each(['', ' '.repeat(5), 'x'.repeat(2001)])('rejects invalid goal %j', (goal) => {
    expect(() => fixture().start({ ...input, goal })).toThrow(WorkflowError);
  });
  it('rejects unknown configuration and unsupported approval capability', async () => {
    const runtime = fixture();
    expect(() => runtime.start({ ...input, configuration: { scenario: 'real-agent' } })).toThrow();
    expect(() => runtime.start({ ...input, configuration: { shell: 'echo unsafe' } })).toThrow();
    await expect(runtime.approve('session', 'approval', 'allow')).rejects.toBeInstanceOf(
      WorkflowError,
    );
  });
  it('rejects unknown sessions and duplicate active session identifiers', async () => {
    expect(() => fixture().cancel('unknown')).toThrow(WorkflowError);
    const runtime = new MockAgentRuntime({ newId: () => 'same', pause: () => Promise.resolve() });
    await runtime.start(input);
    expect(() => runtime.start(input)).toThrow(WorkflowError);
  });
});
