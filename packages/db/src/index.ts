import type { DatabaseHealthResponse } from '@ai-engineering-os/shared';
import { DatabaseError } from './errors.js';
import { openConnection } from './connection.js';
import {
  assertManagedOrEmpty,
  hasLedger,
  readHistory,
  runMigrations,
  sqliteVersion,
  verifySchemaObjects,
  type MigrationResult,
} from './migrate.js';
import { migrations } from './migrations/index.js';
import { prepareManagedFile, resolveDatabaseLocation, type DatabaseScope } from './paths.js';

export { DatabaseError } from './errors.js';
export type { DatabaseErrorCode } from './errors.js';
export { DEFAULT_DATABASE_URL } from './paths.js';
export type { DatabaseScope } from './paths.js';
export type { MigrationResult } from './migrate.js';
export { createWorkflowStore } from './workflow-store.js';
export { createMockDemoStore } from './mock-store.js';

export function migrateManagedDatabase(scope: DatabaseScope): MigrationResult {
  try {
    const location = prepareManagedFile(scope);
    const existing = openConnection(location.filename, true);
    try {
      assertManagedOrEmpty(existing);
      const history = readHistory(existing);
      if (hasLedger(existing)) verifySchemaObjects(existing, history.length);
    } finally {
      existing.close();
    }
    const revalidated = resolveDatabaseLocation(scope);
    const database = openConnection(revalidated.filename, false);
    try {
      // Check ownership before any persistent PRAGMA can modify an existing database.
      assertManagedOrEmpty(database);
      readHistory(database);
      database.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;');
      return runMigrations(database);
    } finally {
      database.close();
    }
  } catch (error) {
    if (error instanceof DatabaseError) throw error;
    throw new DatabaseError(
      'DB_OPEN_FAILED',
      'The managed database could not be opened or configured.',
      { cause: error },
    );
  }
}

export function readDatabaseHealth(scope: DatabaseScope): DatabaseHealthResponse {
  try {
    const location = resolveDatabaseLocation(scope);
    if (!location.exists) return { status: 'not_initialized', schemaVersion: 0 };
    const database = openConnection(location.filename, true);
    try {
      database.exec('BEGIN');
      assertManagedOrEmpty(database);
      if (!hasLedger(database)) return { status: 'not_initialized', schemaVersion: 0 };
      const history = readHistory(database);
      verifySchemaObjects(database, history.length);
      if (history.length < migrations.length)
        return { status: 'migration_required', schemaVersion: history.length };
      return {
        status: 'ready',
        schemaVersion: history.length,
        sqliteVersion: sqliteVersion(database),
      };
    } finally {
      if (database.isTransaction) database.exec('ROLLBACK');
      database.close();
    }
  } catch (error) {
    return {
      status: 'unavailable',
      schemaVersion: 0,
      code: error instanceof DatabaseError ? error.code : 'DB_OPEN_FAILED',
    };
  }
}
