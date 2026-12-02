import { useCallback, useEffect, useRef, useState } from 'react';
import type { MockScenario, MockRunView, MockRunSummary } from '@ai-engineering-os/shared';
import { mockApi, MockApiError, type MockApi } from './mock-api.js';

const initialRun = () => {
  const id = new URLSearchParams(window.location.search).get('run');
  return id && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id) ? id : null;
};
const message = (error: unknown) =>
  error instanceof MockApiError ? error.message : '暂时无法读取模拟记录，请检查连接后重试。';
export function useMockWorkbench(api: MockApi = mockApi) {
  const [history, setHistory] = useState<readonly MockRunSummary[]>([]),
    [historyReady, setHistoryReady] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const [active, setActive] = useState<string | null>(initialRun),
    [view, setView] = useState<MockRunView | null>(null);
  const [error, setError] = useState<string | null>(null),
    [connection, setConnection] = useState<'connecting' | 'live' | 'stale'>('connecting');
  const [creating, setCreating] = useState(false),
    [cancelling, setCancelling] = useState(false),
    [revision, setRevision] = useState(0);
  const pendingCreate = useRef<{ fingerprint: string; requestId: string } | null>(null);
  const pendingCancel = useRef<{
    runId: string;
    expectedVersion: number;
    requestId: string;
  } | null>(null);
  const mounted = useRef(true),
    busy = useRef(false),
    generation = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    let live = true;
    void api
      .list(controller.signal)
      .then((rows) => {
        if (!live) return;
        setHistory(rows);
        setHistoryReady(true);
        setHistoryError(false);
        setActive((current) => current ?? rows[0]?.runId ?? null);
      })
      .catch((error) => {
        if (live) {
          setError(message(error));
          setHistoryReady(true);
          setHistoryError(true);
        }
      });
    return () => {
      live = false;
      controller.abort();
    };
  }, [api, revision]);
  useEffect(() => {
    const current = ++generation.current;
    if (!active) {
      setView(null);
      return;
    }
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}?run=${encodeURIComponent(active)}`,
    );
    const controller = new AbortController();
    let closed = false,
      refreshing = false,
      dirty = false,
      unsubscribe = () => {};
    setView(null);
    setError(null);
    setConnection('connecting');
    const refresh = async () => {
      if (closed) return;
      if (refreshing) {
        dirty = true;
        return;
      }
      refreshing = true;
      try {
        const next = await api.read(active, controller.signal);
        if (!closed && current === generation.current) {
          setView(next);
          setError(null);
          setHistory((rows) =>
            rows.map((row) =>
              row.runId === active
                ? { ...row, status: next.run.status, executionState: next.executionState }
                : row,
            ),
          );
        }
      } catch (error) {
        if (!closed) {
          setError(message(error));
          setConnection('stale');
        }
      } finally {
        refreshing = false;
        if (dirty && !closed) {
          dirty = false;
          void refresh();
        }
      }
    };
    void api
      .read(active, controller.signal)
      .then((next) => {
        if (closed || current !== generation.current) return;
        setView(next);
        unsubscribe = api.subscribe(
          active,
          next.lastSeq,
          () => {
            void refresh();
          },
          (state) => {
            if (!closed) setConnection(state);
          },
        );
      })
      .catch((error) => {
        if (!closed) {
          setError(message(error));
          setConnection('stale');
        }
      });
    return () => {
      closed = true;
      controller.abort();
      unsubscribe();
    };
  }, [api, active, revision]);
  const select = useCallback((runId: string) => {
    pendingCancel.current = null;
    setActive(runId);
    setError(null);
  }, []);
  const refresh = useCallback(() => {
    setRevision((value) => value + 1);
  }, []);
  async function create(goal: string, scenario: MockScenario) {
    if (busy.current) return;
    busy.current = true;
    setCreating(true);
    setError(null);
    const fingerprint = JSON.stringify({ goal, scenario });
    if (pendingCreate.current?.fingerprint !== fingerprint)
      pendingCreate.current = { fingerprint, requestId: crypto.randomUUID() };
    const requestId = pendingCreate.current.requestId;
    try {
      const runId = await api.create({ goal, scenario, requestId });
      if (!mounted.current) return;
      pendingCreate.current = null;
      select(runId);
      setRevision((value) => value + 1);
    } catch (error) {
      if (mounted.current) setError(message(error));
    } finally {
      busy.current = false;
      if (mounted.current) setCreating(false);
    }
  }
  async function cancel() {
    if (!view || cancelling) return;
    setCancelling(true);
    setError(null);
    const id = view.run.id;
    const current = generation.current;
    if (pendingCancel.current?.runId !== id)
      pendingCancel.current = {
        runId: id,
        expectedVersion: view.run.version,
        requestId: crypto.randomUUID(),
      };
    let command = pendingCancel.current;
    try {
      let next: MockRunView;
      try {
        next = await api.cancel(id, {
          expectedVersion: command.expectedVersion,
          requestId: command.requestId,
        });
      } catch (error) {
        if (!(error instanceof MockApiError && error.code === 'VERSION_CONFLICT')) throw error;
        const latest = await api.read(id, AbortSignal.timeout(5000));
        if (
          latest.run.cancellationRequested ||
          ['COMPLETED', 'FAILED', 'CANCELLED'].includes(latest.run.status)
        )
          next = latest;
        else {
          command = { ...command, expectedVersion: latest.run.version };
          pendingCancel.current = command;
          next = await api.cancel(id, {
            expectedVersion: command.expectedVersion,
            requestId: command.requestId,
          });
        }
      }
      if (mounted.current && generation.current === current) {
        setView(next);
        pendingCancel.current = null;
      }
    } catch (error) {
      if (mounted.current && generation.current === current) {
        setError(message(error));
        pendingCancel.current = null;
        refresh();
      }
    } finally {
      if (mounted.current) setCancelling(false);
    }
  }
  return {
    history,
    historyReady,
    historyError,
    active,
    view,
    error,
    connection,
    creating,
    cancelling,
    select,
    refresh,
    create,
    cancel,
  };
}
