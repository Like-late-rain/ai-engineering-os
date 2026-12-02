import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { migrateManagedDatabase, type DatabaseScope } from '../src/index.js';
import { openConnection } from '../src/connection.js';
import { prepareManagedFile, resolveDatabaseLocation } from '../src/paths.js';

const connections = new Set<DatabaseSync>();

export function fixtureScope(): DatabaseScope {
  return { repositoryRoot: mkdtempSync(join(tmpdir(), 'ai-os-m003-')) };
}

export function emptyConnection(scope = fixtureScope()): DatabaseSync {
  const location = prepareManagedFile(scope);
  const database = openConnection(location.filename, false);
  connections.add(database);
  return database;
}

export function migratedFixture() {
  const scope = fixtureScope();
  migrateManagedDatabase(scope);
  const database = openConnection(resolveDatabaseLocation(scope).filename, false);
  connections.add(database);
  return { scope, database };
}

export function seed(database: DatabaseSync) {
  database
    .prepare('INSERT INTO projects(id, name, root_path, base_ref) VALUES (?, ?, ?, ?)')
    .run('p1', 'fixture', '/fixture-not-an-import', 'HEAD');
  database
    .prepare('INSERT INTO runs(id, project_id, goal) VALUES (?, ?, ?)')
    .run('r1', 'p1', 'test goal');
  database
    .prepare('INSERT INTO runs(id, project_id, goal) VALUES (?, ?, ?)')
    .run('r2', 'p1', 'another goal');
  database.prepare('INSERT INTO tasks(id, run_id) VALUES (?, ?)').run('t1', 'r1');
}

export function closeFixtures() {
  for (const database of connections) if (database.isOpen) database.close();
  connections.clear();
}
