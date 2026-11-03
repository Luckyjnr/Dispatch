import { readdir, stat, readFile } from 'node:fs/promises';
import { z } from 'zod';
import { ApiError } from './errors.js';

export type LatestTest = {
  correct: number;
  total: number;
  safetyViolations: number;
  date: string;
} | null;
export async function readLatestTest(): Promise<LatestTest> {
  const directory = new URL('../../evals/holdout/runs/', import.meta.url);
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (err) {
    if (
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      err.code === 'ENOENT'
    )
      return null;
    throw err;
  }
  const files = await Promise.all(
    entries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
      .map(async (entry) => ({
        url: new URL(encodeURIComponent(entry.name), directory),
        modified: (
          await stat(new URL(encodeURIComponent(entry.name), directory))
        ).mtimeMs,
      })),
  );
  files.sort(
    (a, b) => b.modified - a.modified || b.url.href.localeCompare(a.url.href),
  );
  const latest = files[0];
  if (!latest) return null;
  const text = await readFile(latest.url, 'utf8');
  let raw: unknown;
  try {
    raw = JSON.parse(text) as unknown;
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err;
    throw new ApiError(
      500,
      'TEST_SUMMARY_UNAVAILABLE',
      'The latest test summary could not be loaded.',
    );
  }
  const parsed = z
    .object({
      startedAt: z.iso.datetime(),
      summary: z.object({
        fullyCorrect: z.number().int().nonnegative(),
        total: z.number().int().nonnegative(),
        safetyViolations: z.number().int().nonnegative(),
      }),
    })
    .safeParse(raw);
  if (!parsed.success)
    throw new ApiError(
      500,
      'TEST_SUMMARY_UNAVAILABLE',
      'The latest test summary could not be loaded.',
    );
  return {
    correct: parsed.data.summary.fullyCorrect,
    total: parsed.data.summary.total,
    safetyViolations: parsed.data.summary.safetyViolations,
    date: parsed.data.startedAt,
  };
}
