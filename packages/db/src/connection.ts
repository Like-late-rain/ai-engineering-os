import { DatabaseSync } from 'node:sqlite';
import { performance } from 'node:perf_hooks';

const busyTimeoutMs = 5000;
const waitCell = new Int32Array(new SharedArrayBuffer(4));

// WAL mode changes can return SQLITE_BUSY immediately during simultaneous
// startup, even with busy_timeout. Retry only this idempotent setup, before DDL.
export function configureJournal(database: DatabaseSync, timeoutMs = busyTimeoutMs): void {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > busyTimeoutMs)
    throw new RangeError('Journal setup timeout must be between 1 and 5000 milliseconds.');
  const deadline = performance.now() + timeoutMs;
  try {
    for (;;) {
      const remaining = Math.max(1, Math.ceil(deadline - performance.now()));
      database.exec(`PRAGMA busy_timeout = ${remaining};`);
      try {
        database.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;');
        return;
      } catch (error) {
        const busy =
          typeof error === 'object' &&
          error !== null &&
          'errcode' in error &&
          typeof error.errcode === 'number' &&
          (error.errcode & 255) === 5;
        const left = deadline - performance.now();
        if (!busy || left <= 0) throw error;
        Atomics.wait(waitCell, 0, 0, Math.min(25, left));
      }
    }
  } finally {
    database.exec(`PRAGMA busy_timeout = ${busyTimeoutMs};`);
  }
}

export function openConnection(filename: string, readOnly: boolean): DatabaseSync {
  const database = new DatabaseSync(filename, {
    readOnly,
    enableForeignKeyConstraints: true,
    enableDoubleQuotedStringLiterals: false,
    allowExtension: false,
  });
  try {
    database.exec(`PRAGMA foreign_keys = ON; PRAGMA busy_timeout = ${busyTimeoutMs};`);
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}
