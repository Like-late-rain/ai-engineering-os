import type { Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { createWorkflowStore, migrateManagedDatabase } from '@ai-engineering-os/db';
import { readLocalConfig } from '@ai-engineering-os/shared';
import { createApplication } from '../src/app.js';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const apps = new Set<INestApplication>();
const connections = new Set<DatabaseSync>();
const config = readLocalConfig({});
afterEach(async () => {
  for (const app of apps) await app.close();
  apps.clear();
  for (const database of connections) database.close();
  connections.clear();
});
async function fixture() {
  const scope = { repositoryRoot: mkdtempSync(join(tmpdir(), 'ai-os-http-workflow-')) };
  migrateManagedDatabase(scope);
  const database = new DatabaseSync(join(scope.repositoryRoot, 'data/ai-engineering-os.db'));
  connections.add(database);
  database.exec(
    "INSERT INTO projects(id,name,root_path,base_ref) VALUES ('p1','fixture','/fixture-not-an-import','HEAD'); INSERT INTO runs(id,project_id,goal) VALUES ('r1','p1','test goal'); INSERT INTO tasks(id,run_id) VALUES ('t1','r1');",
  );
  const db = { scope, database };
  const app = await createApplication(config, db.scope);
  apps.add(app);
  await app.listen(0, config.host);
  const address = (app.getHttpServer() as Server).address();
  if (!address || typeof address === 'string') throw new Error('Missing listener.');
  const url = `http://127.0.0.1:${address.port}`;
  const post = (
    body: unknown,
    headers: Record<string, string> = {
      Origin: config.webOrigin,
      'Content-Type': 'application/json',
    },
  ) => fetch(`${url}/runs/r1/actions`, { method: 'POST', headers, body: JSON.stringify(body) });
  return { ...db, url, post, view: () => createWorkflowStore(db.scope).read('r1', 0, 100) };
}
const plan = { action: 'plan', expectedVersion: 0, requestId: 'plan-1' };
describe('real HTTP workflow commands and trusted local identity', () => {
  it('creates a real atomic transition with the fixed server Owner and exposes persisted reads', async () => {
    const f = await fixture();
    const response = await f.post(plan, {
      'Content-Type': 'application/json',
      Origin: config.webOrigin,
      'X-Actor-Role': 'SYSTEM',
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      replayed: false,
      event: { actor: { id: 'local-owner', role: 'OWNER' }, seq: 1, aggregateVersion: 1 },
    });
    const view = await fetch(`${f.url}/runs/r1`);
    expect(view.status).toBe(200);
    const body = await view.text();
    expect(body).not.toContain('/fixture-not-an-import');
    expect(body).not.toContain(f.scope.repositoryRoot);
    expect((await fetch(`${f.url}/runs/r1/tasks`)).status).toBe(200);
    const events = await fetch(`${f.url}/runs/r1/events?afterSeq=0&limit=1`);
    expect(events.status).toBe(200);
    expect(await events.json()).toHaveLength(1);
    expect((await fetch(`${f.url}/runs/r1/events?afterSeq=1`)).status).toBe(200);
    expect((await f.post(plan)).status).toBe(200);
    expect(f.view().events).toHaveLength(1);
  });
  it('maps stale versions, illegal transitions, authority and missing evidence to explicit errors', async () => {
    const f = await fixture();
    expect((await f.post(plan)).status).toBe(200);
    const before = f.view();
    for (const [body, status, code] of [
      [{ ...plan, requestId: 'stale' }, 409, 'VERSION_CONFLICT'],
      [{ ...plan, expectedVersion: 1, requestId: 'edge' }, 409, 'INVALID_TRANSITION'],
      [{ action: 'ready', expectedVersion: 1, requestId: 'forged-lead' }, 403, 'FORBIDDEN'],
      [{ action: 'pause', expectedVersion: 1, requestId: 'no-proof' }, 409, 'PRECONDITION_FAILED'],
      [{ action: 'made-up', expectedVersion: 1, requestId: 'invalid' }, 400, 'INVALID_COMMAND'],
    ] as const) {
      const response = await f.post(body);
      expect(response.status).toBe(status);
      expect(await response.json()).toMatchObject({ code });
      expect(f.view()).toEqual(before);
    }
  });
  it.each([
    'role',
    'actor',
    'targetStatus',
    'verificationPassed',
    'leadReviewPassed',
    'safeToStop',
    'evidenceMode',
    'taskId',
  ])('rejects untrusted %s fields before mutation', async (field) => {
    const f = await fixture();
    const before = f.view();
    expect((await f.post({ ...plan, [field]: 'forged' })).status).toBe(400);
    expect(f.view()).toEqual(before);
  });
  it.each([
    [{ 'Content-Type': 'application/json' }, 403],
    [{ 'Content-Type': 'application/json', Origin: 'https://attacker.test' }, 403],
    [{ 'Content-Type': 'text/plain', Origin: config.webOrigin }, 415],
    [
      {
        'Content-Type': 'application/json',
        Origin: config.webOrigin,
        'Sec-Fetch-Site': 'cross-site',
      },
      403,
    ],
  ] as const)('rejects unsafe write headers %j', async (headers, status) => {
    const f = await fixture();
    const before = f.view();
    expect((await f.post(plan, headers)).status).toBe(status);
    expect(f.view()).toEqual(before);
  });
  it('keeps all other writes closed and exposes no Worker or report escalation route', async () => {
    const f = await fixture();
    for (const path of ['/health', '/runs/r1/tasks/t1/actions', '/owner_report', '/db/migrate']) {
      expect(
        (
          await fetch(f.url + path, {
            method: 'POST',
            headers: { Origin: config.webOrigin, 'Content-Type': 'application/json' },
            body: '{}',
          })
        ).status,
      ).toBe(405);
    }
  });
  it('rejects invalid bodies, pagination and missing Run identifiers without writes', async () => {
    const f = await fixture();
    const before = f.view();
    for (const body of [
      null,
      [],
      { ...plan, expectedVersion: -1 },
      { ...plan, expectedVersion: '0' },
      { ...plan, requestId: '../escape' },
    ])
      expect((await f.post(body)).status).toBe(400);
    expect((await fetch(`${f.url}/runs/r1/events?limit=201`)).status).toBe(400);
    expect((await fetch(`${f.url}/runs/r1/events?afterSeq=1&afterSeq=2`)).status).toBe(400);
    expect((await fetch(`${f.url}/runs/absent`)).status).toBe(404);
    expect(f.view()).toEqual(before);
  });
  it('records an Owner cancellation request without claiming the Run is stopped', async () => {
    const f = await fixture();
    const response = await f.post({
      action: 'request_cancel',
      expectedVersion: 0,
      requestId: 'cancel',
      reason: 'Owner requested stop',
    });
    expect(response.status).toBe(200);
    expect(f.view().run).toMatchObject({
      status: 'CREATED',
      cancellationRequested: true,
      version: 1,
    });
    expect(f.view().events[0]?.type).toBe('run.cancellation_requested');
  });
});
