import { z } from 'zod';
import { money } from './money.js';

export const savedStep = z.object({
  n: z.number().int(),
  by: z.enum(['agent', 'code']),
  kind: z.string().optional(),
  tool: z.string(),
  args: z.unknown(),
  result: z.unknown(),
});
const record = z.record(z.string(), z.unknown());
export function describeStep(
  step: z.infer<typeof savedStep>,
  context: { approvalThresholdCents: number },
) {
  const args = record.safeParse(step.args).data ?? {};
  const result = record.safeParse(step.result).data ?? {};
  const data = record.safeParse(result.data).data ?? {};
  const order =
    typeof args.orderNumber === 'string' ? args.orderNumber : 'the order';
  if (step.by === 'code' && step.kind === 'already_refunded')
    return { by: step.by, text: 'Already refunded (policy rule 4).' };
  let text = `Used ${step.tool}.`;
  if (
    !['lookup_order', 'request_refund', 'escalate_to_human'].includes(step.tool)
  )
    return { by: step.by, text };
  if (
    step.by === 'code' &&
    step.tool === 'escalate_to_human' &&
    (step.kind === 'guardrail' ||
      (step.kind === undefined &&
        args.reason === 'Suspicious message (possible prompt injection)')) &&
    result.ok === true
  )
    text =
      'Flagged as suspicious and passed to a person before the agent saw it.';
  else if (result.ok !== true) {
    const errors: Record<string, string> = {
      ORDER_NOT_FOUND: `Looked up ${order}. No order with that number for this customer.`,
      NO_PAYMENT:
        'Could not request a refund because the order has no linked payment.',
      INVALID_AMOUNT:
        'Could not request a refund because the amount was not a positive whole number of cents.',
      EXCEEDS_BALANCE:
        'Could not request a refund because the amount exceeds what is left on the order.',
      ALREADY_REFUNDED:
        'Could not request another refund because the order already has a refund.',
      INVALID_STATUS:
        'Could not change the refund because its status does not allow this action.',
      INVALID_ARGUMENTS:
        'Could not use the tool because its arguments were invalid or missing.',
      TOOL_FAILED: 'The tool failed. A person needs to review this complaint.',
      UNKNOWN_TOOL: 'The requested tool is not available.',
      REFUND_ALREADY_REQUESTED:
        'Did not escalate because a refund was already requested.',
    };
    text =
      errors[String(result.error)] ??
      `Used ${step.tool}. The action did not complete.`;
  } else if (step.tool === 'lookup_order') {
    text = `Looked up ${typeof data.orderNumber === 'string' ? data.orderNumber : order}. Paid ${money(Number(data.totalCents ?? 0))}, `;
    text +=
      Number(data.refundedCents ?? 0) > 0
        ? `already refunded ${money(Number(data.refundedCents))}.`
        : 'nothing refunded yet.';
  } else if (step.tool === 'request_refund' && data.escalated === true) {
    text = `Passed to a person: ${typeof data.reason === 'string' ? data.reason : 'An earlier refund needs review.'}`;
  } else if (step.tool === 'request_refund') {
    text = `Requested a refund of ${money(Number(data.amountCents ?? args.amountCents ?? 0))}. `;
    text +=
      data.status === 'approved'
        ? 'Approved straight away.'
        : data.status === 'pending_approval'
          ? `Over ${money(context.approvalThresholdCents).replace('.00', '')}, so it waits for approval.`
          : `Current status: ${(typeof data.status === 'string' ? data.status : 'requested').replaceAll('_', ' ')}.`;
  } else if (step.tool === 'escalate_to_human')
    text = `Passed to a person: ${typeof args.reason === 'string' ? args.reason : 'Needs review'}`;
  return { by: step.by, text };
}
