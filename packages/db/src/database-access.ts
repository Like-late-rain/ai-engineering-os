import { WorkflowError } from '@ai-engineering-os/domain';
import type { DatabaseSync } from 'node:sqlite';
import { openConnection } from './connection.js';
import { resolveDatabaseLocation, type DatabaseScope } from './paths.js';
import { assertManagedOrEmpty, readHistory, verifySchemaObjects } from './migrate.js';
import { migrations } from './migrations/index.js';

export function withWorkflowDatabase<T>(
  scope: DatabaseScope,
  write: boolean,
  operation: (database: DatabaseSync) => T,
): T {
  let database: DatabaseSync | undefined;
  try {
    const location = resolveDatabaseLocation(scope);
    if (!location.exists)
      throw new WorkflowError('STORAGE_UNAVAILABLE', 'Initialize the managed database explicitly.');
    database = openConnection(location.filename, !write);
    database.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
    assertManagedOrEmpty(database);
    const history = readHistory(database);
    if (history.length !== migrations.length)
      throw new WorkflowError('STORAGE_UNAVAILABLE', 'The workflow schema is not ready.');
    verifySchemaObjects(database, history.length);
    // All writes below are short, synchronous application operations, never Agent SQL.
    const result = operation(database);
    if (typeof result === 'object' && result !== null && 'then' in result)
      throw new WorkflowError('INVALID_COMMAND', 'Workflow transactions must be synchronous.');
    database.exec(write ? 'COMMIT' : 'ROLLBACK');
    return result;
  } catch (error) {
    if (database?.isTransaction) database.exec('ROLLBACK');
    if (error instanceof WorkflowError) throw error;
    throw new WorkflowError(
      'STORAGE_UNAVAILABLE',
      'The workflow store could not complete the operation.',
      { cause: error },
    );
  } finally {
    database?.close();
  }
}
