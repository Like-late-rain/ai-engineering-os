import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID, createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, URL } from 'node:url';
import { TextDecoder } from 'node:util';
import { migrateManagedDatabase } from '@ai-engineering-os/db';
import { parseMockHistory, parseMockRun } from '@ai-engineering-os/shared';

// Development acceptance harness, not an application tool executor.
const root = fileURLToPath(new URL('../', import.meta.url));
const mode = process.argv[2] ?? 'dev';
assert.ok(mode === 'dev' || mode === 'preview', 'Use dev or preview.');
const fixture = `m0-06-${randomUUID()}`;
const databaseUrl = `file:./data/${fixture}/smoke.db`;
const evidenceDirectory = join(root, 'data', fixture);
const scope = { repositoryRoot: root, databaseUrl };
const first = migrateManagedDatabase(scope);
assert.deepEqual(first.appliedVersions, [1, 2, 3, 4]);
assert.deepEqual(migrateManagedDatabase(scope).appliedVersions, []);

/** Reserve both sockets together so the two ephemeral ports cannot be identical. */
async function ports() {
  const listeners = [createServer(), createServer()];
  try {
    await Promise.all(
      listeners.map(
        (server) =>
          new Promise((resolve, reject) => {
            server.once('error', reject);
            server.listen(0, '127.0.0.1', () => resolve(undefined));
          }),
      ),
    );
    return listeners.map((server) => {
      const address = server.address();
      assert.ok(address && typeof address !== 'string');
      return address.port;
    });
  } finally {
    await Promise.all(
      listeners.map(
        (server) =>
          new Promise((resolve, reject) => {
            if (!server.listening) return resolve(undefined);
            server.close((error) => (error ? reject(error) : resolve(undefined)));
          }),
      ),
    );
  }
}
const [apiPort, webPort] = await ports();
assert.ok(apiPort && webPort && apiPort !== webPort);
const api = `http://127.0.0.1:${apiPort}`;
const web = `http://127.0.0.1:${webPort}`;
const env = {
  ...process.env,
  COREPACK_ENABLE_NETWORK: '0',
  HOST: '127.0.0.1',
  API_PORT: String(apiPort),
  WEB_PORT: String(webPort),
  DATABASE_URL: databaseUrl,
};
const interrupted = new AbortController();

function launch() {
  const child = spawn(process.execPath, ['scripts/serve.mjs', mode], {
    cwd: root,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  /** @param {unknown} chunk */
  const collect = (chunk) => {
    // Retain only bounded application startup output, never environment values.
    output = (output + String(chunk)).slice(-65536);
  };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  const closed = new Promise((resolve) => {
    child.once('error', () => resolve(1));
    child.once('close', (code) => resolve(code ?? 1));
  });
  return { child, closed, output: () => output };
}
/** @param {ReturnType<typeof launch>} processHandle */
async function stop(processHandle) {
  if (processHandle.child.exitCode === null) processHandle.child.kill('SIGTERM');
  const deadline = new AbortController();
  try {
    const result = await Promise.race([
      processHandle.closed,
      delay(10000, 'timeout', { signal: deadline.signal }),
    ]);
    if (result === 'timeout') {
      processHandle.child.kill('SIGKILL');
      await processHandle.closed;
      throw new Error('The owned local launcher did not stop before its deadline.');
    }
    assert.equal(result, 0, 'Owned launcher must stop gracefully.');
  } finally {
    deadline.abort();
  }
}
/** @param {string} path @param {RequestInit} [options] */
async function request(path, options) {
  return fetch(web + path, {
    ...options,
    signal: AbortSignal.any([AbortSignal.timeout(3000), interrupted.signal]),
  });
}
/** @param {string} path @param {unknown} body */
async function post(path, body) {
  return request(path, {
    method: 'POST',
    headers: { Origin: web, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}
/** @template T @param {() => Promise<T | undefined>} inspect */
async function until(inspect) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    interrupted.signal.throwIfAborted();
    const value = await inspect();
    if (value !== undefined) return value;
    await delay(100);
  }
  throw new Error('Local acceptance condition timed out.');
}
/** @param {string} id */
async function view(id) {
  const response = await request(`/api/mock-runs/${id}`);
  assert.equal(response.status, 200);
  const parsed = parseMockRun(await response.json());
  assert.ok(parsed, 'A real simulation response must match the DTO.');
  return parsed;
}
/** @param {string} scenario */
async function create(scenario) {
  const response = await post('/api/mock-runs', {
    goal: `[M0-06 isolated acceptance] ${scenario}`,
    scenario,
    requestId: randomUUID(),
  });
  assert.equal(response.status, 201);
  const result = await response.json();
  assert.ok(result && typeof result === 'object' && 'runId' in result);
  assert.ok(typeof result.runId === 'string');
  return result.runId;
}
/** @param {string} id @param {string} expected */
async function settled(id, expected) {
  const result = await until(async () => {
    const current = await view(id);
    return ['COMPLETED', 'FAILED', 'CANCELLED'].includes(current.run.status) ? current : undefined;
  });
  assert.equal(result.run.status, expected);
  return result;
}
async function ready() {
  await until(async () => {
    try {
      const response = await request('/api/health');
      return response.ok ? true : undefined;
    } catch {
      return undefined;
    }
  });
  const health = await request('/api/health/database');
  assert.equal(health.status, 200);
  const value = await health.json();
  assert.ok(value && typeof value === 'object' && 'schemaVersion' in value);
  assert.equal(value.schemaVersion, 4);
  const page = await request('/');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<div id="root"><\/div>/);
  return value;
}

let running = launch();
const logs = [];
/** @type {Record<string, unknown> | undefined} */
let result;
const interrupt = () => {
  interrupted.abort();
  running.child.kill('SIGTERM');
};
process.once('SIGINT', interrupt);
process.once('SIGTERM', interrupt);
try {
  const health = await ready();
  const successful = await settled(await create('success'), 'COMPLETED');
  assert.ok(successful.report);
  assert.equal(successful.report.content.simulated, true);
  assert.deepEqual(successful.report.content.commandsExecuted, []);
  assert.equal(successful.report.content.commandExitCode, null);
  const exported = await request(`/api/mock-runs/${successful.run.id}/report`);
  assert.equal(exported.status, 200);
  const bytes = await exported.text();
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  assert.equal(sha256, successful.report.sha256);
  assert.equal(exported.headers.get('x-artifact-sha256'), sha256);
  assert.deepEqual(JSON.parse(bytes), successful.report.content);

  const replay = await request(
    `/api/mock-runs/${successful.run.id}/stream?afterSeq=${successful.lastSeq - 1}`,
  );
  assert.equal(replay.status, 200);
  const reader = replay.body?.getReader();
  assert.ok(reader);
  try {
    let text = '';
    await until(async () => {
      const part = await reader.read();
      assert.equal(part.done, false);
      text += new TextDecoder().decode(part.value);
      return text.includes(`id: ${successful.lastSeq}\n`) ? true : undefined;
    });
  } finally {
    await reader.cancel();
  }
  const failed = await settled(await create('verification_failure'), 'FAILED');
  assert.equal(failed.report, null);
  const cancelId = await create('success');
  const beforeCancel = await view(cancelId);
  const cancellation = await post(`/api/mock-runs/${cancelId}/cancel`, {
    expectedVersion: beforeCancel.run.version,
    requestId: randomUUID(),
  });
  assert.equal(cancellation.status, 200);
  const cancelled = await settled(cancelId, 'CANCELLED');
  assert.equal(cancelled.report, null);
  assert.equal((await post(`/api/mock-runs/${successful.run.id}/report`, {})).status, 403);
  assert.equal(
    (
      await request('/api/mock-runs', {
        method: 'POST',
        headers: { Origin: 'https://untrusted.invalid', 'Content-Type': 'application/json' },
        body: '{}',
      })
    ).status,
    403,
  );
  const history = parseMockHistory(await (await request('/api/mock-runs')).json());
  assert.ok(history);
  assert.equal(history.length, 3);
  await stop(running);
  logs.push(running.output());
  running = launch();
  await ready();
  assert.deepEqual(parseMockHistory(await (await request('/api/mock-runs')).json()), history);
  for (const previous of [successful, failed, cancelled]) {
    const current = await view(previous.run.id);
    assert.equal(current.run.status, previous.run.status);
    assert.equal(current.lastSeq, previous.lastSeq);
  }
  result = {
    task: 'M0-06',
    mode,
    node: process.version,
    databaseUrl,
    api,
    web,
    health,
    migrations: first.appliedVersions,
    repeatMigrations: [],
    runs: [successful, failed, cancelled].map((run) => ({
      id: run.run.id,
      status: run.run.status,
      events: run.lastSeq,
    })),
    reportSha256: sha256,
    sseReplay: true,
    restartHistoryUnchanged: true,
    ownerReportRejected: true,
    untrustedOriginRejected: true,
    exitCode: 0,
  };
} finally {
  try {
    await stop(running);
  } finally {
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', interrupt);
    logs.push(running.output());
    await writeFile(join(evidenceDirectory, 'startup.log'), logs.join('\n--- restart ---\n'));
  }
  // Keep the explicitly created database/evidence; never delete user data.
}
assert.ok(result);
await writeFile(join(evidenceDirectory, 'result.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result, null, 2));
