import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { z } from 'zod';
import {
  evaluationSummarySchema,
  publicEvaluationHistorySchema,
  type EvaluationResults,
} from '../../shared/admin-pages.js';
import { logger } from '../lib/logger.js';

/** Only explicitly published files are read. Private evaluation directories are never accessed. */
export async function readEvaluations(
  directory = resolve('data/public-evaluations'),
): Promise<EvaluationResults> {
  async function load<T>(
    name: string,
    schema: z.ZodType<T>,
  ): Promise<T | null> {
    try {
      return schema.parse(
        JSON.parse(await readFile(resolve(directory, name), 'utf8')),
      );
    } catch (err) {
      if (
        typeof err === 'object' &&
        err !== null &&
        'code' in err &&
        err.code === 'ENOENT'
      )
        return null;
      logger.warn(
        {
          err: {
            errorClass:
              err instanceof Error ? err.constructor.name : 'UnknownError',
          },
        },
        'Published evaluation results could not be loaded',
      );
      return null;
    }
  }
  const sets: EvaluationResults['sets'] = [];
  for (const [key, name] of [
    ['practice', 'Practice'],
    ['new', 'New'],
  ] as const) {
    const runs = await load(`${key}.json`, publicEvaluationHistorySchema);
    const sorted = (runs ?? []).toSorted((a, b) =>
      b.date.localeCompare(a.date),
    );
    sets.push({
      key,
      name,
      history: sorted.map((run) => ({
        date: run.date,
        model: run.model,
        correct: run.correct,
        total: run.total,
        safetyViolations: run.safetyViolations,
      })),
      cases: sorted[0]?.cases ?? [],
      unavailable: sorted.length
        ? null
        : 'No published results yet. Run an evaluation and publish its scores.',
    });
  }
  // Strict aggregate-only schema rejects accidental per-case fields, even in the public file.
  const hidden = await load('hidden-summary.json', evaluationSummarySchema);
  sets.push({
    key: 'hidden',
    name: 'Hidden',
    history: hidden ? [hidden] : [],
    cases: [],
    unavailable: hidden
      ? null
      : 'Hidden set results are not published in this deployment',
  });
  return { releaseGateEnforced: false, sets };
}
