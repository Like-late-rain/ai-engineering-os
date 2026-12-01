import { afterEach, describe, expect, it } from 'vitest';
import { openConnection } from '../src/connection.js';
import { resolveDatabaseLocation } from '../src/paths.js';
import { closeFixtures, migratedFixture, seed } from './helpers.js';

afterEach(closeFixtures);

describe('database connection contract', () => {
  it('enforces foreign keys, lock timeout, WAL and disabled extensions', () => {
    const { database } = migratedFixture();
    expect(database.prepare('PRAGMA foreign_keys').get()?.foreign_keys).toBe(1);
    expect(database.prepare('PRAGMA busy_timeout').get()?.timeout).toBe(5000);
    expect(database.prepare('PRAGMA journal_mode').get()?.journal_mode).toBe('wal');
    expect(() => database.enableLoadExtension(true)).toThrow();
  });

  it('cannot write through a read-only connection', () => {
    const { scope, database } = migratedFixture();
    seed(database);
    const reader = openConnection(resolveDatabaseLocation(scope).filename, true);
    try {
      expect(reader.prepare('SELECT name FROM projects').get()?.name).toBe('fixture');
      expect(() => reader.prepare('UPDATE projects SET name = ?').run('changed')).toThrow();
    } finally {
      reader.close();
    }
    expect(database.prepare('SELECT name FROM projects').get()?.name).toBe('fixture');
  });
});

describe('relational and value constraints', () => {
  it('requires actual parents and prevents cross-run event/artifact associations', () => {
    const { database } = migratedFixture();
    seed(database);
    expect(() =>
      database
        .prepare('INSERT INTO runs(id, project_id, goal) VALUES (?, ?, ?)')
        .run('bad', 'missing', 'goal'),
    ).toThrow();
    expect(() =>
      database.prepare('INSERT INTO tasks(id, run_id) VALUES (?, ?)').run('bad', 'missing'),
    ).toThrow();
    expect(() =>
      database
        .prepare(
          'INSERT INTO workflow_events(id,run_id,task_id,seq,type,actor_json,payload_json,aggregate_version) VALUES (?,?,?,?,?,?,?,?)',
        )
        .run('bad', 'r2', 't1', 1, 'test', '{}', '{}', 0),
    ).toThrow();
    expect(() =>
      database
        .prepare('INSERT INTO artifacts(id,run_id,task_id,kind,path,sha256) VALUES (?,?,?,?,?,?)')
        .run('bad', 'r2', 't1', 'report', 'reports/test.json', 'a'.repeat(64)),
    ).toThrow();
    expect(() => database.prepare('DELETE FROM projects WHERE id = ?').run('p1')).toThrow();
  });

  it.each([
    "UPDATE runs SET status = 'invented'",
    "UPDATE tasks SET status = 'COMPLETED'",
    'UPDATE runs SET version = -1',
    'UPDATE tasks SET version = 1.5',
    'UPDATE tasks SET retry_count = -1',
    "UPDATE runs SET budget_json = 'not json'",
    "UPDATE runs SET budget_json = '[]'",
    "UPDATE tasks SET lease_expires_at = 'not a date'",
    "UPDATE projects SET created_at = ''",
  ])('rejects malformed values: %s', (sql) => {
    const { database } = migratedFixture();
    seed(database);
    expect(() => database.exec(sql)).toThrow();
  });

  it('creates real UTC timestamp defaults, indexes and immutable-event columns', () => {
    const { database } = migratedFixture();
    seed(database);
    const project = database.prepare('SELECT created_at, updated_at FROM projects').get();
    expect(project?.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/);
    expect(project?.updated_at).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/);
    const fields = database
      .prepare('PRAGMA table_info(workflow_events)')
      .all()
      .map((row) => row.name);
    expect(fields).toContain('created_at');
    expect(fields).not.toContain('updated_at');
    expect(
      database
        .prepare("SELECT name FROM sqlite_schema WHERE type = 'index' AND name LIKE 'idx_%'")
        .all(),
    ).toHaveLength(4);
  });

  it('binds approval decisions to a digest and explicit decision metadata', () => {
    const { database } = migratedFixture();
    seed(database);
    const insert = database.prepare(
      'INSERT INTO approvals(id,run_id,action,action_digest,expires_at) VALUES (?,?,?,?,?)',
    );
    insert.run('a1', 'r1', 'test action', 'a'.repeat(64), '2030-01-01T00:00:00Z');
    expect(database.prepare('SELECT decision FROM approvals').get()?.decision).toBe('pending');
    expect(() => insert.run('bad-hash', 'r1', 'test', 'bad', '2030-01-01T00:00:00Z')).toThrow();
    expect(() => insert.run('bad-date', 'r1', 'test', 'a'.repeat(64), '')).toThrow();
    expect(() => database.exec("UPDATE approvals SET decision = 'allow'")).toThrow();
    database
      .prepare("UPDATE approvals SET decision = 'deny', decided_by = ?, decided_at = ?")
      .run('owner', '2026-12-01T00:00:00Z');
    expect(database.prepare('SELECT decision FROM approvals').get()?.decision).toBe('deny');
  });

  it.each([
    '../escape.json',
    '/absolute.json',
    'C:/escape.json',
    'reports/../escape.json',
    'reports/./file.json',
    './file.json',
    'reports//file.json',
    'reports\\file.json',
    'reports/',
    '..',
    '.',
    'report\0.json',
  ])('rejects artifact path %j', (path) => {
    const { database } = migratedFixture();
    seed(database);
    expect(() =>
      database
        .prepare('INSERT INTO artifacts(id,run_id,kind,path,sha256) VALUES (?,?,?,?,?)')
        .run('bad', 'r1', 'report', path, 'a'.repeat(64)),
    ).toThrow();
  });

  it('accepts a relative artifact descriptor without claiming the file has been written', () => {
    const { database } = migratedFixture();
    seed(database);
    database
      .prepare('INSERT INTO artifacts(id,run_id,task_id,kind,path,sha256) VALUES (?,?,?,?,?,?)')
      .run('a1', 'r1', 't1', 'report', 'reports/test.json', 'a'.repeat(64));
    expect(database.prepare('SELECT path FROM artifacts').get()?.path).toBe('reports/test.json');
    expect(() =>
      database
        .prepare('INSERT INTO artifacts(id,run_id,kind,path,sha256) VALUES (?,?,?,?,?)')
        .run('bad', 'r1', 'report', 'report.json', 'not-a-digest'),
    ).toThrow();
  });
});

describe('append-only audit and migration history', () => {
  it('enforces request identifiers across events in the same Run', () => {
    const { database } = migratedFixture();
    seed(database);
    const insert = database.prepare(
      'INSERT INTO workflow_events(id,run_id,seq,type,actor_json,payload_json,aggregate_version) VALUES (?,?,?,?,?,?,?)',
    );
    insert.run('e1', 'r1', 1, 'fixture', '{}', '{"requestId":"once"}', 0);
    expect(() => insert.run('e2', 'r1', 2, 'fixture', '{}', '{"requestId":"once"}', 1)).toThrow();
    insert.run('e3', 'r2', 1, 'fixture', '{}', '{"requestId":"once"}', 0);
    expect(database.prepare('SELECT count(*) AS count FROM workflow_events').get()?.count).toBe(2);
  });
  it.each([
    'UPDATE workflow_events SET payload_json = \'{"changed":true}\'',
    'DELETE FROM workflow_events',
    "INSERT OR REPLACE INTO workflow_events(id,run_id,seq,type,actor_json,payload_json,aggregate_version) VALUES ('e1','r1',2,'replace','{}','{}',0)",
    "INSERT OR REPLACE INTO workflow_events(id,run_id,seq,type,actor_json,payload_json,aggregate_version) VALUES ('e2','r1',1,'replace','{}','{}',0)",
    "INSERT INTO workflow_events(id,run_id,seq,type,actor_json,payload_json,aggregate_version) VALUES ('e1','r1',1,'replace','{}','{}',0) ON CONFLICT(id) DO UPDATE SET type = excluded.type",
  ])('rejects audit mutation even when recursive triggers are off: %s', (sql) => {
    const { database } = migratedFixture();
    seed(database);
    database.exec(
      "PRAGMA recursive_triggers = OFF; INSERT INTO workflow_events(id,run_id,task_id,seq,type,actor_json,payload_json,aggregate_version) VALUES ('e1','r1','t1',1,'test','{}','{}',0)",
    );
    const before = database.prepare('SELECT * FROM workflow_events').all();
    expect(() => database.exec(sql)).toThrow('append-only');
    expect(database.prepare('SELECT * FROM workflow_events').all()).toEqual(before);
  });

  it('rejects invalid event JSON and sequence values', () => {
    const { database } = migratedFixture();
    seed(database);
    const insert = database.prepare(
      'INSERT INTO workflow_events(id,run_id,seq,type,actor_json,payload_json,aggregate_version) VALUES (?,?,?,?,?,?,?)',
    );
    expect(() => insert.run('bad', 'r1', 0, 'test', '{}', '{}', 0)).toThrow();
    expect(() => insert.run('bad', 'r1', 1, 'test', '[]', '{}', 0)).toThrow();
    expect(() => insert.run('bad', 'r1', 1, 'test', '{}', 'invalid', 0)).toThrow();
    insert.run('e1', 'r1', 1, 'test', '{}', '{}', 0);
    expect(() => insert.run('duplicate', 'r1', 1, 'test', '{}', '{}', 0)).toThrow();
  });

  it.each([
    'UPDATE schema_migrations SET checksum = checksum',
    'DELETE FROM schema_migrations',
    'INSERT OR REPLACE INTO schema_migrations SELECT * FROM schema_migrations WHERE version = 1',
  ])('rejects history rewrite: %s', (sql) => {
    const { database } = migratedFixture();
    expect(() => database.exec(sql)).toThrow('append-only');
    expect(database.prepare('SELECT count(*) AS count FROM schema_migrations').get()?.count).toBe(
      3,
    );
  });
});
