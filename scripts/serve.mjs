import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath, URL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const mode = process.argv[2];
/** @type {Set<import('node:child_process').ChildProcess>} */
const children = new Set();
let stopping = false;
process.chdir(root);

/** @param {number} code */
async function stop(code) {
  if (stopping) return;
  stopping = true;
  const running = [...children];
  const closed = running.map((child) => new Promise((resolve) => child.once('close', resolve)));
  for (const child of running) child.kill('SIGTERM');
  const deadline = setTimeout(() => {
    for (const child of running) if (child.exitCode === null) child.kill('SIGKILL');
  }, 5000);
  await Promise.all(closed);
  clearTimeout(deadline);
  process.exitCode = code;
}

/** @param {string[]} args */
function launch(args, persistent = false) {
  const child = spawn(process.execPath, args, { cwd: root, stdio: 'inherit', env: process.env });
  children.add(child);
  child.once('close', (code) => {
    children.delete(child);
    if (persistent && !stopping) {
      console.error('A local service stopped; closing the sibling service.');
      void stop(code || 1);
    }
  });
  child.once('error', () => {
    console.error('Could not start a local process.');
    void stop(1);
  });
  return child;
}

/** @param {string} config */
async function compile(config) {
  const child = launch(['node_modules/typescript/bin/tsc', '-p', config]);
  await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) =>
      code === 0 ? resolve(undefined) : reject(new Error('Local build failed.')),
    );
  });
}

/** @param {number} port @param {string} host */
async function ensureAvailable(port, host) {
  const probe = createServer();
  await new Promise((resolve, reject) => {
    probe.once('error', () =>
      reject(new Error(`Port ${port} is unavailable. Choose another local port.`)),
    );
    probe.listen(port, host, () =>
      probe.close((error) => (error ? reject(error) : resolve(undefined))),
    );
  });
}

process.once('SIGINT', () => void stop(0));
process.once('SIGTERM', () => void stop(0));

try {
  if (mode !== 'dev' && mode !== 'preview') throw new Error('Use pnpm dev or pnpm start.');
  if (existsSync('.env')) process.loadEnvFile('.env');
  if (mode === 'dev') {
    await compile('packages/domain/tsconfig.json');
    await compile('packages/shared/tsconfig.json');
  }
  const { readLocalConfig } = await import('@ai-engineering-os/shared');
  const config = readLocalConfig(process.env);
  await ensureAvailable(config.apiPort, config.host);
  await ensureAvailable(config.webPort, config.host);
  if (mode === 'dev') {
    await compile('packages/db/tsconfig.json');
    await compile('packages/orchestration/tsconfig.json');
    await compile('packages/agent-runtimes/tsconfig.json');
    await compile('apps/server/tsconfig.json');
  }
  if (
    !existsSync('apps/server/dist/main.js') ||
    (mode === 'preview' && !existsSync('apps/web/dist/index.html'))
  ) {
    throw new Error('Missing application build. Run pnpm build first.');
  }
  if (!stopping) {
    launch(['apps/server/dist/main.js'], true);
    const args = ['apps/web/node_modules/vite/bin/vite.js'];
    if (mode === 'preview') args.push('preview');
    args.push('apps/web', '--config', 'apps/web/vite.config.ts');
    launch(args, true);
    console.log(`Local workspace: ${config.webOrigin} (Ctrl+C stops both services)`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Local startup failed.');
  await stop(1);
}
