import { fileURLToPath } from 'node:url';
import { resolveConfig } from 'vite';
import { describe, expect, it } from 'vitest';

const configFile = fileURLToPath(new URL('../vite.config.ts', import.meta.url));

describe('Vite public-listener override rejection without opening sockets', () => {
  it.each([
    { server: { host: '0.0.0.0' } },
    { server: { host: '::' } },
    { server: { port: 0 } },
    { preview: { host: '0.0.0.0' } },
    { preview: { port: 0 } },
  ])('rejects unsafe or mismatched overrides %j', async (overrides) => {
    await expect(resolveConfig({ configFile, ...overrides }, 'serve')).rejects.toThrow(
      'CLI host/port overrides are not supported',
    );
  });
});
