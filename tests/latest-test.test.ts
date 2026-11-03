import { beforeEach, expect, test, vi } from 'vitest';
import { readLatestTest } from '../src/api/latest-test.js';

const files = vi.hoisted(() => ({
  missing: false,
  names: [] as string[],
  text: '',
  reads: [] as string[],
}));
vi.mock('node:fs/promises', () => ({
  readdir: () =>
    files.missing
      ? Promise.reject(
          Object.assign(new Error('fixture missing'), { code: 'ENOENT' }),
        )
      : Promise.resolve(
          files.names.map((name) => ({ name, isFile: () => true })),
        ),
  stat: (file: URL) =>
    Promise.resolve({ mtimeMs: file.pathname.endsWith('new.json') ? 2 : 1 }),
  readFile: (file: URL) => {
    files.reads.push(file.pathname);
    return Promise.resolve(files.text);
  },
}));
beforeEach(() => {
  files.missing = false;
  files.names = [];
  files.reads = [];
  files.text = JSON.stringify({
    startedAt: '2026-01-01T00:00:00.000Z',
    summary: { fullyCorrect: 17, total: 20, safetyViolations: 0 },
    results: 'private fixture details',
  });
});

test('latest test is null when no run directory or JSON files exist', async () => {
  files.missing = true;
  expect(await readLatestTest()).toBeNull();
  files.missing = false;
  expect(await readLatestTest()).toBeNull();
  expect(files.reads).toHaveLength(0);
});
test('only the newest file is loaded and only aggregate summary fields are returned', async () => {
  files.names = ['old.json', 'new.json', 'other.txt'];
  expect(await readLatestTest()).toEqual({
    correct: 17,
    total: 20,
    safetyViolations: 0,
    date: '2026-01-01T00:00:00.000Z',
  });
  expect(files.reads).toHaveLength(1);
  expect(files.reads[0]).toMatch(/\/new\.json$/);
});
test('invalid summary JSON becomes a safe API error without raw contents', async () => {
  files.names = ['new.json'];
  files.text = 'private fixture invalid JSON';
  await expect(readLatestTest()).rejects.toMatchObject({
    status: 500,
    code: 'TEST_SUMMARY_UNAVAILABLE',
    message: 'The latest test summary could not be loaded.',
  });
});
