import { closeSync, lstatSync, mkdirSync, openSync, realpathSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseError } from './errors.js';

export interface DatabaseScope {
  readonly repositoryRoot: string;
  readonly databaseUrl?: string | undefined;
}

export interface DatabaseLocation {
  readonly filename: string;
  readonly exists: boolean;
}

export const DEFAULT_DATABASE_URL = 'file:./data/ai-engineering-os.db';
const invalid = () =>
  new DatabaseError(
    'DB_PATH_INVALID',
    'DATABASE_URL must identify a regular, unlinked SQLite file inside this repository data directory.',
  );

export function resolveDatabaseLocation(scope: DatabaseScope): DatabaseLocation {
  const source = scope.databaseUrl ?? DEFAULT_DATABASE_URL;
  if (!source.startsWith('file:')) throw invalid();
  const relative = source.slice(5).replace(/^\.\//, '');
  if (
    /[\\:%?#]/.test(relative) ||
    [...relative].some(
      (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
    )
  )
    throw invalid();
  const segments = relative.split('/');
  if (
    segments[0] !== 'data' ||
    segments.length < 2 ||
    segments.some((segment) => segment === '' || segment === '.' || segment === '..') ||
    !/\.(db|sqlite|sqlite3)$/.test(relative)
  )
    throw invalid();
  let current: string;
  try {
    current = realpathSync(scope.repositoryRoot);
    if (!statSync(current).isDirectory()) throw invalid();
  } catch {
    throw invalid();
  }
  let exists = false;
  for (const [index, segment] of segments.entries()) {
    current = join(current, segment);
    const stat = lstatSync(current, { throwIfNoEntry: false });
    const last = index === segments.length - 1;
    if (stat?.isSymbolicLink()) throw invalid();
    if (stat && (!last ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1)) throw invalid();
    if (last) exists = stat !== undefined;
  }
  return { filename: current, exists };
}

export function prepareManagedFile(scope: DatabaseScope): DatabaseLocation {
  let location = resolveDatabaseLocation(scope);
  mkdirSync(dirname(location.filename), { recursive: true, mode: 0o700 });
  location = resolveDatabaseLocation(scope);
  if (!location.exists) {
    try {
      const descriptor = openSync(location.filename, 'wx', 0o600);
      closeSync(descriptor);
    } catch (error) {
      // A concurrent migration may create the same regular file; revalidate it below.
      if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
    }
  }
  return resolveDatabaseLocation(scope);
}
