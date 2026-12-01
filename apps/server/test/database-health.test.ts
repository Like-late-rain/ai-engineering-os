import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { afterEach, describe, expect, it } from 'vitest';
import { migrateManagedDatabase } from '@ai-engineering-os/db';
import { readLocalConfig } from '@ai-engineering-os/shared';
import { createApplication } from '../src/app.js';

const apps = new Set<INestApplication>();
const config = readLocalConfig({});

afterEach(async () => {
  for (const app of apps) await app.close();
  apps.clear();
});

async function api(scope: { repositoryRoot: string; databaseUrl?: string }) {
  const app = await createApplication(config, scope);
  apps.add(app);
  await app.listen(0, config.host);
  const address = (app.getHttpServer() as Server).address();
  if (!address || typeof address === 'string') throw new Error('Missing local API listener.');
  return `http://127.0.0.1:${address.port}`;
}

describe('real database readiness HTTP endpoint', () => {
  it('keeps the existing health protocol alive while an uninitialized database returns 503', async () => {
    const scope = { repositoryRoot: mkdtempSync(join(tmpdir(), 'ai-os-api-db-')) };
    const url = await api(scope);
    expect((await fetch(`${url}/health`)).status).toBe(200);
    const response = await fetch(`${url}/health/database`);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: 'not_initialized', schemaVersion: 0 });
  });

  it('reads the actual migrated SQLite schema and responds after reconnecting', async () => {
    const scope = { repositoryRoot: mkdtempSync(join(tmpdir(), 'ai-os-api-db-')) };
    const url = await api(scope);
    expect((await fetch(`${url}/health/database`)).status).toBe(503);
    const migrated = migrateManagedDatabase(scope);
    for (const attempt of [1, 2]) {
      const response = await fetch(`${url}/health/database`);
      expect(response.status, `read ${attempt}`).toBe(200);
      expect(await response.json()).toEqual({
        status: 'ready',
        schemaVersion: 2,
        sqliteVersion: migrated.sqliteVersion,
      });
    }
    expect((await fetch(`${url}/health/database`, { method: 'POST' })).status).toBe(405);
    expect((await fetch(`${url}/db/migrate`)).status).toBe(404);
  });

  it('applies the existing source guard and returns no local database paths', async () => {
    const scope = {
      repositoryRoot: mkdtempSync(join(tmpdir(), 'ai-os-api-db-')),
      databaseUrl: 'file:../private.db',
    };
    const url = await api(scope);
    const denied = await fetch(`${url}/health/database`, {
      headers: { Origin: 'https://attacker.test' },
    });
    expect(denied.status).toBe(403);
    const response = await fetch(`${url}/health/database`);
    expect(response.status).toBe(503);
    const body = await response.text();
    expect(body).toContain('DB_PATH_INVALID');
    expect(body).not.toContain(scope.repositoryRoot);
    expect(body).not.toContain('private.db');
  });
});
