import {
  parseMockHistory,
  parseMockRun,
  parseMockEvent,
  type MockScenario,
  type MockRunView,
  type MockRunSummary,
} from '@ai-engineering-os/shared';

export class MockApiError extends Error {
  constructor(
    message: string,
    readonly code?: 'VERSION_CONFLICT',
  ) {
    super(message);
  }
}
export interface MockApi {
  list(signal: AbortSignal): Promise<readonly MockRunSummary[]>;
  read(runId: string, signal: AbortSignal): Promise<MockRunView>;
  create(input: { goal: string; scenario: MockScenario; requestId: string }): Promise<string>;
  cancel(
    runId: string,
    input: { expectedVersion: number; requestId: string },
  ): Promise<MockRunView>;
  subscribe(
    runId: string,
    after: number,
    onAdvance: () => void,
    onState: (state: 'live' | 'stale') => void,
  ): () => void;
}
async function request(path: string, options: RequestInit = {}): Promise<unknown> {
  const response = await fetch(`/api/mock-runs${path}`, {
    ...options,
    signal: options.signal
      ? AbortSignal.any([options.signal, AbortSignal.timeout(5000)])
      : AbortSignal.timeout(5000),
  });
  if (!response.ok) {
    if (response.status === 409) {
      const value: unknown = await response.json().catch(() => null);
      const versionConflict =
        typeof value === 'object' &&
        value !== null &&
        'code' in value &&
        value.code === 'VERSION_CONFLICT';
      throw new MockApiError(
        '状态已更新，请刷新后重试。',
        versionConflict ? 'VERSION_CONFLICT' : undefined,
      );
    }
    if (response.status === 503) throw new MockApiError('模拟服务尚未就绪，请检查数据库迁移。');
    throw new MockApiError('无法完成请求，请检查本地连接后重试。');
  }
  return response.json() as Promise<unknown>;
}
export const mockApi: MockApi = {
  async list(signal) {
    const value = parseMockHistory(await request('', { signal }));
    if (!value) throw new MockApiError('模拟历史的响应格式无效。');
    return value;
  },
  async read(runId, signal) {
    const value = parseMockRun(await request(`/${encodeURIComponent(runId)}`, { signal }));
    if (!value || value.run.id !== runId) throw new MockApiError('模拟记录的响应格式无效。');
    return value;
  },
  async create(input) {
    const value = await request('', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    if (
      typeof value !== 'object' ||
      value === null ||
      !('runId' in value) ||
      typeof value.runId !== 'string' ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value.runId)
    )
      throw new MockApiError('模拟创建响应无效。');
    return value.runId;
  },
  async cancel(runId, input) {
    const value = parseMockRun(
      await request(`/${encodeURIComponent(runId)}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      }),
    );
    if (!value || value.run.id !== runId) throw new MockApiError('停止请求的响应格式无效。');
    return value;
  },
  subscribe(runId, after, onAdvance, onState) {
    if (typeof EventSource === 'undefined') {
      onState('stale');
      return () => {};
    }
    const stream = new EventSource(
      `/api/mock-runs/${encodeURIComponent(runId)}/stream?afterSeq=${after}`,
    );
    let seq = after,
      closed = false;
    const close = () => {
      closed = true;
      stream.removeEventListener('workflow', message as EventListener);
      stream.removeEventListener('stream_error', error);
      stream.onopen = null;
      stream.onerror = null;
      stream.close();
    };
    const error = () => {
      if (!closed) {
        onState('stale');
        close();
      }
    };
    const message = (event: MessageEvent<string>) => {
      if (closed) return;
      try {
        const raw: unknown = JSON.parse(event.data);
        const value = parseMockEvent(raw);
        if (!value || value.runId !== runId) throw new MockApiError('Invalid event.');
        if (value.seq <= seq) return;
        seq = value.seq;
        onAdvance();
      } catch {
        error();
      }
    };
    stream.addEventListener('workflow', message as EventListener);
    stream.addEventListener('stream_error', error);
    stream.onopen = () => {
      onState('live');
      onAdvance();
    };
    stream.onerror = () => onState('stale');
    return close;
  },
};
