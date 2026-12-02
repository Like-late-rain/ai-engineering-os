import { parseHealthResponse, type HealthResponse } from '@ai-engineering-os/shared';

export const HEALTH_TIMEOUT_MS = 3000;
export const HEALTH_POLL_MS = 5000;

export async function requestHealth(signal: AbortSignal): Promise<HealthResponse> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) controller.abort();
  const timeout = setTimeout(abort, HEALTH_TIMEOUT_MS);
  try {
    const response = await fetch('/api/health', {
      signal: controller.signal,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
    });
    if (!response.ok) throw new Error('Health request failed.');
    const payload: unknown = await response.json();
    const health = parseHealthResponse(payload);
    if (!health) throw new Error('Unexpected health response.');
    return health;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
  }
}
