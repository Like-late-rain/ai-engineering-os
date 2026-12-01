import { DatabaseSync } from 'node:sqlite';

export function openConnection(filename: string, readOnly: boolean): DatabaseSync {
  const database = new DatabaseSync(filename, {
    readOnly,
    enableForeignKeyConstraints: true,
    enableDoubleQuotedStringLiterals: false,
    allowExtension: false,
  });
  try {
    database.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}
