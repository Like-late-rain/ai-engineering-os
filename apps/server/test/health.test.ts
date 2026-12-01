import { get, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { API_SERVICE, APP_VERSION, readLocalConfig } from '@ai-engineering-os/shared';
import { createApplication } from '../src/app.js';

let app: INestApplication;
let baseUrl: string;
const config = readLocalConfig({});

beforeAll(async () => {
  app = await createApplication(config);
  await app.listen(0, config.host);
  const server = app.getHttpServer() as Server;
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing HTTP listener.');
  expect(address.address).toBe('127.0.0.1');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await app?.close();
});

describe('real Nest HTTP health endpoint', () => {
  it('serves the public version and does not cache health responses', async () => {
    const response = await fetch(`${baseUrl}/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: 'ok',
      service: API_SERVICE,
      version: APP_VERSION,
      milestone: 'M0-02',
    });
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('allows the configured Web origin with an exact CORS response', async () => {
    const response = await fetch(`${baseUrl}/health`, { headers: { Origin: config.webOrigin } });
    expect(response.status).toBe(200);
    expect(response.headers.get('access-control-allow-origin')).toBe(config.webOrigin);
    expect(response.headers.get('access-control-allow-credentials')).toBeNull();
  });

  it('supports only read-only methods in preflight', async () => {
    const response = await fetch(`${baseUrl}/health`, {
      method: 'OPTIONS',
      headers: { Origin: config.webOrigin, 'Access-Control-Request-Method': 'GET' },
    });
    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-methods')).toBe('GET,HEAD,OPTIONS');
  });

  it.each([
    'https://attacker.test',
    'null',
    'http://127.0.0.1:3000.attacker.test',
    'http://localhost:3000',
  ])('rejects Origin %s before the controller', async (Origin) => {
    const response = await fetch(`${baseUrl}/health`, { headers: { Origin } });
    expect(response.status).toBe(403);
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
    expect(await response.text()).not.toContain(Origin);
  });

  it.each(['attacker.test', 'localhost:3100', '127.0.0.1:1'])('rejects Host %s', async (host) => {
    // fetch normalizes Host; node:http sends the exact wire header for this negative test.
    const status = await new Promise<number | undefined>((resolve, reject) => {
      get(`${baseUrl}/health`, { headers: { Host: host } }, (response) => {
        response.resume();
        resolve(response.statusCode);
      }).once('error', reject);
    });
    expect(status).toBe(403);
  });

  it('rejects cross-site fetch metadata even without Origin', async () => {
    const response = await fetch(`${baseUrl}/health`, {
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    });
    expect(response.status).toBe(403);
  });

  it('keeps health writes closed and exposes no Run collection route', async () => {
    expect((await fetch(`${baseUrl}/health`, { method: 'POST' })).status).toBe(405);
    expect((await fetch(`${baseUrl}/api/runs`)).status).toBe(404);
  });
});
