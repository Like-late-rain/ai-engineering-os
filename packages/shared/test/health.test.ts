import { describe, expect, it } from 'vitest';
import { API_SERVICE, APP_VERSION, parseHealthResponse } from '../src/index.js';

const valid = {
  status: 'ok',
  service: API_SERVICE,
  version: APP_VERSION,
  milestone: 'M0-02',
};

describe('public health response contract', () => {
  it('accepts the API contract and discards unrelated properties', () => {
    expect(parseHealthResponse({ ...valid, secret: 'not-public' })).toEqual(valid);
  });

  it.each([
    null,
    undefined,
    [],
    'ok',
    {},
    { ...valid, status: 'failed' },
    { ...valid, service: 'other-api' },
    { ...valid, milestone: 'M1' },
    { ...valid, version: 1 },
    { ...valid, version: '<script>wrong</script>' },
    { ...valid, version: 'not-a-version' },
    { ...valid, version: '1.0.0\nsecret' },
    { ...valid, version: '1'.repeat(40) + '.0.0' },
  ])('rejects malformed or unrelated responses %j', (value) => {
    expect(parseHealthResponse(value)).toBeUndefined();
  });
});
