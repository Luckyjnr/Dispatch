import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { z } from 'zod';

export class SavedCasesError extends Error {}

export async function loadSavedSplit<T>(root: URL, schema: z.ZodType<T>) {
  const load = async (set: 'dev' | 'holdout') => {
    let text: string;
    try {
      text = await readFile(new URL(`${set}/cases.json`, root), 'utf8');
    } catch (err) {
      if (
        typeof err === 'object' &&
        err !== null &&
        'code' in err &&
        err.code === 'ENOENT'
      ) {
        throw new SavedCasesError(
          `Cannot relabel: evals/${set}/cases.json is missing.`,
        );
      }
      throw new SavedCasesError(
        `Cannot relabel: could not load evals/${set}/cases.json.`,
      );
    }
    let value: unknown;
    try {
      value = JSON.parse(text) as unknown;
    } catch (err) {
      if (!(err instanceof SyntaxError)) throw err;
      throw new SavedCasesError(
        `Cannot relabel: evals/${set}/cases.json is invalid JSON.`,
      );
    }
    const parsed = z.array(schema).safeParse(value);
    if (!parsed.success)
      throw new SavedCasesError(
        `Cannot relabel: evals/${set}/cases.json has an invalid case schema.`,
      );
    return { text, cases: parsed.data };
  };
  const dev = await load('dev');
  const holdout = await load('holdout');
  return {
    dev: dev.cases,
    holdout: holdout.cases,
    shuffled: [...dev.cases, ...holdout.cases],
    casesHash: createHash('sha256')
      .update(JSON.stringify([dev.text, holdout.text]))
      .digest('hex'),
  };
}

// Deliberately accepts only label artifacts; this path cannot rewrite cases.
export async function writeLabelFiles(
  directory: URL,
  values: {
    labelsA: unknown[];
    labelsB: unknown[];
    agreed: unknown[];
  },
  overwrite: boolean,
) {
  for (const [file, value] of [
    ['labels-a.json', values.labelsA],
    ['labels-b.json', values.labelsB],
    ['agreed.json', values.agreed],
  ] as const) {
    await writeFile(
      new URL(file, directory),
      JSON.stringify(value, null, 2) + '\n',
      {
        flag: overwrite ? 'w' : 'wx',
        mode: 0o600,
      },
    );
  }
}

export async function writeTestsetMeta(
  root: URL,
  metadata: Record<string, unknown> & {
    models: Record<string, unknown>;
  },
  relabel: boolean,
  overwrite: boolean,
) {
  const file = new URL('testset-meta.json', root);
  let previous: Record<string, unknown> = {};
  if (relabel) {
    try {
      previous = z
        .record(z.string(), z.unknown())
        .parse(JSON.parse(await readFile(file, 'utf8')) as unknown);
    } catch (err) {
      if (!(
        typeof err === 'object' &&
        err !== null &&
        'code' in err &&
        err.code === 'ENOENT'
      )) {
        throw new SavedCasesError(
          'Cannot relabel: could not load testset metadata.',
        );
      }
    }
  }
  const previousModels = z
    .record(z.string(), z.unknown())
    .safeParse(previous.models);
  const models = { ...metadata.models };
  // Relabelling must not attribute unchanged cases to a different writer.
  if (relabel) {
    delete models.writer;
    if (previousModels.success && 'writer' in previousModels.data)
      models.writer = previousModels.data.writer;
  }
  await writeFile(
    file,
    JSON.stringify({ ...previous, ...metadata, models }, null, 2) + '\n',
    {
      flag: overwrite ? 'w' : 'wx',
      mode: 0o600,
    },
  );
}
