import { afterEach, describe, expect, it, vi } from 'vitest';
import { configureJournal, openConnection } from '../src/connection.js';
import { resolveDatabaseLocation } from '../src/paths.js';
import { closeFixtures, emptyConnection, fixtureScope } from './helpers.js';

afterEach(closeFixtures);

describe('bounded WAL initialization before migration DDL', () => {
  it('recovers an immediate SQLITE_BUSY and actually enables WAL', () => {
    const database = emptyConnection();
    const nativeExec = database.exec.bind(database);
    let attempts = 0;
    const execute = vi.spyOn(database, 'exec').mockImplementation((sql) => {
      if (sql.includes('journal_mode')) {
        attempts++;
        if (attempts === 1) throw Object.assign(new Error('database is locked'), { errcode: 5 });
      }
      nativeExec(sql);
    });
    try {
      configureJournal(database);
      expect(attempts).toBe(2);
      expect(database.prepare('PRAGMA journal_mode').get()?.journal_mode).toBe('wal');
      expect(database.prepare('PRAGMA synchronous').get()?.synchronous).toBe(2);
      expect(database.prepare('PRAGMA busy_timeout').get()?.timeout).toBe(5000);
    } finally {
      execute.mockRestore();
    }
  });

  it('preserves a non-busy I/O error without retrying or changing journal mode', () => {
    const database = emptyConnection();
    const nativeExec = database.exec.bind(database);
    const error = Object.assign(new Error('injected I/O error'), { errcode: 10 });
    let attempts = 0;
    const execute = vi.spyOn(database, 'exec').mockImplementation((sql) => {
      if (sql.includes('journal_mode')) {
        attempts++;
        throw error;
      }
      nativeExec(sql);
    });
    try {
      expect(() => configureJournal(database)).toThrow(error);
      expect(attempts).toBe(1);
      expect(database.prepare('PRAGMA journal_mode').get()?.journal_mode).toBe('delete');
      expect(database.prepare('PRAGMA busy_timeout').get()?.timeout).toBe(5000);
    } finally {
      execute.mockRestore();
    }
  });

  it('stops at its deadline under a real SQLite read lock and restores the busy timeout', () => {
    const scope = fixtureScope();
    const database = emptyConnection(scope);
    database.exec('CREATE TABLE sentinel(id INTEGER);');
    const blocker = openConnection(resolveDatabaseLocation(scope).filename, true);
    blocker.exec('BEGIN; SELECT * FROM sentinel;');
    try {
      const started = performance.now();
      expect(() => configureJournal(database, 50)).toThrow();
      expect(performance.now() - started).toBeLessThan(1000);
      expect(database.prepare('PRAGMA busy_timeout').get()?.timeout).toBe(5000);
      expect(database.prepare('PRAGMA journal_mode').get()?.journal_mode).toBe('delete');
    } finally {
      blocker.exec('ROLLBACK');
      blocker.close();
    }
  });

  it('rejects unbounded or invalid wait budgets before touching SQLite', () => {
    const database = emptyConnection();
    for (const timeout of [0, -1, 5001, Number.NaN])
      expect(() => configureJournal(database, timeout)).toThrow(RangeError);
    expect(database.prepare('PRAGMA journal_mode').get()?.journal_mode).toBe('delete');
  });
});
