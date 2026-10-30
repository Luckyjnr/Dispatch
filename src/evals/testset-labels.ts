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
  const agreed = z
    .array(
      finalLabelSchema.extend({ id: z.string(), why: z.string().optional() }),
    )
    .parse(
      JSON.parse(
        await readFile(new URL('agreed.json', directory), 'utf8'),
      ) as unknown,
    );
  if (new Set(agreed.map((label) => label.id)).size !== agreed.length)
    throw new Error('Duplicate agreed label ids.');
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
  const overrides = z
    .record(z.string(), finalLabelSchema.extend({ reason: z.string() }))
    .parse(JSON.parse(resolved) as unknown);
  for (const [id, label] of Object.entries(overrides))
    labels.set(id, toAgentLabel(label, threshold, label.reason));
  return labels;
}
