import { describe, expect, it } from 'vitest';
import { inspectEnvironment } from '../src/environment.js';

const agent = 'pnpm/10.26.2 npm/? node/v22.16.0 darwin arm64';
const inspectNode = (nodeVersion: string) =>
  inspectEnvironment({ nodeVersion, packageManagerAgent: agent })[0];

describe('environment compatibility', () => {
  it.each(['v24.0.0', '24.1.0', 'v24.99.9'])('accepts target Node %s', (version) => {
    expect(inspectNode(version)?.status).toBe('pass');
  });

  it.each(['v22.16.0', 'v22.16.1', 'v22.99.0'])('warns on bootstrap Node %s', (version) => {
    expect(inspectNode(version)?.status).toBe('warn');
  });

  it.each([
    'v22.15.9',
    'v20.19.6',
    'v23.0.0',
    'v25.2.1',
    'v24.0.0-rc.1',
    'v24.0.0+local',
    'v24',
    '',
    'v24.0.0\nsecret',
    'v24.99999999999999999999999.0',
  ])('rejects unsupported or malformed Node %j', (version) => {
    expect(inspectNode(version)?.status).toBe('fail');
  });

  it.each([agent, 'pnpm/10.26.2'])('accepts the exact pinned package manager %s', (value) => {
    expect(
      inspectEnvironment({ nodeVersion: 'v24.0.0', packageManagerAgent: value })[1]?.status,
    ).toBe('pass');
  });

  it.each([
    undefined,
    '',
    'npm/10.26.2',
    'pnpm/10.26.1',
    'pnpm/10.26.20',
    'pnpm/10.26.2-rc.1',
    'prefix pnpm/10.26.2',
  ])('rejects missing or incompatible pnpm %j', (value) => {
    expect(
      inspectEnvironment({ nodeVersion: 'v24.0.0', packageManagerAgent: value })[1]?.status,
    ).toBe('fail');
  });

  it('does not echo untrusted version strings into diagnostic output', () => {
    const secret = 'test-secret-do-not-log';
    const output = JSON.stringify(
      inspectEnvironment({ nodeVersion: secret, packageManagerAgent: secret }),
    );
    expect(output).not.toContain(secret);
  });
});
