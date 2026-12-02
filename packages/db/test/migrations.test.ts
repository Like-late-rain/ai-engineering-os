import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { DatabaseError, migrateManagedDatabase, readDatabaseHealth } from '../src/index.js';
import { openConnection } from '../src/connection.js';
import { migrationChecksum, runMigrations } from '../src/migrate.js';
import { migrations } from '../src/migrations/index.js';
import { resolveDatabaseLocation } from '../src/paths.js';
import { closeFixtures, emptyConnection, fixtureScope, migratedFixture, seed } from './helpers.js';

afterEach(closeFixtures);

describe('real SQLite migrations', () => {
  it('migrates a fresh database and survives a closed connection', () => {
    const scope = fixtureScope();
    expect(readDatabaseHealth(scope)).toEqual({ status: 'not_initialized', schemaVersion: 0 });
    expect(migrateManagedDatabase(scope)).toMatchObject({
      appliedVersions: [1, 2, 3, 4],
      schemaVersion: 4,
    });
    const health = readDatabaseHealth(scope);
    expect(health).toMatchObject({
      status: 'ready',
      schemaVersion: 4,
    });
    if (health.status !== 'ready') throw new Error('Database is not ready.');
    expect(health.sqliteVersion).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('repeats without changing history or business data', () => {
    const { scope, database } = migratedFixture();
    seed(database);
    const previous = database.prepare('SELECT * FROM schema_migrations ORDER BY version').all();
    const eventsBefore = database.prepare('SELECT * FROM projects').all();
    expect(migrateManagedDatabase(scope).appliedVersions).toEqual([]);
    expect(database.prepare('SELECT * FROM schema_migrations ORDER BY version').all()).toEqual(
      previous,
    );
    expect(database.prepare('SELECT * FROM projects').all()).toEqual(eventsBefore);
    database.close();
    const reopened = openConnection(resolveDatabaseLocation(scope).filename, true);
    try {
      expect(reopened.prepare('SELECT goal FROM runs WHERE id = ?').get('r1')?.goal).toBe(
        'test goal',
      );
    } finally {
      reopened.close();
    }
  });

  it('upgrades populated version two without changing existing rows or events', () => {
    const database = emptyConnection();
    runMigrations(database, migrations.slice(0, 2));
    seed(database);
    database.exec(
      "INSERT INTO workflow_events(id,run_id,seq,type,actor_json,payload_json,aggregate_version) VALUES ('legacy','r1',1,'fixture','{}','{}',0)",
    );
    const before = database.prepare('SELECT * FROM workflow_events').all();
    expect(runMigrations(database).appliedVersions).toEqual([3, 4]);
    expect(
      database
        .prepare(
          "SELECT status,version,resume_status,cancellation_requested FROM runs WHERE id='r1'",
        )
        .get(),
    ).toEqual({ status: 'CREATED', version: 0, resume_status: null, cancellation_requested: 0 });
    expect(database.prepare('SELECT * FROM workflow_events').all()).toEqual(before);
    expect(database.prepare('SELECT count(*) AS count FROM projects').get()?.count).toBe(1);
  });

  it('rolls back all DDL and history when a later migration fails', () => {
    const database = emptyConnection();
    expect(() =>
      runMigrations(database, [
        ...migrations,
        {
          version: 5,
          name: 'failure',
          sql: 'CREATE TABLE failure_sentinel(id INTEGER); INVALID SQL;',
        },
      ]),
    ).toThrow(DatabaseError);
    expect(
      database.prepare("SELECT name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'").all(),
    ).toEqual([]);
    expect(database.isTransaction).toBe(false);
  });

  it('rolls back an upgrade while preserving the previously committed schema and rows', () => {
    const database = emptyConnection();
    const first = migrations[0];
    if (!first) throw new Error('Missing first migration.');
    runMigrations(database, [first]);
    seed(database);
    expect(() =>
      runMigrations(database, [
        ...migrations,
        { version: 5, name: 'failure', sql: 'INVALID SQL;' },
      ]),
    ).toThrow();
    expect(database.prepare('SELECT version FROM schema_migrations').all()).toEqual([
      { version: 1 },
    ]);
    expect(
      database
        .prepare("SELECT name FROM sqlite_schema WHERE name = 'workflow_events_no_delete'")
        .get(),
    ).toBeUndefined();
    expect(database.prepare('SELECT id FROM projects').get()?.id).toBe('p1');
  });

  it('preserves the safe migration error when SQLite already rolled back the transaction', () => {
    const database = emptyConnection();
    let caught: unknown;
    try {
      runMigrations(database, [
        ...migrations,
        {
          version: 5,
          name: 'automatic-rollback',
          sql: `CREATE TABLE failure_sentinel(id INTEGER);
            CREATE TRIGGER abort_transaction BEFORE INSERT ON failure_sentinel
            BEGIN SELECT RAISE(ROLLBACK, 'injected rollback'); END;
            INSERT INTO failure_sentinel VALUES (1);`,
        },
      ]);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(DatabaseError);
    if (!(caught instanceof DatabaseError)) throw new Error('Missing migration error.');
    expect(caught.code).toBe('MIGRATION_FAILED');
    expect(database.isTransaction).toBe(false);
    expect(
      database.prepare("SELECT name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'").all(),
    ).toEqual([]);
  });

  it('rejects a changed applied migration checksum', () => {
    const { database } = migratedFixture();
    const changed = migrations.map((migration) =>
      migration.version === 1 ? { ...migration, sql: migration.sql + '\n-- drift' } : migration,
    );
    expect(() => runMigrations(database, changed)).toThrow('unchanged prefix');
    expect(database.prepare('SELECT count(*) AS count FROM schema_migrations').get()?.count).toBe(
      4,
    );
  });

  it('rejects unknown future history without rewriting the database', () => {
    const scope = fixtureScope();
    const database = emptyConnection(scope);
    runMigrations(database, [
      ...migrations,
      { version: 5, name: 'future', sql: 'CREATE TABLE future_table(id INTEGER) STRICT;' },
    ]);
    database.close();
    const filename = resolveDatabaseLocation(scope).filename;
    const before = readFileSync(filename);
    expect(() => migrateManagedDatabase(scope)).toThrow('unchanged prefix');
    expect(readFileSync(filename)).toEqual(before);
    expect(readDatabaseHealth(scope)).toMatchObject({
      status: 'unavailable',
      code: 'MIGRATION_HISTORY_INVALID',
    });
  });

  it('rejects non-prefix history', () => {
    const scope = fixtureScope();
    const database = emptyConnection(scope);
    database.exec(
      'CREATE TABLE schema_migrations(version INTEGER, name TEXT, checksum TEXT) STRICT;',
    );
    const second = migrations[1];
    if (!second) throw new Error('Missing second migration.');
    database
      .prepare('INSERT INTO schema_migrations VALUES (?, ?, ?)')
      .run(2, second.name, migrationChecksum(second));
    expect(() => migrateManagedDatabase(scope)).toThrow('unchanged prefix');
  });

  it('does not adopt or change an unrelated database', () => {
    const scope = fixtureScope();
    const database = emptyConnection(scope);
    database.exec(
      "CREATE TABLE unrelated_data(value TEXT) STRICT; INSERT INTO unrelated_data VALUES ('keep me');",
    );
    database.close();
    const filename = resolveDatabaseLocation(scope).filename;
    const before = readFileSync(filename);
    expect(() => migrateManagedDatabase(scope)).toThrow('not managed');
    expect(readFileSync(filename)).toEqual(before);
    expect(readDatabaseHealth(scope)).toMatchObject({
      status: 'unavailable',
      code: 'DB_UNMANAGED',
    });
  });

  it('detects missing audit guards instead of reporting ready or repairing silently', () => {
    const { scope, database } = migratedFixture();
    database.exec('DROP TRIGGER workflow_events_no_update');
    expect(readDatabaseHealth(scope)).toMatchObject({
      status: 'unavailable',
      code: 'DB_SCHEMA_INVALID',
    });
    expect(() => migrateManagedDatabase(scope)).toThrow('Required database objects');
  });

  it('reports a valid older schema as migration required', () => {
    const scope = fixtureScope();
    const database = emptyConnection(scope);
    const first = migrations[0];
    if (!first) throw new Error('Missing first migration.');
    runMigrations(database, [first]);
    expect(readDatabaseHealth(scope)).toEqual({ status: 'migration_required', schemaVersion: 1 });
  });

  it.each(
    [
      [],
      [{ version: 2, name: 'gap', sql: 'SELECT 1;' }],
      [{ version: 1, name: 'one', sql: '' }],
      [
        { version: 1, name: 'one', sql: 'SELECT 1;' },
        { version: 2, name: 'one', sql: 'SELECT 1;' },
      ],
    ].map((definitions) => ({ definitions })),
  )('rejects invalid definitions before starting a transaction %j', ({ definitions }) => {
    const database = emptyConnection();
    expect(() => runMigrations(database, definitions)).toThrow(DatabaseError);
    expect(database.isTransaction).toBe(false);
    expect(database.prepare('SELECT name FROM sqlite_schema').all()).toEqual([]);
  });

  it.each([1, 2, 3, 4])(
    'serializes two processes migrating the same fresh database (%s)',
    async () => {
      const scope = fixtureScope();
      const entry = new URL('../dist/index.js', import.meta.url).href;
      const code = `import {migrateManagedDatabase} from ${JSON.stringify(entry)}; console.log(JSON.stringify(migrateManagedDatabase({repositoryRoot:process.argv[1]})));`;
      const execute = promisify(execFile);
      const results = await Promise.all(
        [0, 1].map(async () => {
          const { stdout } = await execute(
            process.execPath,
            ['--input-type=module', '-e', code, scope.repositoryRoot],
            { timeout: 15000 },
          );
          const parsed: unknown = JSON.parse(stdout);
          if (
            typeof parsed !== 'object' ||
            parsed === null ||
            !('appliedVersions' in parsed) ||
            !Array.isArray(parsed.appliedVersions)
          )
            throw new Error('Invalid migration output.');
          return parsed.appliedVersions.length;
        }),
      );
      expect(results.sort()).toEqual([0, 4]);
      expect(readDatabaseHealth(scope)).toMatchObject({ status: 'ready', schemaVersion: 4 });
    },
    20000,
  );
});
