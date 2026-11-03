import { EvalSetupError, readEvalJson, parseEvalData } from './setup-error.js';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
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

export async function loadFinalLabels(directory: URL, threshold: number) {
  const agreed = parseEvalData(
    z.array(
      finalLabelSchema.extend({ id: z.string(), why: z.string().optional() }),
    ),
    await readEvalJson(new URL('agreed.json', directory), 'agreed.json'),
    'agreed.json',
  );
  if (new Set(agreed.map((label) => label.id)).size !== agreed.length)
    throw new EvalSetupError('agreed.json contains duplicate label ids.');
  const labels = new Map(
    agreed.map((label) => [
      label.id,
      toAgentLabel(label, threshold, label.why),
    ]),
  );
  let resolved: string;
  try {
    resolved = await readFile(new URL('resolved.json', directory), 'utf8');
  } catch (err) {
    if (
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      err.code === 'ENOENT'
    )
      return labels;
    throw err;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(resolved) as unknown;
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err;
    throw new EvalSetupError('resolved.json is not valid JSON.');
  }
  const overrides = parseEvalData(
    z.record(z.string(), finalLabelSchema.extend({ reason: z.string() })),
    raw,
    'resolved.json',
  );
  for (const [id, label] of Object.entries(overrides))
    labels.set(id, toAgentLabel(label, threshold, label.reason));
  return labels;
}
