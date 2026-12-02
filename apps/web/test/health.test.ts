// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_SERVICE, APP_VERSION } from '@ai-engineering-os/shared';
import { HEALTH_TIMEOUT_MS, requestHealth } from '../src/health.js';

const payload = { status: 'ok', service: API_SERVICE, version: APP_VERSION, milestone: 'M0-02' };

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('browser health request', () => {
  it('reads the shared contract without cache or credentials', async () => {
    const fetcher = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify(payload)));
    expect(await requestHealth(new AbortController().signal)).toEqual(payload);
    expect(fetcher).toHaveBeenCalledWith(
      '/api/health',
      expect.objectContaining({ cache: 'no-store', credentials: 'omit', redirect: 'error' }),
    );
  });

  it.each([
    [500, JSON.stringify(payload)],
    [200, '{not json'],
    [200, JSON.stringify({ status: 'ok' })],
    [200, JSON.stringify({ ...payload, service: 'other-service' })],
  ])('rejects status %i and invalid body %s', async (status, body) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(body, { status }));
    await expect(requestHealth(new AbortController().signal)).rejects.toThrow();
  });

  it('aborts a hung request after the deadline', async () => {
    vi.useFakeTimers();
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          );
        }),
    );
    const assertion = expect(requestHealth(new AbortController().signal)).rejects.toThrow(
      'Aborted',
    );
    await vi.advanceTimersByTimeAsync(HEALTH_TIMEOUT_MS);
    await assertion;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('propagates cancellation from the caller and clears its timeout', async () => {
    vi.useFakeTimers();
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('Cancelled', 'AbortError')),
          );
        }),
    );
    const controller = new AbortController();
    const assertion = expect(requestHealth(controller.signal)).rejects.toThrow('Cancelled');
    controller.abort();
    await assertion;
    expect(vi.getTimerCount()).toBe(0);
  });
});
