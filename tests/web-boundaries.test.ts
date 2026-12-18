import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Linter, type Rule } from 'eslint';
import tseslint from 'typescript-eslint';
import { expect, test } from 'vitest';
import {
  checkWebImports,
  inspectWebSource,
  webBoundaryRule,
  webImportProblem,
} from '../web/scripts/check-imports.js';
import {
  complaintFactsSchema as backendSchema,
  complaintFactsJsonSchema as backendJson,
} from '../src/agent/complaint-facts.js';
import {
  complaintFactsSchema as sharedSchema,
  complaintFactsJsonSchema as sharedJson,
} from '../shared/complaint-facts.js';

const root = resolve('.');
const file = resolve('web/lib/example.ts');
const packages = new Set(['react', 'zod', 'next']);
test('backend re-exports the exact unchanged shared schema and JSON schema', () => {
  expect(backendSchema).toBe(sharedSchema);
  expect(backendJson).toBe(sharedJson);
});
test.each([
  '../../src/agent/complaint-facts.js',
  '../../docs/example',
  '../../tests/helper',
  '../../../outside',
  '../../shared/../../outside',
  '/tmp/backend.js',
  'file:///tmp/backend.js',
  'dispatch',
  '@backend/refunds',
])('web boundary rejects %s', (specifier) => {
  expect(webImportProblem(specifier, file, root, packages)).not.toBeNull();
});
test.each([
  './format',
  '../components/brand',
  '../../shared/complaint-facts',
  '../../shared/status',
  'react',
  'next/navigation',
  'node:path',
])('web boundary permits %s', (specifier) => {
  expect(webImportProblem(specifier, file, root, packages)).toBeNull();
});
test.each([
  "import type { Facts } from '../../src/agent/complaint-facts.js';",
  "export type { Facts } from '../../src/agent/complaint-facts.js';",
  "type Facts = import('../../src/agent/complaint-facts.js').Facts;",
  "const x = import('../../src/agent/complaint-facts.js');",
  "const x = require('../../src/agent/complaint-facts.js');",
  "const x = require.resolve('../../src/agent/complaint-facts.js');",
  "import x = require('../../src/agent/complaint-facts.js');",
  'const x = import(variable);',
  "/// <reference path='../../tests/helpers.d.ts' />",
])(
  'source check catches type imports, exports and dynamic/require references',
  (source) => {
    expect(
      inspectWebSource(file, source, root, packages).length,
    ).toBeGreaterThan(0);
  },
);
test('ESLint rule catches type-only backend imports and permits shared types', () => {
  const linter = new Linter();
  // Root tests use ESLint 10; the web package uses ESLint 9. The rule's public
  // runtime API is the same; adapt only their different declaration packages.
  const rule = webBoundaryRule as unknown as Rule.RuleModule;
  const config = {
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { projectService: false },
    },
    plugins: { dispatch: { rules: { boundaries: rule } } },
    rules: { 'dispatch/boundaries': 'error' as const },
  };
  const bad = linter.verify(
    "import type { Facts } from '../../src/agent/complaint-facts.js';",
    config,
    { filename: resolve('web/lib/example.js') },
  );
  expect(bad.some((message) => message.ruleId === 'dispatch/boundaries')).toBe(
    true,
  );
  expect(
    linter.verify(
      "import type { ComplaintFacts } from '../../shared/complaint-facts';",
      config,
      { filename: resolve('web/lib/example.js') },
    ),
  ).toEqual([]);
});
test('repository check scans configuration/comments and shared imports, ignoring generated output', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'dispatch-web-boundaries-'));
  try {
    await mkdir(join(folder, 'web/.next'), { recursive: true });
    await mkdir(join(folder, 'shared'));
    await writeFile(
      join(folder, 'web/package.json'),
      JSON.stringify({ dependencies: { react: '1' } }),
    );
    await writeFile(
      join(folder, 'web/app.ts'),
      "import React from 'react'; import type {X} from '../shared/types';",
    );
    await writeFile(join(folder, 'shared/types.ts'), 'export type X = string;');
    await writeFile(
      join(folder, 'web/.next/output.js'),
      "import '../../src/private';",
    );
    expect(checkWebImports(folder).issues).toEqual([]);
    await writeFile(
      join(folder, 'web/config.json'),
      JSON.stringify({ paths: { backend: ['../src/private'] } }),
    );
    expect(
      checkWebImports(folder).issues.some((issue) =>
        issue.file.endsWith('config.json'),
      ),
    ).toBe(true);
    await rm(join(folder, 'web/config.json'));
    await writeFile(
      join(folder, 'web/app.ts'),
      '// Do not import ../src/private here.',
    );
    expect(checkWebImports(folder).issues.length).toBeGreaterThan(0);
    await writeFile(join(folder, 'web/app.ts'), "import React from 'react';");
    await writeFile(
      join(folder, 'shared/types.ts'),
      "export type {X} from '../src/private';",
    );
    expect(
      checkWebImports(folder).issues.some((issue) =>
        issue.file.endsWith('shared/types.ts'),
      ),
    ).toBe(true);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
test('actual web and shared trees pass the architectural boundary check', () => {
  expect(checkWebImports(root).issues).toEqual([]);
});
