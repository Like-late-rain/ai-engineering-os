import {
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { migrateManagedDatabase, readDatabaseHealth } from '../src/index.js';
import { resolveDatabaseLocation } from '../src/paths.js';
import { closeFixtures, fixtureScope } from './helpers.js';

afterEach(closeFixtures);

describe('managed database path scope', () => {
  it.each(['missing', 'file'] as const)(
    'rejects a repository root that is a %s instead of an authorized directory',
    (kind) => {
      const parent = fixtureScope().repositoryRoot;
      const repositoryRoot = join(parent, 'invalid-root');
      if (kind === 'file') writeFileSync(repositoryRoot, 'must not change');
      const scope = { repositoryRoot };
      expect(() => migrateManagedDatabase(scope)).toThrow('DATABASE_URL');
      expect(readDatabaseHealth(scope)).toMatchObject({
        status: 'unavailable',
        code: 'DB_PATH_INVALID',
      });
      if (kind === 'file') expect(readFileSync(repositoryRoot, 'utf8')).toBe('must not change');
      else expect(existsSync(repositoryRoot)).toBe(false);
    },
  );

  it.each(['file-as-parent', 'directory-as-database'] as const)(
    'rejects conflicting path types (%s) without overwriting them',
    (kind) => {
      const scope = fixtureScope();
      const path = join(scope.repositoryRoot, 'data');
      if (kind === 'file-as-parent') writeFileSync(path, 'must not change');
      else mkdirSync(join(path, 'ai-engineering-os.db'), { recursive: true });
      expect(() => migrateManagedDatabase(scope)).toThrow('DATABASE_URL');
      if (kind === 'file-as-parent') expect(readFileSync(path, 'utf8')).toBe('must not change');
      else expect(statSync(join(path, 'ai-engineering-os.db')).isDirectory()).toBe(true);
    },
  );

  it('does not create directories or files for a missing read-only health check', () => {
    const scope = fixtureScope();
    expect(readDatabaseHealth(scope)).toEqual({ status: 'not_initialized', schemaVersion: 0 });
    expect(existsSync(join(scope.repositoryRoot, 'data'))).toBe(false);
  });

  it('creates a private nested database inside the authorized data scope', () => {
    const scope = { ...fixtureScope(), databaseUrl: 'file:./data/nested/测试.db' };
    migrateManagedDatabase(scope);
    const location = resolveDatabaseLocation(scope);
    expect(location.exists).toBe(true);
    if (process.platform !== 'win32') {
      expect(statSync(location.filename).mode & 0o777).toBe(0o600);
      expect(statSync(join(scope.repositoryRoot, 'data/nested')).mode & 0o777).toBe(0o700);
    }
  });

  it.each([
    '',
    ':memory:',
    'https://example.test/db',
    'file:///tmp/outside.db',
    'file://host/share.db',
    'file:../outside.db',
    'file:./other/app.db',
    'file:./data/../outside.db',
    'file:./data/link/../../outside.db',
    'file:./data/a.db?mode=memory',
    'file:./data/a.db#fragment',
    'file:./data/%2e%2e/escape.db',
    'file:./data\\escape.db',
    'file:./data/',
    'file:./data/a\0.db',
  ])('rejects DATABASE_URL %j without creating a database', (databaseUrl) => {
    const scope = { ...fixtureScope(), databaseUrl };
    expect(() => migrateManagedDatabase(scope)).toThrow('DATABASE_URL');
    expect(readDatabaseHealth(scope)).toMatchObject({
      status: 'unavailable',
      code: 'DB_PATH_INVALID',
    });
    expect(existsSync(join(scope.repositoryRoot, 'data'))).toBe(false);
  });

  it('rejects a symlink in the data directory', () => {
    const scope = fixtureScope();
    const outside = fixtureScope().repositoryRoot;
    mkdirSync(join(scope.repositoryRoot, 'data'));
    symlinkSync(outside, join(scope.repositoryRoot, 'data/link'));
    expect(() =>
      migrateManagedDatabase({ ...scope, databaseUrl: 'file:./data/link/a.db' }),
    ).toThrow('DATABASE_URL');
    expect(existsSync(join(outside, 'a.db'))).toBe(false);
  });

  it('rejects a linked data root and linked database file', () => {
    const rootScope = fixtureScope();
    symlinkSync(fixtureScope().repositoryRoot, join(rootScope.repositoryRoot, 'data'));
    expect(() => migrateManagedDatabase(rootScope)).toThrow('DATABASE_URL');
    const scope = fixtureScope();
    mkdirSync(join(scope.repositoryRoot, 'data'));
    const target = join(fixtureScope().repositoryRoot, 'target.db');
    writeFileSync(target, 'must not change');
    symlinkSync(target, join(scope.repositoryRoot, 'data/ai-engineering-os.db'));
    expect(() => migrateManagedDatabase(scope)).toThrow('DATABASE_URL');
    expect(readFileSync(target, 'utf8')).toBe('must not change');
  });

  it('rejects hard-linked database files', () => {
    const scope = fixtureScope();
    mkdirSync(join(scope.repositoryRoot, 'data'));
    const target = join(fixtureScope().repositoryRoot, 'target.db');
    writeFileSync(target, 'must not change');
    linkSync(target, join(scope.repositoryRoot, 'data/ai-engineering-os.db'));
    expect(() => migrateManagedDatabase(scope)).toThrow('DATABASE_URL');
    expect(readFileSync(target, 'utf8')).toBe('must not change');
  });

  it('does not overwrite a corrupt database or leak local paths in health output', () => {
    const scope = fixtureScope();
    mkdirSync(join(scope.repositoryRoot, 'data'));
    const filename = join(scope.repositoryRoot, 'data/ai-engineering-os.db');
    writeFileSync(filename, 'not SQLite data');
    expect(() => migrateManagedDatabase(scope)).toThrow();
    expect(readFileSync(filename, 'utf8')).toBe('not SQLite data');
    const status = readDatabaseHealth(scope);
    expect(status).toMatchObject({ status: 'unavailable', code: 'DB_OPEN_FAILED' });
    expect(JSON.stringify(status)).not.toContain(scope.repositoryRoot);
  });
});
