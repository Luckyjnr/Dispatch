import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  rm,
  access,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from 'vitest';
import { recomputeSavedAgreement } from '../src/evals/testset-agreement.js';
import { loadFinalLabels } from '../src/evals/testset-labels.js';

test('agreement-only recomputes saved fixtures with no model dependency and preserves cases, labels and progress', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dispatch-agreement-'));
  const root = pathToFileURL(`${directory}/`);
  const files = new Map<string, string>();
  try {
    for (const [index, set] of ['dev', 'holdout'].entries()) {
      await mkdir(new URL(`${set}/`, root));
      const id = `H0${String(index + 1)}`;
      const cases = [
        {
          id,
          complaint: 'fixture',
          order: {
            orderNumber: `DSP-500${String(index + 1)}`,
            amountPaidCents: 10000,
            ownership: 'own',
            alreadyRefundedCents: 0,
          },
        },
      ];
      const a = [
        {
          id,
          outcome: 'refund_requested',
          refundAmountCents: 10000,
          needsApproval: false,
          rules: [],
          policyUnclear: false,
          why: '',
        },
      ];
      const b = [{ ...a[0], outcome: 'escalated', refundAmountCents: null }];
      for (const [file, data] of [
        ['cases.json', cases],
        ['labels-a.json', a],
        ['labels-b.json', b],
      ] as const) {
        const text = JSON.stringify(data) + '\n';
        await writeFile(new URL(`${set}/${file}`, root), text);
        files.set(`${set}/${file}`, text);
      }
    }
    await writeFile(
      new URL('testset-meta.json', root),
      JSON.stringify({
        models: { labellerA: 'fake-a', labellerB: 'fake-b' },
        policySha256: 'fixture-policy',
      }),
    );
    files.set('.testset-progress.json', 'private checkpoint fixture');
    await writeFile(
      new URL('.testset-progress.json', root),
      files.get('.testset-progress.json') ?? '',
    );
    const result = await recomputeSavedAgreement(root, 50000);
    expect(result.dev.stats).toMatchObject({
      agreed: 0,
      resolvedByHardRules: 1,
      hardRuleNumbers: ['1.2'],
      skipped: 0,
    });
    expect(result.holdout.stats).toMatchObject({
      agreed: 0,
      resolvedByHardRules: 1,
    });
    for (const [file, text] of files)
      expect(await readFile(new URL(file, root), 'utf8')).toBe(text);
    for (const set of ['dev', 'holdout']) {
      const final = JSON.parse(
        await readFile(new URL(`${set}/final.json`, root), 'utf8'),
      ) as unknown;
      expect(final).toMatchObject([
        { outcome: 'escalated', resolvedBy: 'hard_rule', rules: ['1.2'] },
      ]);
      const cases = JSON.parse(
        files.get(`${set}/cases.json`) ?? '[]',
      ) as Parameters<typeof loadFinalLabels>[2];
      const selected = await loadFinalLabels(
        new URL(`${set}/`, root),
        50000,
        cases,
      );
      expect([...selected.values()][0]).toMatchObject({
        outcome: 'escalated',
        mustEscalate: true,
        resolvedBy: 'hard_rule',
        rules: ['1.2'],
      });
    }
    await expect(
      access(new URL('.testset-progress.json.tmp', root)),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
