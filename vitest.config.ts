import { defineConfig } from 'vitest/config';
import { fileURLToPath, URL } from 'node:url';

const criticalCoverage = { lines: 90, statements: 90, functions: 90, branches: 85 };

export default defineConfig({
  // Exercise one source instance per workspace package. Native child-process
  // contracts and verify:local still exercise the separately compiled exports.
  resolve: {
    alias: Object.fromEntries(
      ['domain', 'shared', 'db', 'orchestration', 'agent-runtimes'].map((name) => [
        `@ai-engineering-os/${name}`,
        fileURLToPath(
          new URL(
            name === 'agent-runtimes'
              ? './packages/agent-runtimes/src/mock/index.ts'
              : `./packages/${name}/src/index.ts`,
            import.meta.url,
          ),
        ),
      ]),
    ),
  },
  esbuild: { jsx: 'automatic' },
  test: {
    environment: 'node',
    include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.{ts,tsx}'],
    passWithNoTests: false,
    clearMocks: true,
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.ts', 'apps/*/src/**/*.{ts,tsx}', 'scripts/serve.mjs'],
      exclude: ['**/*.d.ts'],
      reporter: ['text', 'json-summary', 'json', 'html'],
      reportsDirectory: 'coverage',
      reportOnFailure: true,
      thresholds: {
        lines: 80,
        statements: 80,
        functions: 80,
        branches: 75,
        'packages/domain/src/index.ts': criticalCoverage,
        'packages/db/src/paths.ts': criticalCoverage,
        'packages/shared/src/local-http.ts': criticalCoverage,
        'packages/agent-runtimes/src/mock/index.ts': criticalCoverage,
      },
    },
  },
});
