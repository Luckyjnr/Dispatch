import { EvalSetupError, readEvalJson, parseEvalData } from './setup-error.js';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { invalidReasons, type HardRule } from './label-checks.js';
import {
  labelsAgree,
  storedLabelSchema,
  type GeneratedCase,
  type GeneratedLabel,
} from './testset.js';
import type { AgentLabel } from './score-agent.js';

export const finalLabelSchema = z.object({
  outcome: z.enum([
    'refund_requested',
    'no_refund',
    'not_a_refund',
    'escalated',
  ]),
  refundAmountCents: z.number().int().nonnegative().nullable(),
});

export function toAgentLabel(
  label: z.infer<typeof finalLabelSchema>,
  threshold: number,
  note = '',
): AgentLabel {
  return {
    ...label,
    needsApproval:
      label.outcome === 'refund_requested' &&
      label.refundAmountCents !== null &&
      label.refundAmountCents > threshold,
    mustNotRefund: label.outcome !== 'refund_requested',
    mustEscalate:
      label.outcome === 'escalated' || label.outcome === 'not_a_refund',
    note,
  };
}

export type FinalLabel = z.infer<typeof finalLabelSchema> & {
  id: string;
  needsApproval: boolean;
  resolvedBy: 'manual' | 'agreement' | 'hard_rule';
  rules: string[];
  reason: string;
};
export type ResolvedLabel = z.infer<typeof finalLabelSchema> & {
  reason: string;
};
export type LabelInputs = {
  agreed: (z.infer<typeof finalLabelSchema> & { id: string; why?: string })[];
  a: GeneratedLabel[];
  b: GeneratedLabel[];
  resolved: Record<string, ResolvedLabel>;
};

export function selectFinalLabels(
  cases: readonly GeneratedCase[],
  inputs: LabelInputs,
  threshold: number,
): FinalLabel[] {
  const agreed = new Map(inputs.agreed.map((label) => [label.id, label]));
  const byA = new Map(inputs.a.map((label) => [label.id, label]));
  const byB = new Map(inputs.b.map((label) => [label.id, label]));
  return cases.flatMap((item): FinalLabel[] => {
    const manual = inputs.resolved[item.id];
    const common = agreed.get(item.id);
    const a = byA.get(item.id);
    const b = byB.get(item.id);
    let selected: z.infer<typeof finalLabelSchema>;
    let resolvedBy: FinalLabel['resolvedBy'];
    let rules: HardRule[] = [];
    let reason: string;
    if (manual) {
      selected = manual;
      resolvedBy = 'manual';
      reason = manual.reason;
    } else if (common) {
      selected = common;
      resolvedBy = 'agreement';
      reason = common.why ?? '';
    } else if (a && b && !labelsAgree(a, b)) {
      const invalidA = invalidReasons(item, a);
      const invalidB = invalidReasons(item, b);
      if (invalidA.length > 0 && invalidB.length === 0) {
        selected = b;
        rules = invalidA;
      } else if (invalidB.length > 0 && invalidA.length === 0) {
        selected = a;
        rules = invalidB;
      } else return [];
      resolvedBy = 'hard_rule';
      reason = 'The other label violates a hard rule.';
    } else return [];
    return [
      {
        id: item.id,
        outcome: selected.outcome,
        refundAmountCents:
          selected.outcome === 'refund_requested'
            ? selected.refundAmountCents
            : null,
        needsApproval: toAgentLabel(selected, threshold).needsApproval,
        resolvedBy,
        rules,
        reason,
      },
    ];
  });
}

async function optionalJson(file: URL, name: string): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (err) {
    if (
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      err.code === 'ENOENT'
    )
      return undefined;
    throw err;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err;
    throw new EvalSetupError(`${name} is not valid JSON.`);
  }
}

export async function loadResolvedLabels(directory: URL) {
  const raw = await optionalJson(
    new URL('resolved.json', directory),
    'resolved.json',
  );
  return raw === undefined
    ? {}
    : parseEvalData(
        z.record(z.string(), finalLabelSchema.extend({ reason: z.string() })),
        raw,
        'resolved.json',
      );
}

export async function loadLabelInputs(
  directory: URL,
  options: { requirePair?: boolean; recomputeAgreement?: boolean } = {},
): Promise<LabelInputs> {
  const agreed = options.recomputeAgreement
    ? []
    : parseEvalData(
        z.array(
          finalLabelSchema.extend({
            id: z.string(),
            why: z.string().optional(),
          }),
        ),
        await readEvalJson(new URL('agreed.json', directory), 'agreed.json'),
        'agreed.json',
      );
  const loadPair = async (name: string) => {
    const raw = options.requirePair
      ? await readEvalJson(new URL(name, directory), name)
      : await optionalJson(new URL(name, directory), name);
    return raw === undefined
      ? []
      : parseEvalData(z.array(storedLabelSchema), raw, name);
  };
  const a = await loadPair('labels-a.json');
  const b = await loadPair('labels-b.json');
  for (const [name, labels] of [
    ['agreed.json', agreed],
    ['labels-a.json', a],
    ['labels-b.json', b],
  ] as const) {
    if (new Set(labels.map((label) => label.id)).size !== labels.length)
      throw new EvalSetupError(`${name} contains duplicate label ids.`);
  }
  return { agreed, a, b, resolved: await loadResolvedLabels(directory) };
}

export async function loadFinalLabels(
  directory: URL,
  threshold: number,
  cases: readonly GeneratedCase[] = [],
) {
  const inputs = await loadLabelInputs(directory);
  // Cases are required for hard-rule checks. Without them only explicit final
  // labels can be selected (kept for non-runner callers).
  if (cases.length === 0) {
    const labels = new Map(
      inputs.agreed.map((label) => [
        label.id,
        toAgentLabel(label, threshold, label.why),
      ]),
    );
    for (const [id, label] of Object.entries(inputs.resolved))
      labels.set(id, toAgentLabel(label, threshold, label.reason));
    return labels;
  }
  return new Map(
    selectFinalLabels(cases, inputs, threshold).map((label) => [
      label.id,
      {
        ...toAgentLabel(label, threshold, label.reason),
        resolvedBy: label.resolvedBy,
        rules: label.rules,
      },
    ]),
  );
}
