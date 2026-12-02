import { ESLint, Linter } from 'eslint';
import { describe, expect, it } from 'vitest';

const eslint = new ESLint();
const linter = new Linter();

// Exercise the actual repository rules without type-checking nonexistent probe files.
async function boundaryMessages(filePath: string, source: string) {
  const config = (await eslint.calculateConfigForFile(filePath)) as Linter.Config | undefined;
  const rule = config?.rules?.['no-restricted-imports'];
  if (rule === undefined) throw new Error(`Missing boundary rule for ${filePath}`);
  return linter.verify(source, {
    rules: { 'no-restricted-imports': rule },
  });
}

describe('architecture import guards', () => {
  it.each([
    ['packages/domain/src/probe.ts', '@ai-engineering-os/db'],
    ['packages/domain/src/probe.ts', '@nestjs/common'],
    ['packages/domain/src/probe.ts', 'node:fs'],
    ['packages/domain/src/probe.ts', 'fs'],
    ['packages/agent-runtimes/src/mock/probe.ts', 'node:child_process'],
    ['packages/agent-runtimes/src/mock/probe.ts', 'fs'],
    ['packages/agent-runtimes/src/mock/probe.ts', '@ai-engineering-os/db'],
    ['packages/orchestration/src/probe.ts', 'fs'],
    ['packages/orchestration/src/probe.ts', '@ai-engineering-os/db'],
    ['packages/orchestration/src/probe.ts', '@ai-engineering-os/agent-runtimes'],
    ['packages/agent-runtimes/src/probe.ts', '@ai-engineering-os/model-providers'],
    ['packages/model-providers/src/probe.ts', '@ai-engineering-os/agent-runtimes'],
    ['apps/web/src/probe.ts', '@ai-engineering-os/db'],
    ['apps/web/src/probe.ts', 'node:fs'],
    ['apps/web/src/probe.tsx', 'fs'],
    ['apps/web/src/probe.tsx', '@ai-engineering-os/server'],
    ['packages/shared/src/probe.ts', 'path'],
    ['apps/web/src/probe.ts', 'node:sqlite'],
    ['packages/shared/src/probe.ts', '@ai-engineering-os/db'],
    ['packages/db/src/probe.ts', '@nestjs/common'],
    ['packages/db/src/probe.ts', '@ai-engineering-os/orchestration'],
    ['packages/db/src/probe.ts', '@ai-engineering-os/agent-runtimes'],
    ['packages/shared/src/probe.ts', '@ai-engineering-os/runtime'],
    ['packages/tooling/src/probe.ts', '../../db/src/index.js'],
  ])('rejects %s importing %s', async (filePath, dependency) => {
    const messages = await boundaryMessages(filePath, `import value from '${dependency}';`);
    expect(messages.some((message) => message.ruleId === 'no-restricted-imports')).toBe(true);
  });

  it.each([
    ['packages/domain/src/probe.ts', './types.js'],
    ['packages/orchestration/src/probe.ts', '@ai-engineering-os/domain'],
    ['packages/agent-runtimes/src/probe.ts', '@ai-engineering-os/domain'],
    ['packages/model-providers/src/probe.ts', '@ai-engineering-os/domain'],
    ['packages/db/src/probe.ts', 'node:sqlite'],
    ['packages/db/src/probe.ts', '@ai-engineering-os/shared'],
    ['packages/db/src/probe.ts', '@ai-engineering-os/domain'],
    ['packages/agent-runtimes/src/mock/probe.ts', '@ai-engineering-os/domain'],
    ['packages/tooling/test/probe.ts', '../src/environment.js'],
  ])('allows %s importing %s', async (filePath, dependency) => {
    const messages = await boundaryMessages(filePath, `import value from '${dependency}';`);
    expect(messages).toEqual([]);
  });
});
