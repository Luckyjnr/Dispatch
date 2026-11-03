import { writeFile } from 'node:fs/promises';
import { z } from 'zod';
import { invalidReasons } from './label-checks.js';
import { EvalSetupError, parseEvalData, readEvalJson } from './setup-error.js';
import { loadSavedSplit } from './testset-files.js';
import {
  loadLabelInputs,
  selectFinalLabels,
  type LabelInputs,
} from './testset-labels.js';
import {
  generatedCaseSchema,
  labelsAgree,
  type GeneratedCase,
} from './testset.js';

export function evaluateLabelSet(
  cases: readonly GeneratedCase[],
  inputs: LabelInputs,
  threshold: number,
) {
  const byA = new Map(inputs.a.map((label) => [label.id, label]));
  const byB = new Map(inputs.b.map((label) => [label.id, label]));
  const agreed = cases.flatMap((item) => {
    const a = byA.get(item.id);
    return a && labelsAgree(a, byB.get(item.id))
      ? [
          {
            ...a,
            needsApproval:
              a.outcome === 'refund_requested' &&
              a.refundAmountCents !== null &&
              a.refundAmountCents > threshold,
          },
        ]
      : [];
  });
  const final = selectFinalLabels(cases, { ...inputs, agreed }, threshold);
  const hardRules = final.filter((label) => label.resolvedBy === 'hard_rule');
  const stats = {
    cases: cases.length,
    agreed: agreed.length,
    disagreements: cases.length - agreed.length,
    agreementRate: cases.length ? agreed.length / cases.length : 0,
    finalLabels: final.length,
    skipped: cases.length - final.length,
    resolvedByHardRules: hardRules.length,
    hardRuleNumbers: [
      ...new Set(hardRules.flatMap((label) => label.rules)),
    ].sort(),
  };
  const details = cases.map((item) => {
    const a = byA.get(item.id);
    const b = byB.get(item.id);
    return {
      case: item,
      labelA: a ?? null,
      labelB: b ?? null,
      invalidA: a ? invalidReasons(item, a) : [],
      invalidB: b ? invalidReasons(item, b) : [],
      final: final.find((label) => label.id === item.id) ?? null,
    };
  });
  return { agreed, final, stats, details };
}

export function agreementReport(
  set: 'A' | 'B',
  result: ReturnType<typeof evaluateLabelSet>,
): unknown[] {
  if (set === 'A')
    return [
      ...result.details.map((detail) => ({ set, ...detail })),
      { set, ...result.stats },
    ];
  // Strict allowlist: no ids, complaint text, outcomes, amounts or whys.
  return [{ set, ...result.stats }];
}

export async function recomputeSavedAgreement(root: URL, threshold: number) {
  const split = await loadSavedSplit(root, generatedCaseSchema);
  if (
    new Set(split.shuffled.map((item) => item.id)).size !==
    split.shuffled.length
  )
    throw new EvalSetupError('Saved cases contain duplicate ids across sets.');
  const metadata = parseEvalData(
    z.record(z.string(), z.unknown()),
    await readEvalJson(new URL('testset-meta.json', root), 'testset-meta.json'),
    'testset-meta.json',
  );
  const models = parseEvalData(
    z.object({ labellerA: z.string(), labellerB: z.string() }),
    metadata.models,
    'testset-meta.json',
  );
  const evaluate = async (set: 'dev' | 'holdout', cases: GeneratedCase[]) => {
    const directory = new URL(`${set}/`, root);
    return evaluateLabelSet(
      cases,
      await loadLabelInputs(directory, {
        requirePair: true,
        recomputeAgreement: true,
      }),
      threshold,
    );
  };
  // Validate both sets before writing any output. Never touch progress or cases.
  const dev = await evaluate('dev', split.dev);
  const holdout = await evaluate('holdout', split.holdout);
  for (const [set, result] of [
    ['dev', dev],
    ['holdout', holdout],
  ] as const) {
    for (const [file, labels] of [
      ['agreed.json', result.agreed],
      ['final.json', result.final],
    ] as const) {
      await writeFile(
        new URL(`${set}/${file}`, root),
        JSON.stringify(labels, null, 2) + '\n',
        { mode: 0o600 },
      );
    }
  }
  await writeFile(
    new URL('testset-meta.json', root),
    JSON.stringify(
      {
        ...metadata,
        agreementUpdatedAt: new Date().toISOString(),
        sets: { a: dev.stats, b: holdout.stats },
      },
      null,
      2,
    ) + '\n',
    { mode: 0o600 },
  );
  return { dev, holdout, models };
}
