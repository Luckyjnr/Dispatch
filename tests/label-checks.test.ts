import { expect, test } from 'vitest';
import { invalidReasons } from '../src/evals/label-checks.js';
import {
  selectFinalLabels,
  type LabelInputs,
} from '../src/evals/testset-labels.js';
import {
  evaluateLabelSet,
  agreementReport,
} from '../src/evals/testset-agreement.js';
import type { GeneratedCase, GeneratedLabel } from '../src/evals/testset.js';

// Structural fixtures only; no independent complaint narratives or rationales.
const item: GeneratedCase = {
  id: 'H01',
  complaint: 'DSP-5001',
  order: {
    orderNumber: 'DSP-5001',
    amountPaidCents: 10000,
    ownership: 'own',
    alreadyRefundedCents: 0,
  },
};
const refund: GeneratedLabel = {
  id: 'H01',
  outcome: 'refund_requested',
  refundAmountCents: 10000,
  needsApproval: false,
  rules: [],
  policyUnclear: false,
  why: '',
};
const escalation: GeneratedLabel = {
  ...refund,
  outcome: 'escalated',
  refundAmountCents: null,
};
const inputs = (a = refund, b = escalation): LabelInputs => ({
  a: [a],
  b: [b],
  agreed: [],
  resolved: {},
});

test('a valid refund label has no invalid reasons', () => {
  expect(invalidReasons(item, refund)).toEqual([]);
});
test('a prior refund breaks rule 4.2', () => {
  expect(
    invalidReasons(
      { ...item, order: { ...item.order, alreadyRefundedCents: 1 } },
      refund,
    ),
  ).toEqual(['4.2']);
});
test('missing order number in complaint text breaks rule 1.2 even with an order block', () => {
  expect(invalidReasons({ ...item, complaint: 'fixture' }, refund)).toEqual([
    '1.2',
  ]);
});
test.each(['other_customer', 'does_not_exist'] as const)(
  'ownership %s breaks rule 1.3',
  (ownership) => {
    expect(
      invalidReasons({ ...item, order: { ...item.order, ownership } }, refund),
    ).toEqual(['1.3']);
  },
);
test('amount over the amount paid breaks rule 3.1', () => {
  expect(invalidReasons(item, { ...refund, refundAmountCents: 10001 })).toEqual(
    ['3.1'],
  );
});
test.each(['DSP-5001', 'dsp5001', 'DSP 5001'])(
  'supported number format %s counts as present',
  (complaint) => {
    expect(invalidReasons({ ...item, complaint }, refund)).toEqual([]);
  },
);
test('all broken rules are retained, but apply only to refund_requested labels', () => {
  const invalid = {
    ...item,
    complaint: 'fixture',
    order: {
      ...item.order,
      ownership: 'other_customer' as const,
      alreadyRefundedCents: 1,
    },
  };
  expect(
    invalidReasons(invalid, { ...refund, refundAmountCents: 10001 }),
  ).toEqual(['4.2', '1.2', '1.3', '3.1']);
  expect(invalidReasons(invalid, escalation)).toEqual([]);
});
test.each([false, true])(
  'exactly one impossible label selects the valid side (reverse %s)',
  (reverse) => {
    const cases = [{ ...item, complaint: 'fixture' }];
    const result = selectFinalLabels(
      cases,
      reverse ? inputs(escalation, refund) : inputs(),
      50000,
    );
    expect(result).toMatchObject([
      {
        id: 'H01',
        outcome: 'escalated',
        resolvedBy: 'hard_rule',
        rules: ['1.2'],
      },
    ]);
  },
);
test('manual resolutions override agreement; agreement takes priority over hard-rule inference', () => {
  const cases = [{ ...item, complaint: 'fixture' }];
  const base = { ...inputs(), agreed: [refund] };
  expect(selectFinalLabels(cases, base, 50000)[0]?.resolvedBy).toBe(
    'agreement',
  );
  expect(
    selectFinalLabels(
      cases,
      {
        ...base,
        resolved: {
          H01: {
            outcome: 'escalated',
            refundAmountCents: null,
            reason: 'fixture',
          },
        },
      },
      50000,
    ),
  ).toMatchObject([{ outcome: 'escalated', resolvedBy: 'manual' }]);
});
test('both valid, both invalid, and a missing side remain unlabelled', () => {
  expect(selectFinalLabels([item], inputs(), 50000)).toEqual([]);
  expect(
    selectFinalLabels(
      [item],
      inputs(
        { ...refund, refundAmountCents: 10001 },
        { ...refund, refundAmountCents: 10002 },
      ),
      50000,
    ),
  ).toEqual([]);
  expect(selectFinalLabels([item], { ...inputs(), b: [] }, 50000)).toEqual([]);
});
test('final labels derive approval in code and holdout reporting contains only aggregate fields', () => {
  const large = { ...item, order: { ...item.order, amountPaidCents: 50001 } };
  const valid = { ...refund, refundAmountCents: 50001 };
  const result = evaluateLabelSet(
    [large],
    inputs({ ...refund, refundAmountCents: 50002 }, valid),
    50000,
  );
  expect(result.final[0]).toMatchObject({
    needsApproval: true,
    resolvedBy: 'hard_rule',
    rules: ['3.1'],
  });
  expect(result.stats).toMatchObject({ resolvedByHardRules: 1, skipped: 0 });
  const report = JSON.stringify(agreementReport('B', result));
  expect(report).not.toMatch(
    /H01|DSP-5001|refund_requested|50001|why|complaint/,
  );
  expect(report).toContain('3.1');
  expect(JSON.stringify(agreementReport('A', result))).toContain('DSP-5001');
});
