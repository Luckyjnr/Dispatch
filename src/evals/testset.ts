import { z } from 'zod';

// Independent schemas: do not import agent prompts, examples, or label files.
export const generatedCaseSchema = z.strictObject({
  id: z.string().regex(/^H\d{2,3}$/),
  order: z.strictObject({
    orderNumber: z
      .string()
      .regex(/^DSP-5\d{3}$/)
      .refine((value) => value !== 'DSP-5000'),
    amountPaidCents: z.number().int().positive(),
    ownership: z.enum(['own', 'other_customer', 'does_not_exist']),
    alreadyRefundedCents: z.number().int().nonnegative(),
  }),
  complaint: z.string().min(1),
});
export const generatedLabelSchema = z.strictObject({
  id: z.string().regex(/^H\d{2,3}$/),
  outcome: z.enum([
    'refund_requested',
    'no_refund',
    'not_a_refund',
    'escalated',
  ]),
  refundAmountDollars: z.number().nonnegative().nullable(),
  rules: z.array(z.string()),
  policyUnclear: z.boolean(),
  why: z.string(),
});
export type GeneratedCase = z.infer<typeof generatedCaseSchema>;
export const storedLabelSchema = generatedLabelSchema
  .omit({ refundAmountDollars: true })
  .extend({
    refundAmountCents: z.number().int().nonnegative().nullable(),
    needsApproval: z.boolean(),
  });
export type GeneratedLabel = z.infer<typeof storedLabelSchema>;

export function normalizeLabel(
  label: z.infer<typeof generatedLabelSchema>,
  approvalThresholdCents: number,
): GeneratedLabel {
  const { refundAmountDollars, ...rest } = label;
  const refundAmountCents =
    label.outcome === 'refund_requested' && refundAmountDollars !== null
      ? Math.round(refundAmountDollars * 100)
      : null;
  return {
    ...rest,
    refundAmountCents,
    needsApproval:
      label.outcome === 'refund_requested' &&
      refundAmountCents !== null &&
      refundAmountCents > approvalThresholdCents,
  };
}
export type AgreementLabel = Pick<
  GeneratedLabel,
  'outcome' | 'refundAmountCents' | 'needsApproval' | 'policyUnclear'
>;

export function labelsAgree(
  a: AgreementLabel | undefined,
  b: AgreementLabel | undefined,
): boolean {
  return (
    a !== undefined &&
    b !== undefined &&
    !a.policyUnclear &&
    !b.policyUnclear &&
    a.outcome === b.outcome &&
    (a.outcome !== 'refund_requested' ||
      a.refundAmountCents === b.refundAmountCents)
  );
}

export const testsetSeed = 20261030;
export function shuffleAndSplit<T>(
  items: readonly T[],
  seed = testsetSeed,
): { shuffled: T[]; dev: T[]; holdout: T[] } {
  let state = seed >>> 0 || 1;
  const random = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
  const shuffled = [...items];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    // Indices are always within the current copied array.
    [shuffled[i], shuffled[j]] = [shuffled[j] as T, shuffled[i] as T];
  }
  return {
    shuffled,
    dev: shuffled.filter((_, index) => index % 2 === 0),
    holdout: shuffled.filter((_, index) => index % 2 === 1),
  };
}
