export interface EnvironmentInput {
  readonly nodeVersion: string;
  readonly packageManagerAgent: string | undefined;
}

export interface EnvironmentCheck {
  readonly name: 'node' | 'pnpm';
  readonly status: 'pass' | 'warn' | 'fail';
  readonly message: string;
}

type Version = readonly [major: number, minor: number, patch: number];

function parseVersion(value: string): Version | undefined {
  if (!/^v?\d+\.\d+\.\d+$/.test(value)) return undefined;
  const [major, minor, patch] = value.replace(/^v/, '').split('.').map(Number);
  if (major === undefined || minor === undefined || patch === undefined) return undefined;
  if (![major, minor, patch].every(Number.isSafeInteger)) return undefined;
  return [major, minor, patch];
}

function checkNode(value: string): EnvironmentCheck {
  const version = parseVersion(value);
  if (version?.[0] === 24) {
    return { name: 'node', status: 'pass', message: 'Node 24 target environment detected.' };
  }
  if (version?.[0] === 22 && version[1] >= 16) {
    return {
      name: 'node',
      status: 'warn',
      message: 'Node 22.16+ bootstrap compatibility; Node 24 target still needs verification.',
    };
  }
  return {
    name: 'node',
    status: 'fail',
    message: 'Use stable Node 24.x or bootstrap with Node 22.16+ in the 22.x line.',
  };
}

function checkPnpm(agent: string | undefined): EnvironmentCheck {
  const match = /^pnpm\/(\d+\.\d+\.\d+)(?:\s|$)/.exec(agent ?? '');
  if (match?.[1] === '10.26.2') {
    return { name: 'pnpm', status: 'pass', message: 'Pinned pnpm 10.26.2 detected.' };
  }
  return {
    name: 'pnpm',
    status: 'fail',
    message: 'Run pnpm env:check with the pinned pnpm 10.26.2 package manager.',
  };
}

// Diagnose supplied versions only: no network, file changes, child processes or env dump.
export function inspectEnvironment(input: EnvironmentInput): readonly EnvironmentCheck[] {
  return [checkNode(input.nodeVersion), checkPnpm(input.packageManagerAgent)];
}
