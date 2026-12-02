import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseError, migrateManagedDatabase } from './index.js';

const repositoryRoot = fileURLToPath(new URL('../../../', import.meta.url));
try {
  const environment = new URL('.env', new URL('../../../', import.meta.url));
  if (existsSync(environment)) process.loadEnvFile(environment);
  const result = migrateManagedDatabase({ repositoryRoot, databaseUrl: process.env.DATABASE_URL });
  console.log(JSON.stringify({ status: 'ready', ...result }, null, 2));
} catch (error) {
  console.error(
    JSON.stringify({
      status: 'failed',
      code: error instanceof DatabaseError ? error.code : 'DB_OPEN_FAILED',
      message: error instanceof DatabaseError ? error.message : 'Database initialization failed.',
    }),
  );
  process.exitCode = 1;
}
