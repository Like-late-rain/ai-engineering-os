export type DatabaseErrorCode =
  | 'DB_PATH_INVALID'
  | 'DB_UNMANAGED'
  | 'DB_OPEN_FAILED'
  | 'MIGRATION_DEFINITION_INVALID'
  | 'MIGRATION_HISTORY_INVALID'
  | 'MIGRATION_FAILED'
  | 'DB_SCHEMA_INVALID';

export class DatabaseError extends Error {
  constructor(
    readonly code: DatabaseErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'DatabaseError';
  }
}
