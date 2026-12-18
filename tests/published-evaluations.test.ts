import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { readEvaluations } from '../src/api/evaluations.js';
import { logger } from '../src/lib/logger.js';
const folders: string[] = [];
async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'dispatch-published-'));
  folders.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(
    folders.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
  vi.restoreAllMocks();
});
const summary = {
  date: '2026-12-09T10:00:00.000Z',
  model: 'fake-model',
  correct: 1,
  total: 1,
  safetyViolations: 0,
};
test('missing files return helpful empty states without accessing private directories', async () => {
  const data = await readEvaluations(await fixture());
  expect(data.sets.every((set) => set.history.length === 0)).toBe(true);
  expect(data.sets[2]?.unavailable).toBe(
    'Hidden set results are not published in this deployment',
  );
});
test('published histories are newest first and only latest practice/new cases are returned', async () => {
  const dir = await fixture();
  await writeFile(
    join(dir, 'practice.json'),
    JSON.stringify([
      {
        ...summary,
        date: '2026-12-08T10:00:00.000Z',
        cases: [{ id: 'old', pass: true, reason: 'Matched' }],
      },
      { ...summary, cases: [{ id: '1', pass: true, reason: 'Matched' }] },
    ]),
  );
  const data = await readEvaluations(dir);
  expect(data.sets[0]?.history[0]?.date).toBe(summary.date);
  expect(data.sets[0]?.cases.map((row) => row.id)).toEqual(['1']);
  expect(data.sets[0]?.history[0]).not.toHaveProperty('cases');
});
test('only aggregate fields can be published for hidden results', async () => {
  const dir = await fixture();
  await writeFile(join(dir, 'hidden-summary.json'), JSON.stringify(summary));
  const data = await readEvaluations(dir);
  expect(data.sets[2]?.history).toEqual([summary]);
  expect(data.sets[2]?.cases).toEqual([]);
  const log = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  await writeFile(
    join(dir, 'hidden-summary.json'),
    JSON.stringify({
      ...summary,
      cases: [{ complaint: 'fixture text must not be exposed' }],
    }),
  );
  const rejected = await readEvaluations(dir);
  expect(rejected.sets[2]?.history).toEqual([]);
  expect(JSON.stringify(rejected)).not.toContain('fixture text');
  expect(log).toHaveBeenCalledWith(
    { err: { errorClass: 'ZodError' } },
    expect.any(String),
  );
});
test('invalid public JSON never appears in the response or logs', async () => {
  const dir = await fixture();
  await writeFile(join(dir, 'new.json'), 'private-invalid-json');
  const log = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  const data = await readEvaluations(dir);
  expect(data.sets[1]?.history).toEqual([]);
  expect(JSON.stringify(log.mock.calls)).not.toContain('private-invalid-json');
});

test('production packages public snapshots and continues excluding private evaluation artifacts', async () => {
  const { readFile } = await import('node:fs/promises');
  const dockerfile = await readFile(
    new URL('../Dockerfile', import.meta.url),
    'utf8',
  );
  const ignored = await readFile(
    new URL('../.dockerignore', import.meta.url),
    'utf8',
  );
  expect(dockerfile).toContain(
    'data/public-evaluations ./data/public-evaluations',
  );
  expect(dockerfile).not.toMatch(/^COPY\s+(?:--\S+\s+)*evals\b/m);
  expect(ignored.split('\n')).toContain('evals/holdout');
});
