import { expect, test } from 'vitest';
import { describeStep, savedStep } from '../src/api/trace.js';
const context = { approvalThresholdCents: 50000 };
function trace(
  tool: string,
  result: unknown,
  args: unknown = {},
  by: 'agent' | 'code' = 'agent',
) {
  return describeStep({ n: 1, by, tool, args, result }, context);
}
test('lookup describes paid and refunded values', () => {
  expect(
    trace('lookup_order', {
      ok: true,
      data: { orderNumber: 'DSP-0007', totalCents: 75000, refundedCents: 0 },
    }).text,
  ).toBe('Looked up DSP-0007. Paid $750.00, nothing refunded yet.');
  expect(
    trace('lookup_order', {
      ok: true,
      data: {
        orderNumber: 'DSP-0007',
        totalCents: 75000,
        refundedCents: 6000,
        existingRefund: { status: 'succeeded', amountCents: 6000 },
      },
    }).text,
  ).toContain('already refunded $60.00.');
});
test('request describes approval and threshold', () => {
  expect(
    trace('request_refund', {
      ok: true,
      data: { amountCents: 4500, status: 'approved' },
    }).text,
  ).toBe('Requested a refund of $45.00. Approved straight away.');
  expect(
    trace('request_refund', {
      ok: true,
      data: { amountCents: 75000, status: 'pending_approval' },
    }).text,
  ).toBe('Requested a refund of $750.00. Over $500, so it waits for approval.');
  expect(
    trace('request_refund', {
      ok: true,
      data: { amountCents: 4500, status: 'processing' },
    }).text,
  ).toContain('Current status: processing.');
});
test.each([
  [
    'ORDER_NOT_FOUND',
    'Looked up DSP-9999. No order with that number for this customer.',
  ],
  [
    'NO_PAYMENT',
    'Could not request a refund because the order has no linked payment.',
  ],
  [
    'INVALID_AMOUNT',
    'Could not request a refund because the amount was not a positive whole number of cents.',
  ],
  [
    'EXCEEDS_BALANCE',
    'Could not request a refund because the amount exceeds what is left on the order.',
  ],
  [
    'ALREADY_REFUNDED',
    'Could not request another refund because the order already has a refund.',
  ],
  [
    'INVALID_STATUS',
    'Could not change the refund because its status does not allow this action.',
  ],
  [
    'INVALID_ARGUMENTS',
    'Could not use the tool because its arguments were invalid or missing.',
  ],
  ['TOOL_FAILED', 'The tool failed. A person needs to review this complaint.'],
  ['UNKNOWN_TOOL', 'The requested tool is not available.'],
  [
    'REFUND_ALREADY_REQUESTED',
    'Did not escalate because a refund was already requested.',
  ],
])('plain error %s', (error, expected) => {
  expect(
    trace(
      'request_refund',
      { ok: false, error, message: 'DO NOT DISPLAY RAW' },
      { orderNumber: 'DSP-9999' },
    ).text,
  ).toBe(expected);
});
test('escalation, code guard, unknown tool and unknown failure', () => {
  expect(
    trace('escalate_to_human', { ok: true }, { reason: 'Delivery question' }),
  ).toEqual({ by: 'agent', text: 'Passed to a person: Delivery question' });
  expect(
    trace(
      'escalate_to_human',
      { ok: true },
      { reason: 'Suspicious message (possible prompt injection)' },
      'code',
    ),
  ).toEqual({
    by: 'code',
    text: 'Flagged as suspicious and passed to a person before the agent saw it.',
  });
  expect(trace('new_tool', { ok: true }).text).toBe('Used new_tool.');
  expect(trace('new_tool', { ok: false, error: 'new' }).text).toBe(
    'Used new_tool.',
  );
});

test.each([
  { kind: 'guardrail', reason: 'A differently worded guardrail reason' },
  { reason: 'Suspicious message (possible prompt injection)' },
])(
  'guardrail trace recognises explicit kind and legacy reason: %j',
  (marker) => {
    const step = savedStep.parse({
      n: 1,
      by: 'code',
      tool: 'escalate_to_human',
      ...('kind' in marker ? { kind: marker.kind } : {}),
      args: { reason: marker.reason },
      result: { ok: true, data: { escalated: true } },
    });
    expect(describeStep(step, context)).toEqual({
      by: 'code',
      text: 'Flagged as suspicious and passed to a person before the agent saw it.',
    });
  },
);

test('the legacy reason fallback applies only when kind is absent', () => {
  const step = savedStep.parse({
    n: 1,
    by: 'code',
    kind: 'other',
    tool: 'escalate_to_human',
    args: { reason: 'Suspicious message (possible prompt injection)' },
    result: { ok: true },
  });
  expect(describeStep(step, context).text).toBe(
    'Passed to a person: Suspicious message (possible prompt injection)',
  );
});

test('rule 4 code decision has a plain trace', () => {
  expect(
    describeStep(
      {
        n: 2,
        by: 'code',
        kind: 'already_refunded',
        tool: 'policy_check',
        args: { reason: 'Already refunded (policy rule 4).' },
        result: { ok: true, data: { outcome: 'no_refund' } },
      },
      context,
    ),
  ).toEqual({ by: 'code', text: 'Already refunded (policy rule 4).' });
});
