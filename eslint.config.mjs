import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';
import { builtinModules } from 'node:module';

// Package-local imports are allowed; other packages use their public workspace name.
const crossPackageSource = {
  group: ['../../**/src/**', '../../**/dist/**'],
  message: 'Import another package through its declared public workspace entry.',
};

const restrictedPackages = (names) =>
  names.map((name) => ({
    group: [name, `${name}/**`],
    message: 'This dependency violates the module boundaries in docs/M0_TASK_PLAN.md.',
  }));

const boundary = (files, forbidden) => ({
  files,
  rules: {
    'no-restricted-imports': [
      'error',
      {
        paths: forbidden
          .filter((name) => builtinModules.includes(name) && !name.startsWith('node:'))
          .map((name) => ({ name, message: 'Node IO is forbidden in this module.' })),
        patterns: [
          crossPackageSource,
          ...restrictedPackages(
            forbidden.filter((name) => !builtinModules.includes(name) || name.startsWith('node:')),
          ),
        ],
      },
    ],
  },
});

export default tseslint.config(
  { ignores: ['**/node_modules/**', '**/dist/**', '**/.pnpm-store/**', 'coverage/**'] },
  eslint.configs.recommended,
  {
    files: ['scripts/**/*.mjs'],
    languageOptions: {
      globals: {
        process: 'readonly',
        console: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        fetch: 'readonly',
        AbortSignal: 'readonly',
        AbortController: 'readonly',
      },
    },
  },
  {
    files: ['**/*.{ts,tsx}'],
    extends: tseslint.configs.recommendedTypeChecked,
    languageOptions: {
      parserOptions: {
        project: [
          './tsconfig.json',
          './apps/server/tsconfig.check.json',
          './apps/web/tsconfig.json',
        ],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      'no-restricted-imports': ['error', { patterns: [crossPackageSource] }],
    },
  },
  boundary(
    ['packages/domain/**/*.ts'],
    [
      '@ai-engineering-os/*',
      '@nestjs/*',
      'node:*',
      ...builtinModules.filter((name) => !name.startsWith('node:')),
      'drizzle-orm',
      'better-sqlite3',
      '@openai/*',
      'openai',
    ],
  ),
  boundary(
    ['packages/orchestration/**/*.ts'],
    [
      '@ai-engineering-os/db',
      '@ai-engineering-os/runtime',
      '@ai-engineering-os/agent-runtimes',
      '@ai-engineering-os/model-providers',
      '@nestjs/*',
      'node:*',
      ...builtinModules.filter((name) => !name.startsWith('node:')),
      'openai',
      '@openai/*',
    ],
  ),
  boundary(
    ['packages/agent-runtimes/**/*.ts'],
    [
      '@ai-engineering-os/model-providers',
      '@ai-engineering-os/orchestration',
      '@ai-engineering-os/db',
    ],
  ),
  boundary(
    ['packages/agent-runtimes/src/mock/**/*.ts'],
    [
      '@ai-engineering-os/db',
      '@ai-engineering-os/orchestration',
      '@ai-engineering-os/model-providers',
      '@nestjs/*',
      'node:*',
      ...builtinModules.filter((name) => !name.startsWith('node:')),
      'openai',
      '@openai/*',
    ],
  ),
  boundary(
    ['packages/model-providers/**/*.ts'],
    [
      '@ai-engineering-os/agent-runtimes',
      '@ai-engineering-os/orchestration',
      '@ai-engineering-os/db',
      '@ai-engineering-os/runtime',
    ],
  ),
  boundary(
    ['packages/db/src/**/*.ts'],
    [
      '@ai-engineering-os/orchestration',
      '@ai-engineering-os/runtime',
      '@ai-engineering-os/agent-runtimes',
      '@ai-engineering-os/model-providers',
      '@ai-engineering-os/server',
      '@ai-engineering-os/web',
      '@nestjs/*',
      'openai',
      '@openai/*',
    ],
  ),
  boundary(
    ['apps/web/src/**/*.ts', 'apps/web/src/**/*.tsx', 'packages/shared/src/**/*.ts'],
    [
      'node:*',
      ...builtinModules.filter((name) => !name.startsWith('node:')),
      '@nestjs/*',
      '@ai-engineering-os/server',
      '@ai-engineering-os/db',
      '@ai-engineering-os/orchestration',
      '@ai-engineering-os/runtime',
      '@ai-engineering-os/model-providers',
      '@ai-engineering-os/agent-runtimes',
    ],
  ),
);
