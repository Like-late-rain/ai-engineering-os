// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_SERVICE, APP_VERSION } from '@ai-engineering-os/shared';
import { App } from '../src/App.js';
import { HEALTH_POLL_MS } from '../src/health.js';

function healthFetch(implementation: typeof fetch) {
  return vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation((input, init) =>
      (typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url
      ).startsWith('/api/mock-runs')
        ? Promise.resolve(new Response('[]'))
        : implementation(input, init),
    );
}

const reply = () =>
  new Response(
    JSON.stringify({
      status: 'ok',
      service: API_SERVICE,
      version: APP_VERSION,
      milestone: 'M0-02',
    }),
  );

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('workspace health status', () => {
  it('announces an in-flight check and cancels it on unmount', () => {
    let signal: AbortSignal | null | undefined;
    healthFetch((_input, init) => {
      signal = init?.signal;
      return new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    });
    const { unmount } = render(<App />);
    expect(screen.getByRole('heading', { name: '正在检查连接' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '正在检查…' }).hasAttribute('disabled')).toBe(true);
    unmount();
    expect(signal?.aborted).toBe(true);
  });

  it('displays the real response version', async () => {
    healthFetch(() => Promise.resolve(reply()));
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'API 已连接' })).toBeTruthy();
    expect(screen.getByLabelText('API 版本').textContent).toBe(APP_VERSION);
  });

  it('replaces success with offline status, removes the version and recovers on retry', async () => {
    vi.useFakeTimers();
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(reply())
      .mockRejectedValueOnce(new Error('private-path-or-token'));
    healthFetch(fetcher);
    render(<App />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByRole('heading', { name: 'API 已连接' })).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HEALTH_POLL_MS);
    });
    expect(screen.getByRole('heading', { name: 'API 暂时不可用' })).toBeTruthy();
    expect(screen.getByLabelText('API 版本').textContent).toBe('—');
    expect(screen.queryByText('private-path-or-token')).toBeNull();
    fetcher.mockResolvedValueOnce(reply());
    fireEvent.click(screen.getByRole('button', { name: '重新检查连接' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByRole('heading', { name: 'API 已连接' })).toBeTruthy();
  });

  it('never marks malformed responses online', async () => {
    healthFetch(() => Promise.resolve(new Response('{}')));
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'API 暂时不可用' })).toBeTruthy();
    expect(screen.getByLabelText('API 版本').textContent).toBe('—');
  });
});
