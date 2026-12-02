import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { allowsLocalRequest, readLocalConfig, workflowPostStatus } from '@ai-engineering-os/shared';

const local = readLocalConfig(process.env);
const guard = (request: IncomingMessage, response: ServerResponse, next: () => void) => {
  if (
    !allowsLocalRequest(
      {
        host: request.headers.host,
        origin: request.headers.origin,
        fetchSite: request.headers['sec-fetch-site'],
        localPort: request.socket.localPort,
      },
      local,
    )
  ) {
    response.writeHead(403, { 'Content-Type': 'text/plain' });
    response.end('Local request rejected.');
    return;
  }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method ?? '')) {
    const status =
      request.method === 'POST'
        ? workflowPostStatus(
            request.url ?? '',
            request.headers.origin,
            request.headers['content-type'],
            local,
            true,
          )
        : 405;
    if (status !== 200) {
      response.writeHead(status);
      response.end();
      return;
    }
  }
  next();
};

const localRequests: Plugin = {
  name: 'local-requests-only',
  configResolved(config) {
    if (
      config.server.host !== local.host ||
      config.preview.host !== local.host ||
      config.server.port !== local.webPort ||
      config.preview.port !== local.webPort
    ) {
      throw new Error(
        'Use HOST=127.0.0.1 and WEB_PORT; CLI host/port overrides are not supported.',
      );
    }
  },
  configureServer(server) {
    server.middlewares.use(guard);
  },
  configurePreviewServer(server) {
    server.middlewares.use(guard);
  },
};

const proxy = {
  '^/api(?:/|$)': {
    target: local.apiOrigin,
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/api(?=\/|$)/, ''),
  },
};

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [localRequests],
  server: {
    host: local.host,
    port: local.webPort,
    strictPort: true,
    allowedHosts: [local.host],
    cors: { origin: [local.webOrigin, local.apiOrigin] },
    fs: { strict: true },
    proxy,
  },
  preview: {
    host: local.host,
    port: local.webPort,
    strictPort: true,
    allowedHosts: [local.host],
    cors: { origin: [local.webOrigin, local.apiOrigin] },
    proxy,
  },
});
