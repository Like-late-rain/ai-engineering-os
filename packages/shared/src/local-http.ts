export const LOOPBACK = '127.0.0.1';

export interface LocalConfig {
  readonly host: typeof LOOPBACK;
  readonly apiPort: number;
  readonly webPort: number;
  readonly apiOrigin: string;
  readonly webOrigin: string;
}

function readPort(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback;
  if (!/^[1-9]\d{0,4}$/.test(value) || Number(value) > 65_535) {
    throw new Error(`${name} must be an integer from 1 to 65535.`);
  }
  return Number(value);
}

export function readLocalConfig(env: Readonly<Record<string, string | undefined>>): LocalConfig {
  if (env.HOST !== undefined && env.HOST !== LOOPBACK) {
    throw new Error('HOST must be 127.0.0.1 for local-only operation.');
  }
  const apiPort = readPort(env.API_PORT, 3100, 'API_PORT');
  const webPort = readPort(env.WEB_PORT, 3000, 'WEB_PORT');
  if (apiPort === webPort) throw new Error('API_PORT and WEB_PORT must be different.');
  return {
    host: LOOPBACK,
    apiPort,
    webPort,
    apiOrigin: `http://${LOOPBACK}:${apiPort}`,
    webOrigin: `http://${LOOPBACK}:${webPort}`,
  };
}

export interface LocalRequest {
  readonly host: unknown;
  readonly origin: unknown;
  readonly fetchSite: unknown;
  readonly localPort: number | undefined;
}

// Used by the API and Vite server middleware, never as browser-side authorization.
export function allowsLocalRequest(request: LocalRequest, config: LocalConfig): boolean {
  if (request.localPort === undefined || request.host !== `${LOOPBACK}:${request.localPort}`) {
    return false;
  }
  if (
    request.origin !== undefined &&
    request.origin !== config.apiOrigin &&
    request.origin !== config.webOrigin
  ) {
    return false;
  }
  return (
    request.fetchSite === undefined ||
    request.fetchSite === 'none' ||
    request.fetchSite === 'same-origin' ||
    request.fetchSite === 'same-site'
  );
}
// Explicit Owner actions and simulated runs are the only M0 write routes.
export function workflowPostStatus(
  path: string,
  origin: unknown,
  contentType: unknown,
  config: LocalConfig,
  proxied = false,
): 200 | 403 | 405 | 415 {
  const localPath = proxied ? path.replace(/^\/api(?=\/)/, '') : path;
  if (proxied && !path.startsWith('/api/')) return 405;
  const id = '[A-Za-z0-9][A-Za-z0-9._-]{0,127}';
  const route = new RegExp(
    `^(?:/runs/${id}/actions|/mock-runs(?:/${id}/(?:cancel|report))?)(?:\\?.*)?$`,
  );
  if (!route.test(localPath)) return 405;
  if (origin !== config.webOrigin && origin !== config.apiOrigin) return 403;
  if (typeof contentType !== 'string' || !/^application\/json(?:\s*;.*)?$/i.test(contentType))
    return 415;
  return 200;
}
