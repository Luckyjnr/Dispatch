import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from 'vitest';
import { z } from 'zod';
import {
  loadSavedSplit,
  writeLabelFiles,
  writeTestsetMeta,
} from '../src/evals/testset-files.js';

// Opaque fixtures exercise file handling without authoring complaints or labels.
test('relabel rewrites label artifacts and metadata while preserving both case files byte for byte', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dispatch-relabel-'));
  const root = pathToFileURL(`${directory}/`);
  const original = {
    dev: '[ { "id": "second" } ]\n',
    holdout: '[\n{"id":"first"}\n]\n',
  };
  try {
    for (const set of ['dev', 'holdout'] as const) {
      const folder = new URL(`${set}/`, root);
      await mkdir(folder);
      await writeFile(new URL('cases.json', folder), original[set]);
      for (const file of ['labels-a.json', 'labels-b.json', 'agreed.json'])
        await writeFile(new URL(file, folder), '["old"]');
    }
    await writeFile(
      new URL('testset-meta.json', root),
      JSON.stringify({
        models: { writer: 'original-writer', labellerA: 'old-a' },
        policySha256: 'old',
      }),
    );
    const saved = await loadSavedSplit(
      root,
      z.strictObject({ id: z.string() }),
    );
    expect(saved.dev).toEqual([{ id: 'second' }]);
    expect(saved.holdout).toEqual([{ id: 'first' }]);
    for (const set of ['dev', 'holdout'] as const) {
      const folder = new URL(`${set}/`, root);
      await writeLabelFiles(
        folder,
        { labelsA: [], labelsB: [], agreed: [] },
        true,
      );
      expect(await readFile(new URL('cases.json', folder), 'utf8')).toBe(
        original[set],
      );
      for (const file of ['labels-a.json', 'labels-b.json', 'agreed.json'])
        expect(
          JSON.parse(await readFile(new URL(file, folder), 'utf8')),
        ).toEqual([]);
    }
    await writeTestsetMeta(
      root,
      {
        models: { writer: 'ignored', labellerA: 'new-a', labellerB: 'new-b' },
        date: 'new-date',
        policySha256: 'new-hash',
      },
      true,
      true,
    );
    expect(
      JSON.parse(await readFile(new URL('testset-meta.json', root), 'utf8')),
    ).toEqual({
      models: {
        writer: 'original-writer',
        labellerA: 'new-a',
        labellerB: 'new-b',
      },
      date: 'new-date',
      policySha256: 'new-hash',
    });
    await writeFile(new URL('dev/cases.json', root), '[]');
    expect(
      (await loadSavedSplit(root, z.strictObject({ id: z.string() })))
        .casesHash,
    ).not.toBe(saved.casesHash);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test.each(['dev', 'holdout'] as const)(
  'relabel reports a missing %s case file clearly',
  async (missing) => {
    const directory = await mkdtemp(
      join(tmpdir(), 'dispatch-relabel-missing-'),
    );
    const root = pathToFileURL(`${directory}/`);
    try {
      const other = missing === 'dev' ? 'holdout' : 'dev';
      await mkdir(new URL(`${other}/`, root));
      await writeFile(new URL(`${other}/cases.json`, root), '[]');
      await expect(loadSavedSplit(root, z.unknown())).rejects.toThrow(
        `Cannot relabel: evals/${missing}/cases.json is missing.`,
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);
