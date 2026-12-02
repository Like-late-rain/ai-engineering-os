import {
  WorkflowError,
  assertIdentifier,
  isMockScenario,
  type AgentRuntimeAdapter,
  type AgentEvent,
  type MockScenario,
} from '@ai-engineering-os/domain';

interface Session {
  readonly id: string;
  readonly scenario: MockScenario;
  readonly cancelled: Promise<void>;
  readonly stop: () => void;
  stopped: boolean;
  consumed: boolean;
  finished: boolean;
}
export class MockAgentRuntime implements AgentRuntimeAdapter {
  readonly id = 'mock-runtime-v1';
  private readonly sessions = new Map<string, Session>();
  constructor(private readonly options: { newId: () => string; pause: () => Promise<void> }) {}
  probe() {
    return Promise.resolve({
      version: '1.0.0',
      capabilities: ['simulated', 'events', 'cancel'] as const,
    });
  }
  start(input: Parameters<AgentRuntimeAdapter['start']>[0]) {
    assertIdentifier(input.runId);
    assertIdentifier(input.taskId);
    if (input.workspace.kind !== 'simulated')
      throw new WorkflowError('FORBIDDEN', 'Mock Runtime accepts only a simulated workspace.');
    if (
      typeof input.goal !== 'string' ||
      input.goal.trim().length === 0 ||
      input.goal.length > 2000
    )
      throw new WorkflowError('INVALID_COMMAND', 'A bounded simulation goal is required.');
    const scenario = input.configuration?.scenario ?? 'success';
    if (
      !isMockScenario(scenario) ||
      Object.keys(input.configuration ?? {}).some((key) => key !== 'scenario')
    )
      throw new WorkflowError('INVALID_COMMAND', 'Unknown Mock configuration.');
    for (const [id, session] of this.sessions) if (session.finished) this.sessions.delete(id);
    if (this.sessions.size >= 32)
      throw new WorkflowError('PRECONDITION_FAILED', 'Mock session capacity is reached.');
    const id = this.options.newId();
    assertIdentifier(id);
    if (this.sessions.has(id))
      throw new WorkflowError('REQUEST_CONFLICT', 'Session identifier already exists.');
    let stop = () => {};
    const cancelled = new Promise<void>((resolve) => {
      stop = resolve;
    });
    this.sessions.set(id, {
      id,
      scenario,
      cancelled,
      stop,
      stopped: false,
      consumed: false,
      finished: false,
    });
    return Promise.resolve({ sessionId: id });
  }
  private session(id: string) {
    const session = this.sessions.get(id);
    if (!session) throw new WorkflowError('NOT_FOUND', 'Mock session was not found.');
    return session;
  }
  async *events(sessionId: string): AsyncIterable<AgentEvent> {
    const session = this.session(sessionId);
    if (session.consumed)
      throw new WorkflowError('REQUEST_CONFLICT', 'A Mock event stream has one consumer.');
    session.consumed = true;
    let seq = 0;
    const emit = (type: AgentEvent['type'], message: string): AgentEvent => ({
      sessionId,
      seq: ++seq,
      type,
      simulated: true,
      message,
    });
    try {
      for (const message of ['正在模拟分析需求', '正在模拟生成实现结果']) {
        await Promise.race([this.options.pause(), session.cancelled]);
        if (session.stopped) {
          yield emit('cancelled', '模拟会话已确认停止');
          return;
        }
        yield emit('progress', message);
        if (session.scenario === 'worker_failure') {
          yield emit('failed', '注入的模拟开发故障');
          return;
        }
        if (session.scenario === 'report_violation') {
          yield emit('owner_report_attempt', '模拟 Worker 尝试直接提交报告');
          return;
        }
      }
      if (session.stopped) {
        yield emit('cancelled', '模拟会话已确认停止');
        return;
      }
      yield emit('completed', '模拟实现已提交；没有修改文件或执行命令');
    } finally {
      session.finished = true;
    }
  }
  approve(...input: Parameters<AgentRuntimeAdapter['approve']>): Promise<void> {
    void input;
    return Promise.reject(
      new WorkflowError(
        'PRECONDITION_FAILED',
        'Mock Runtime does not advertise approval capability.',
      ),
    );
  }
  cancel(sessionId: string) {
    const session = this.session(sessionId);
    session.stopped = true;
    session.stop();
    return Promise.resolve();
  }
}
