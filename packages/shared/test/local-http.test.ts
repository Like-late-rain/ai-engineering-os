import { describe, expect, it } from 'vitest';
import { allowsLocalRequest, readLocalConfig } from '../src/index.js';

const config = readLocalConfig({});
const request = {
  host: '127.0.0.1:3100',
  origin: undefined,
  fetchSite: undefined,
  localPort: 3100,
};

describe('local-only startup configuration', () => {
  it('uses loopback and distinct default ports', () => {
    expect(config).toMatchObject({ host: '127.0.0.1', apiPort: 3100, webPort: 3000 });
  });

  it('accepts explicitly configured local ports', () => {
    expect(
      readLocalConfig({ HOST: '127.0.0.1', API_PORT: '4100', WEB_PORT: '4000' }),
    ).toMatchObject({
      apiOrigin: 'http://127.0.0.1:4100',
      webOrigin: 'http://127.0.0.1:4000',
    });
  });

  it.each(['0.0.0.0', '::', 'localhost', '192.168.1.1', '127.0.0.1.attacker.test', ''])(
    'rejects HOST %j',
    (HOST) => {
      expect(() => readLocalConfig({ HOST })).toThrow('HOST must be 127.0.0.1');
    },
  );

  it.each(['0', '-1', '65536', '3100x', '3e3', '3000.5', '', ' 3000', '03000'])(
    'rejects port %j',
    (value) => {
      expect(() => readLocalConfig({ API_PORT: value })).toThrow('API_PORT');
      expect(() => readLocalConfig({ WEB_PORT: value })).toThrow('WEB_PORT');
    },
  );

  it('rejects a shared API/Web port', () => {
    expect(() => readLocalConfig({ API_PORT: '3000' })).toThrow('must be different');
  });
});

describe('local HTTP request guard', () => {
  it.each([undefined, config.webOrigin, config.apiOrigin])(
    'accepts allowed origin %j',
    (origin) => {
      expect(allowsLocalRequest({ ...request, origin }, config)).toBe(true);
    },
  );

  it.each([
    'https://attacker.test',
    'null',
    '',
    'http://127.0.0.1:3000.attacker.test',
    ['http://127.0.0.1:3000'],
  ])('rejects origin %j', (origin) => {
    expect(allowsLocalRequest({ ...request, origin }, config)).toBe(false);
  });

  it.each([
    'attacker.test:3100',
    'localhost:3100',
    '127.0.0.1:3000',
    '127.0.0.1.attacker.test:3100',
    undefined,
  ])('rejects Host %j', (host) => {
    expect(allowsLocalRequest({ ...request, host }, config)).toBe(false);
  });

  it('rejects a request without a known local listener port', () => {
    expect(allowsLocalRequest({ ...request, localPort: undefined }, config)).toBe(false);
  });

  it.each(['cross-site', '', ['same-origin']])(
    'rejects disallowed fetch metadata %j',
    (fetchSite) => {
      expect(allowsLocalRequest({ ...request, fetchSite }, config)).toBe(false);
    },
  );
});
