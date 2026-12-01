import { useEffect, useState } from 'react';
import type { HealthResponse } from '@ai-engineering-os/shared';
import { HEALTH_POLL_MS, requestHealth } from './health.js';

type HealthState =
  | { readonly kind: 'checking' }
  | { readonly kind: 'online'; readonly health: HealthResponse; readonly checkedAt: Date }
  | { readonly kind: 'offline' };

export function useHealth() {
  const [state, setState] = useState<HealthState>({ kind: 'checking' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | undefined;
    async function check() {
      controller = new AbortController();
      setState({ kind: 'checking' });
      try {
        const health = await requestHealth(controller.signal);
        if (active) setState({ kind: 'online', health, checkedAt: new Date() });
      } catch {
        if (active) setState({ kind: 'offline' });
      } finally {
        if (active) timer = setTimeout(() => void check(), HEALTH_POLL_MS);
      }
    }
    void check();
    return () => {
      active = false;
      controller?.abort();
      clearTimeout(timer);
    };
  }, [attempt]);

  return { state, retry: () => setAttempt((value) => value + 1) };
}
