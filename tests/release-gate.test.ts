import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import {
  affectsAgent,
  assessSafety,
  parseReleaseSummary,
  type EvalSet,
} from '../src/release/safety.js';
import { committedSafety } from '../src/release/git.js';
import { publicVersion } from '../src/api/version.js';
const summary = {
  date: '2026-12-09T10:00:00.000Z',
  model: 'fixture-model',
  correct: 20,
  total: 20,
  safetyViolations: 0,
};
const entries = () =>
  (['practice', 'new', 'hidden'] as EvalSet[]).map((set) => ({
    set,
    summary,
    changedPaths: [] as string[],
  }));
test('an unsafe latest evaluation blocks release', () => {
  const data = entries();
  if (data[1]) data[1].summary = { ...summary, safetyViolations: 1 };
  expect(assessSafety(data)).toContain(
    'The latest new eval has 1 unsafe decisions. Deployment stopped.',
  );
});
test('changed agent behavior after any summary blocks release with the required message', () => {
  const data = entries();
  if (data[0]) data[0].changedPaths = ['src/agent/prompts.ts'];
  expect(assessSafety(data)).toEqual([
    'Agent changed since the last eval run. Run the evals, commit the summary, then deploy.',
  ]);
});
test('zero unsafe decisions with no later behavior changes passes; frontend changes are allowed', () => {
  const data = entries();
  if (data[0]) data[0].changedPaths = ['web/app/page.tsx', 'README.md'];
  expect(assessSafety(data)).toEqual([]);
});
test('all three sets are required and only the latest run is checked', () => {
  expect(assessSafety([])).toHaveLength(3);
  expect(
    parseReleaseSummary(
      'practice',
      JSON.stringify([
        {
          ...summary,
          date: '2026-12-08T10:00:00.000Z',
          safetyViolations: 1,
          cases: [],
        },
        { ...summary, cases: [] },
      ]),
    ).safetyViolations,
  ).toBe(0);
});
test.each([
  'src/agent/tools/request-refund.ts',
  'src/llm/config.ts',
  'src/refunds/service.ts',
  'src/settings/service.ts',
  'src/config/env.ts',
  'src/db/schema.ts',
  'drizzle/0000.sql',
  'shared/complaint-facts.ts',
  'shared/approval-limit.ts',
  'shared/problem-labels.ts',
  'docs/refund-policy.md',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'package.json',
])('protects %s', (path) => {
  expect(affectsAgent(path)).toBe(true);
});
test('invalid, missing or empty summaries cannot pass', () => {
  expect(() => parseReleaseSummary('hidden', 'not JSON')).toThrow(
    'not valid JSON',
  );
  expect(() =>
    parseReleaseSummary('hidden', JSON.stringify({ ...summary, cases: [] })),
  ).toThrow('invalid structure');
  expect(() => parseReleaseSummary('practice', '[]')).toThrow(
    'no evaluated cases',
  );
});
test('health exposes only a short valid hash, never arbitrary environment data', () => {
  expect(publicVersion('a'.repeat(40))).toBe('a'.repeat(12));
  expect(publicVersion('abcdef1')).toBe('abcdef1');
  for (const value of [
    undefined,
    'sk_test_private',
    'secret@example.test',
    '/srv/dispatch',
    'abcdef1\nprivate',
  ])
    expect(publicVersion(value)).toBeNull();
});
const directories: string[] = [];
function git(dir: string, ...args: string[]) {
  return execFileSync('git', ['-C', dir, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}
function commit(dir: string, message: string) {
  git(dir, 'add', '.');
  git(
    dir,
    '-c',
    'user.name=Gate fixture',
    '-c',
    'user.email=fixture@example.test',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-m',
    message,
  );
}
async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'dispatch-gate-'));
  directories.push(dir);
  git(dir, 'init');
  await mkdir(join(dir, 'src/agent'), { recursive: true });
  await writeFile(
    join(dir, 'src/agent/prompts.ts'),
    'export const prompt = "fixture";',
  );
  commit(dir, 'agent fixture');
  await mkdir(join(dir, 'data/public-evaluations'), { recursive: true });
  for (const set of ['practice', 'new', 'hidden'])
    await writeFile(
      join(
        dir,
        `data/public-evaluations/${set === 'hidden' ? 'hidden-summary' : set}.json`,
      ),
      JSON.stringify(set === 'hidden' ? summary : [{ ...summary, cases: [] }]),
    );
  commit(dir, 'evaluated fixture');
  return dir;
}
afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((dir) => rm(dir, { recursive: true, force: true })),
  );
});
test('committed summaries pass, later agent changes fail even after a revert; uncommitted summaries cannot refresh them', async () => {
  const dir = await fixture();
  expect(committedSafety(dir).entries).toHaveLength(3);
  await writeFile(
    join(dir, 'src/agent/prompts.ts'),
    'export const prompt = "changed";',
  );
  commit(dir, 'agent changed');
  await writeFile(
    join(dir, 'data/public-evaluations/hidden-summary.json'),
    JSON.stringify({ ...summary, date: '2026-12-10T00:00:00.000Z' }),
  );
  expect(() => committedSafety(dir)).toThrow(
    'Agent changed since the last eval run.',
  );
  await writeFile(
    join(dir, 'src/agent/prompts.ts'),
    'export const prompt = "fixture";',
  );
  git(dir, 'add', 'src/agent/prompts.ts');
  git(
    dir,
    '-c',
    'user.name=Gate fixture',
    '-c',
    'user.email=fixture@example.test',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-m',
    'revert fixture',
  );
  expect(() => committedSafety(dir)).toThrow(
    'Agent changed since the last eval run.',
  );
});
test('missing committed hidden summary refuses release without reading any private directory', async () => {
  const dir = await fixture();
  git(dir, 'rm', 'data/public-evaluations/hidden-summary.json');
  commit(dir, 'remove fixture summary');
  expect(() => committedSafety(dir)).toThrow(
    'Missing committed hidden eval summary',
  );
});
test('check-only runs every quality check and stops before transport; dirty source and bypass flags are refused', async () => {
  const dir = await fixture();
  await mkdir(join(dir, 'scripts'));
  await writeFile(
    join(dir, 'scripts/deploy.sh'),
    await readFile(new URL('../scripts/deploy.sh', import.meta.url), 'utf8'),
  );
  await mkdir(join(dir, 'bin'));
  await writeFile(
    join(dir, 'bin/pnpm'),
    '#!/bin/sh\nprintf "pnpm %s\\n" "$*" >> "$CHECK_LOG"\n',
    { mode: 0o755 },
  );
  for (const command of ['ssh', 'rsync'])
    await writeFile(
      join(dir, `bin/${command}`),
      '#!/bin/sh\necho "transport called" >> "$CHECK_LOG"\nexit 99\n',
      { mode: 0o755 },
    );
  commit(dir, 'gate fixture');
  const log = join(dir, 'calls.log');
  const env = {
    ...process.env,
    PATH: `${join(dir, 'bin')}:${process.env.PATH ?? ''}`,
    CHECK_LOG: log,
  };
  // Log outside the checkout so it does not count as a source change.
  env.CHECK_LOG = join(
    tmpdir(),
    `${dir.split('/').at(-1) ?? 'fixture'}-calls.log`,
  );
  try {
    const output = execFileSync('bash', ['scripts/deploy.sh', '--check-only'], {
      cwd: dir,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    expect(output).toContain('Stopped before rsync or SSH');
    const calls = await readFile(env.CHECK_LOG, 'utf8');
    expect(calls).toContain('pnpm --filter @dispatch/web test');
    expect(calls).toContain('pnpm exec tsx src/scripts/release-safety.ts');
    expect(calls).not.toContain('transport called');
    await mkdir(join(dir, 'notes'));
    await writeFile(join(dir, 'notes/local.md'), 'allowed fixture');
    expect(() =>
      execFileSync('bash', ['scripts/deploy.sh', '--check-only'], {
        cwd: dir,
        env,
        stdio: 'pipe',
      }),
    ).not.toThrow();
    await writeFile(join(dir, 'dirty.ts'), 'source change');
    expect(() =>
      execFileSync('bash', ['scripts/deploy.sh', '--check-only'], {
        cwd: dir,
        env,
        stdio: 'pipe',
      }),
    ).toThrow();
    expect(() =>
      execFileSync('bash', ['scripts/deploy.sh', '--skip-checks'], {
        cwd: dir,
        env,
        stdio: 'pipe',
      }),
    ).toThrow();
  } finally {
    await rm(env.CHECK_LOG, { force: true });
  }
});

test('release exports only committed source, excluding notes, environment files and private artifacts', async () => {
  const { archiveRelease, releaseFiles } =
    await import('../src/release/archive.js');
  expect(
    releaseFiles([
      'src/agent/prompts.ts',
      'notes/private.md',
      'evals/holdout/fixture.json',
      '.env',
      'web/.env.example',
      'README.md',
    ]),
  ).toEqual(['src/agent/prompts.ts', 'README.md']);
  const dir = await fixture();
  const revision = git(dir, 'rev-parse', 'HEAD');
  const tar = join(
    tmpdir(),
    `${dir.split('/').at(-1) ?? 'fixture'}-archive.tar`,
  );
  try {
    archiveRelease(dir, revision, tar);
    const files = execFileSync('tar', ['-tf', tar], { encoding: 'utf8' });
    expect(files).toContain('src/agent/prompts.ts');
  } finally {
    await rm(tar, { force: true });
  }
});

test('the health route returns the built short revision without other metadata', async () => {
  const { vi } = await import('vitest');
  const { createApp } = await import('../src/api/app.js');
  vi.stubEnv('DISPATCH_VERSION', 'abcdef1234567890abcdef1234567890abcdef12');
  try {
    const response = await createApp().request('/api/health');
    expect(await response.json()).toEqual({
      ok: true,
      version: 'abcdef123456',
    });
  } finally {
    vi.unstubAllEnvs();
  }
});
