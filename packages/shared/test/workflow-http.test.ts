import { describe, expect, it } from 'vitest';
import { readLocalConfig, workflowPostStatus } from '../src/index.js';
const config = readLocalConfig({});
describe('narrow local workflow write scope for API and proxy', () => {
  it.each([false, true])('accepts exact JSON Owner action paths with proxy=%s', (proxied) => {
    expect(
      workflowPostStatus(
        `${proxied ? '/api' : ''}/runs/run-1/actions`,
        config.webOrigin,
        'application/json; charset=utf-8',
        config,
        proxied,
      ),
    ).toBe(200);
  });
  it.each([
    '/health',
    '/runs',
    '/runs/r1/tasks/t1/actions',
    '/runs/../actions',
    '/runs/r1/actions/extra',
    '/runs/r1/actions/',
    '//runs/r1/actions',
    '/api/runs/r1/actions',
  ])('rejects other API write paths %s', (path) => {
    expect(workflowPostStatus(path, config.webOrigin, 'application/json', config)).toBe(405);
  });
  it.each([undefined, 'null', 'https://attacker.test', 'http://localhost:3000'])(
    'requires an exact local Origin %j',
    (origin) => {
      expect(workflowPostStatus('/runs/r1/actions', origin, 'application/json', config)).toBe(403);
    },
  );
  it.each([undefined, 'text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data'])(
    'rejects content type %j',
    (type) => {
      expect(workflowPostStatus('/runs/r1/actions', config.webOrigin, type, config)).toBe(415);
    },
  );
});
