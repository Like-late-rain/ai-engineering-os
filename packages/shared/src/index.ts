export const APP_VERSION = '0.0.0';
export const API_SERVICE = 'ai-engineering-os-api';

export { allowsLocalRequest, LOOPBACK, readLocalConfig } from './local-http.js';
export type { LocalConfig, LocalRequest } from './local-http.js';

export type DatabaseHealthResponse =
  | { readonly status: 'ready'; readonly schemaVersion: number; readonly sqliteVersion: string }
  | { readonly status: 'not_initialized' | 'migration_required'; readonly schemaVersion: number }
  | { readonly status: 'unavailable'; readonly schemaVersion: 0; readonly code: string };

export interface HealthResponse {
  readonly status: 'ok';
  readonly service: typeof API_SERVICE;
  readonly version: string;
  readonly milestone: 'M0-02';
}

// Pick only the public fields; untrusted response properties never become UI state.
export function parseHealthResponse(value: unknown): HealthResponse | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  if (!('status' in value) || value.status !== 'ok') return undefined;
  if (!('service' in value) || value.service !== API_SERVICE) return undefined;
  if (!('milestone' in value) || value.milestone !== 'M0-02') return undefined;
  if (!('version' in value) || typeof value.version !== 'string') return undefined;
  if (value.version.length > 32 || !/^\d+\.\d+\.\d+$/.test(value.version)) return undefined;
  return { status: 'ok', service: API_SERVICE, version: value.version, milestone: 'M0-02' };
}
export { workflowPostStatus } from './local-http.js';
export * from './mock.js';
