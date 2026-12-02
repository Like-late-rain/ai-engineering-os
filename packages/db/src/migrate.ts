import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { DatabaseError } from './errors.js';
import { migrations } from './migrations/index.js';
import type { Migration } from './migrations/types.js';

interface AppliedMigration {
  readonly version: number;
  readonly name: string;
  readonly checksum: string;
}

export interface MigrationResult {
  readonly appliedVersions: readonly number[];
  readonly schemaVersion: number;
  readonly sqliteVersion: string;
}

const ledgerSql = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY CHECK (version >= 1),
  name TEXT NOT NULL UNIQUE,
  checksum TEXT NOT NULL CHECK (length(checksum) = 64 AND checksum NOT GLOB '*[^0-9a-f]*'),
  applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE TRIGGER IF NOT EXISTS schema_migrations_no_update BEFORE UPDATE ON schema_migrations
BEGIN SELECT RAISE(ABORT, 'schema_migrations are append-only'); END;
CREATE TRIGGER IF NOT EXISTS schema_migrations_no_delete BEFORE DELETE ON schema_migrations
BEGIN SELECT RAISE(ABORT, 'schema_migrations are append-only'); END;
CREATE TRIGGER IF NOT EXISTS schema_migrations_no_replace BEFORE INSERT ON schema_migrations
WHEN EXISTS (SELECT 1 FROM schema_migrations WHERE version = NEW.version OR name = NEW.name)
BEGIN SELECT RAISE(ABORT, 'schema_migrations are append-only'); END;
`;

const requiredTables = ['projects', 'runs', 'tasks', 'workflow_events', 'approvals', 'artifacts'];
const requiredIndexes = [
  'idx_tasks_run_status',
  'idx_tasks_lease_expires_at',
  'idx_workflow_events_run_created_at',
];
const ledgerGuards = [
  'schema_migrations_no_update',
  'schema_migrations_no_delete',
  'schema_migrations_no_replace',
];
const eventGuards = [
  'workflow_events_no_update',
  'workflow_events_no_delete',
  'workflow_events_no_replace',
];

export function migrationChecksum(migration: Migration): string {
  return createHash('sha256')
    .update(`${migration.version}\0${migration.name}\0${migration.sql}`)
    .digest('hex');
}

function validateDefinitions(definitions: readonly Migration[]) {
  if (definitions.length === 0)
    throw new DatabaseError('MIGRATION_DEFINITION_INVALID', 'A migration sequence is required.');
  const names = new Set<string>();
  for (const [index, definition] of definitions.entries()) {
    if (
      definition.version !== index + 1 ||
      !/^[a-zA-Z0-9_-]+$/.test(definition.name) ||
      names.has(definition.name) ||
      definition.sql.trim() === ''
    ) {
      throw new DatabaseError(
        'MIGRATION_DEFINITION_INVALID',
        'Migrations must have unique names and contiguous versions starting at one.',
      );
    }
    names.add(definition.name);
  }
}

export function hasLedger(database: DatabaseSync): boolean {
  return (
    database
      .prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'schema_migrations'")
      .get() !== undefined
  );
}

export function assertManagedOrEmpty(database: DatabaseSync): void {
  const rows = database
    .prepare("SELECT name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'")
    .all();
  if (!hasLedger(database) && rows.length > 0)
    throw new DatabaseError(
      'DB_UNMANAGED',
      'The existing database is not managed by this application.',
    );
}

export function readHistory(
  database: DatabaseSync,
  definitions: readonly Migration[] = migrations,
): readonly AppliedMigration[] {
  validateDefinitions(definitions);
  if (!hasLedger(database)) return [];
  let history: AppliedMigration[];
  try {
    history = database
      .prepare('SELECT version, name, checksum FROM schema_migrations ORDER BY version')
      .all()
      .map((row) => {
        if (
          typeof row.version !== 'number' ||
          !Number.isSafeInteger(row.version) ||
          typeof row.name !== 'string' ||
          typeof row.checksum !== 'string'
        )
          throw new Error('Invalid migration row.');
        return { version: row.version, name: row.name, checksum: row.checksum };
      });
  } catch (error) {
    throw new DatabaseError('MIGRATION_HISTORY_INVALID', 'Migration history cannot be read.', {
      cause: error,
    });
  }
  for (const [index, applied] of history.entries()) {
    const expected = definitions[index];
    if (
      !expected ||
      applied.version !== expected.version ||
      applied.name !== expected.name ||
      applied.checksum !== migrationChecksum(expected)
    ) {
      throw new DatabaseError(
        'MIGRATION_HISTORY_INVALID',
        'Migration history is not an unchanged prefix of the known migrations.',
      );
    }
  }
  return history;
}

export function verifySchemaObjects(database: DatabaseSync, version: number): void {
  const objects = new Set(
    database
      .prepare("SELECT name FROM sqlite_schema WHERE type IN ('table', 'index', 'trigger')")
      .all()
      .map((row) => row.name),
  );
  const expected = [
    'schema_migrations',
    ...ledgerGuards,
    ...(version >= 1 ? [...requiredTables, ...requiredIndexes] : []),
    ...(version >= 2 ? eventGuards : []),
    ...(version >= 3 ? ['idx_workflow_events_request'] : []),
    ...(version >= 4 ? ['mock_runs', 'idx_mock_runs_driver'] : []),
  ];
  if (
    expected.some((name) => !objects.has(name)) ||
    database.prepare('PRAGMA foreign_key_check').all().length > 0 ||
    (version >= 3 &&
      ['resume_status', 'cancellation_requested'].some(
        (name) =>
          !database
            .prepare('PRAGMA table_info(runs)')
            .all()
            .some((column) => column.name === name),
      ))
  ) {
    throw new DatabaseError(
      'DB_SCHEMA_INVALID',
      'Required database objects or foreign key consistency are missing.',
    );
  }
}

export function sqliteVersion(database: DatabaseSync): string {
  const value = database.prepare('SELECT sqlite_version() AS version').get()?.version;
  if (typeof value !== 'string')
    throw new DatabaseError('DB_SCHEMA_INVALID', 'SQLite version cannot be read.');
  return value;
}

// Only trusted, embedded application migrations enter this function, never HTTP/model text.
export function runMigrations(
  database: DatabaseSync,
  definitions: readonly Migration[] = migrations,
): MigrationResult {
  validateDefinitions(definitions);
  let transaction = false;
  try {
    database.exec('BEGIN IMMEDIATE');
    transaction = true;
    assertManagedOrEmpty(database);
    const previous = readHistory(database, definitions);
    if (hasLedger(database)) verifySchemaObjects(database, previous.length);
    database.exec(ledgerSql);
    const appliedVersions: number[] = [];
    const insert = database.prepare(
      'INSERT INTO schema_migrations(version, name, checksum) VALUES (?, ?, ?)',
    );
    for (const definition of definitions.slice(previous.length)) {
      database.exec(definition.sql);
      insert.run(definition.version, definition.name, migrationChecksum(definition));
      appliedVersions.push(definition.version);
    }
    verifySchemaObjects(database, definitions.length);
    const version = sqliteVersion(database);
    database.exec('COMMIT');
    transaction = false;
    return { appliedVersions, schemaVersion: definitions.length, sqliteVersion: version };
  } catch (error) {
    if (transaction && database.isTransaction) database.exec('ROLLBACK');
    if (error instanceof DatabaseError) throw error;
    throw new DatabaseError(
      'MIGRATION_FAILED',
      'Migration failed; database changes were rolled back.',
      { cause: error },
    );
  }
}
