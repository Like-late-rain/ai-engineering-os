import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { migrateManagedDatabase, type DatabaseScope } from '@ai-engineering-os/db';
import { MockAgentRuntime } from '@ai-engineering-os/agent-runtimes';
import {
  parseMockEvent,
  parseMockRun,
  readLocalConfig,
  type MockRunView,
  type WorkflowEvent,
} from '@ai-engineering-os/shared';
import { createApplication } from '../src/app.js';

const apps = new Set<INestApplication>();
const config = readLocalConfig({});
const immediate = () => Promise.resolve();
afterEach(async () => {
  for (const app of apps) await app.close();
  apps.clear();
});
async function server(
  scope?: DatabaseScope,
  options: Parameters<typeof createApplication>[3] = { pause: immediate },
) {
  const target = scope ?? { repositoryRoot: mkdtempSync(join(tmpdir(), 'ai-os-m005-http-')) };
  if (!scope) migrateManagedDatabase(target);
  const app = await createApplication(config, target, undefined, options);
  apps.add(app);
  await app.listen(0, config.host);
  const address = (app.getHttpServer() as Server).address();
  if (!address || typeof address === 'string') throw new Error('Missing listener.');
  const url = `http://127.0.0.1:${address.port}`;
  const post = (
    path: string,
    body: unknown,
    headers: Record<string, string> = {
      Origin: config.webOrigin,
      'Content-Type': 'application/json',
    },
  ) => fetch(url + path, { method: 'POST', headers, body: JSON.stringify(body) });
  async function create(scenario = 'success', requestId: string = randomUUID()) {
    const response = await post('/mock-runs', { goal: 'HTTP 验收：明确模拟', scenario, requestId });
    expect(response.status).toBe(201);
    const value: unknown = await response.json();
    if (
      typeof value !== 'object' ||
      value === null ||
      !('runId' in value) ||
      typeof value.runId !== 'string'
    )
      throw new Error('Missing simulation ID.');
    return value.runId;
  }
  async function view(id: string): Promise<MockRunView> {
    const response = await fetch(`${url}/mock-runs/${id}`);
    expect(response.status).toBe(200);
    const parsed = parseMockRun(await response.json());
    if (!parsed) throw new Error('Invalid simulation view.');
    return parsed;
  }
  async function settled(id: string) {
    let last: MockRunView | undefined;
    await vi.waitFor(
      async () => {
        last = await view(id);
        expect(['COMPLETED', 'FAILED', 'CANCELLED'].includes(last.run.status)).toBe(true);
      },
      { timeout: 4000, interval: 30 },
    );
    if (!last) throw new Error('Missing final view.');
    return last;
  }
  return { app, scope: target, url, post, create, view, settled };
}
async function frames(response: Response, expected: number): Promise<WorkflowEvent[]> {
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toContain('text/event-stream');
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Missing SSE body.');
  const decoder = new TextDecoder();
  const events: WorkflowEvent[] = [];
  let buffered = '';
  const timer = setTimeout(() => {
    void reader.cancel();
  }, 3000);
  try {
    while (events.length < expected) {
      const chunk = await reader.read();
      if (chunk.done) break;
      const bytes: unknown = chunk.value;
      if (!(bytes instanceof Uint8Array)) throw new Error('SSE transport did not return bytes.');
      buffered += decoder.decode(bytes, { stream: true });
      let at: number;
      while ((at = buffered.indexOf('\n\n')) >= 0) {
        const block = buffered.slice(0, at);
        buffered = buffered.slice(at + 2);
        const data = block.split('\n').find((line) => line.startsWith('data: '));
        if (!block.includes('event: workflow') || !data) continue;
        const raw: unknown = JSON.parse(data.slice(6));
        const event = parseMockEvent(raw);
        if (!event) throw new Error('Invalid durable SSE event.');
        events.push(event);
      }
    }
  } finally {
    clearTimeout(timer);
    await reader.cancel();
  }
  expect(events.length).toBe(expected);
  return events;
}
describe('real local Mock API, reports and durable SSE', () => {
  it('creates a simulation, saves a Lead-only report and verifies the exported bytes', async () => {
    const s = await server();
    const id = await s.create();
    const view = await s.settled(id);
    expect(view.run.status).toBe('COMPLETED');
    const response = await fetch(`${s.url}/mock-runs/${id}/report`);
    expect(response.status).toBe(200);
    const bytes = await response.text();
    expect(response.headers.get('x-artifact-sha256')).toBe(
      createHash('sha256').update(bytes).digest('hex'),
    );
    expect(JSON.parse(bytes)).toMatchObject({
      simulated: true,
      commandsExecuted: [],
      commandExitCode: null,
      issuedBy: { role: 'LEAD' },
    });
    expect((await fetch(`${s.url}/mock-runs`)).status).toBe(200);
    const raw = await (await fetch(`${s.url}/mock-runs/${id}`)).text();
    expect(raw).not.toContain(s.scope.repositoryRoot);
    const rawView: unknown = JSON.parse(raw);
    expect(typeof rawView === 'object' && rawView !== null && 'driverId' in rawView).toBe(false);
  });
  it.each(['worker_failure', 'verification_failure', 'report_violation'])(
    'exposes failure and refuses a successful report for %s',
    async (scenario) => {
      const s = await server();
      const id = await s.create(scenario);
      const view = await s.settled(id);
      expect(view.run.status).toBe('FAILED');
      expect(view.report).toBeNull();
      expect((await fetch(`${s.url}/mock-runs/${id}/report`)).status).toBe(409);
    },
  );
  it('refuses Worker/header/JSON role escalation on the report route', async () => {
    const s = await server();
    const id = await s.create();
    await s.settled(id);
    expect(
      (
        await s.post(
          `/mock-runs/${id}/report`,
          {},
          {
            Origin: config.webOrigin,
            'Content-Type': 'application/json',
            'X-Actor-Role': 'WORKER',
          },
        )
      ).status,
    ).toBe(403);
    expect((await s.post(`/mock-runs/${id}/report`, { role: 'LEAD' })).status).toBe(400);
    expect((await s.post('/owner_report', { role: 'LEAD' })).status).toBe(405);
  });
  it('rejects untrusted write origins and fields before creating a Run', async () => {
    const s = await server();
    const body = { goal: 'mock', scenario: 'success', requestId: 'one' };
    expect((await s.post('/mock-runs', { ...body, actor: { role: 'SYSTEM' } })).status).toBe(400);
    expect((await s.post('/mock-runs', body, { 'Content-Type': 'application/json' })).status).toBe(
      403,
    );
    expect(
      (
        await s.post('/mock-runs', body, {
          'Content-Type': 'application/json',
          Origin: 'https://untrusted.invalid',
        })
      ).status,
    ).toBe(403);
    expect((await s.post('/mock-runs', { ...body, scenario: 'real-model' })).status).toBe(400);
    expect(await (await fetch(`${s.url}/mock-runs`)).json()).toEqual([]);
  });
  it('uses durable IDs to replay creation without executing another simulation', async () => {
    const s = await server();
    const first = await s.create('success', 'same-request');
    const before = await s.settled(first);
    const second = await s.create('success', 'same-request');
    expect(second).toBe(first);
    expect((await s.view(first)).lastSeq).toBe(before.lastSeq);
    expect(
      (
        await s.post('/mock-runs', {
          goal: 'changed',
          scenario: 'success',
          requestId: 'same-request',
        })
      ).status,
    ).toBe(409);
  });
  it('replays SSE from Last-Event-ID without duplicate sequence numbers', async () => {
    const s = await server();
    const id = await s.create();
    const view = await s.settled(id);
    const cursor = 5;
    const response = await fetch(`${s.url}/mock-runs/${id}/stream?afterSeq=0`, {
      headers: { 'Last-Event-ID': String(cursor) },
    });
    expect(response.headers.get('cache-control')).toBe('no-store');
    const events = await frames(response, view.lastSeq - cursor);
    expect(events.map((event) => event.seq)).toEqual(
      Array.from({ length: view.lastSeq - cursor }, (_, i) => i + cursor + 1),
    );
  });
  it('streams a newly committed cancellation after the connection opens', async () => {
    const s = await server(undefined, { pause: () => new Promise<void>(() => {}) });
    const id = await s.create();
    const before = await s.view(id);
    const stream = await fetch(`${s.url}/mock-runs/${id}/stream?afterSeq=${before.lastSeq}`);
    const stopped = await s.post(`/mock-runs/${id}/cancel`, {
      expectedVersion: before.run.version,
      requestId: 'stop-live',
    });
    expect(stopped.status).toBe(200);
    const after = await s.view(id);
    expect(after.run.status).toBe('CANCELLED');
    const events = await frames(stream, after.lastSeq - before.lastSeq);
    expect(events.some((event) => event.type === 'run.cancellation_requested')).toBe(true);
    expect(events.at(-1)?.type).toBe('mock.finished');
  });
  it('bounds streams and releases their resources after disconnect', async () => {
    const s = await server();
    const id = await s.create();
    const view = await s.settled(id);
    const url = `${s.url}/mock-runs/${id}/stream?afterSeq=${view.lastSeq}`;
    const responses = await Promise.all([0, 1, 2, 3].map(() => fetch(url)));
    expect(responses.every((response) => response.status === 200)).toBe(true);
    expect((await fetch(url)).status).toBe(429);
    await responses[0]?.body?.cancel();
    await vi.waitFor(
      async () => {
        const reopened = await fetch(url);
        const status = reopened.status;
        await reopened.body?.cancel();
        expect(status).toBe(200);
      },
      { timeout: 2000 },
    );
    for (const response of responses.slice(1)) await response.body?.cancel();
  });
  it('rejects invalid cursors before opening a stream', async () => {
    const s = await server();
    const id = await s.create();
    await s.settled(id);
    expect((await fetch(`${s.url}/mock-runs/${id}/stream?afterSeq=-1`)).status).toBe(400);
    expect((await fetch(`${s.url}/mock-runs/${id}/stream?afterSeq=999999`)).status).toBe(400);
    expect(
      (await fetch(`${s.url}/mock-runs/${id}/stream`, { headers: { 'Last-Event-ID': 'NaN' } }))
        .status,
    ).toBe(400);
  });
  it('reopens persisted history after an actual server restart without starting Runtime again', async () => {
    const first = await server();
    const id = await first.create();
    const before = await first.settled(id);
    await first.app.close();
    apps.delete(first.app);
    const runtime = new MockAgentRuntime({ newId: randomUUID, pause: immediate });
    const start = vi.spyOn(runtime, 'start');
    const second = await server(first.scope, { pause: immediate, runtime });
    const after = await second.view(id);
    expect(after.run.status).toBe('COMPLETED');
    expect(after.report?.sha256).toBe(before.report?.sha256);
    expect(after.lastSeq).toBe(before.lastSeq);
    expect(start).not.toHaveBeenCalled();
  });
});
