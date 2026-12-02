// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockApi, MockApiError } from '../src/mock-api.js';
import { mockView } from './mock-fixtures.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
describe('Mock HTTP and SSE client boundaries', () => {
  it('rejects malformed or unsimulated snapshots before they can render success', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ...mockView('x', 'COMPLETED'), simulated: false })),
    );
    await expect(mockApi.read('x', new AbortController().signal)).rejects.toBeInstanceOf(
      MockApiError,
    );
  });
  it('does not expose arbitrary server/private errors', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('private-key-or-path', { status: 500 }),
    );
    await expect(mockApi.list(new AbortController().signal)).rejects.toThrow('无法完成请求');
  });
  it('deduplicates reconnect frames and closes invalid/cross-Run streams', () => {
    const sources: FakeSource[] = [];
    class FakeSource extends EventTarget {
      closed = false;
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(readonly url: string) {
        super();
        sources.push(this);
      }
      close() {
        this.closed = true;
      }
    }
    vi.stubGlobal('EventSource', FakeSource);
    const advance = vi.fn(),
      state = vi.fn();
    const close = mockApi.subscribe('run-one', 1, advance, state);
    const source = sources[0];
    if (!source) throw new Error('Missing stream.');
    source.onopen?.();
    const event = { ...mockView().events[0], id: 'event-next', seq: 2 };
    source.dispatchEvent(new MessageEvent('workflow', { data: JSON.stringify(event) }));
    source.dispatchEvent(new MessageEvent('workflow', { data: JSON.stringify(event) }));
    expect(advance).toHaveBeenCalledTimes(2);
    source.dispatchEvent(
      new MessageEvent('workflow', { data: JSON.stringify({ ...event, runId: 'other', seq: 3 }) }),
    );
    expect(source.closed).toBe(true);
    expect(state).toHaveBeenLastCalledWith('stale');
    close();
    source.dispatchEvent(
      new MessageEvent('workflow', { data: JSON.stringify({ ...event, seq: 4 }) }),
    );
    expect(advance).toHaveBeenCalledTimes(2);
  });
});
