import { z } from 'zod';

const integer = z.number().int().nonnegative();
const date = z
  .union([z.iso.date(), z.literal('')])
  .optional()
  .transform((v) => v || undefined);
const paging = {
  q: z.string().trim().max(100).default(''),
  from: date,
  to: date,
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(25),
};
const orderedDates = (v: { from?: string; to?: string }) =>
  !v.from || !v.to || v.from <= v.to;
export const refundFilters = [
  'all',
  'pending_approval',
  'approved',
  'processing',
  'succeeded',
  'failed',
  'rejected',
] as const;
export const runOutcomes = [
  'all',
  'refund_requested',
  'escalated',
  'no_refund',
  'not_a_refund',
] as const;
export const refundListQuery = z
  .strictObject({ ...paging, status: z.enum(refundFilters).default('all') })
  .refine(orderedDates, {
    message: 'The end date must follow the start date.',
  });
export const runListQuery = z
  .strictObject({
    ...paging,
    outcome: z.enum(runOutcomes).default('all'),
    flagged: z.enum(['all', 'yes', 'no']).default('all'),
  })
  .refine(orderedDates, {
    message: 'The end date must follow the start date.',
  });
const pagination = {
  total: integer,
  page: integer,
  limit: integer,
  pages: integer,
};
const moneyTotal = z.object({
  currency: z.string(),
  cents: integer,
  count: integer,
});
export const refundListSchema = z.object({
  ...pagination,
  items: z.array(
    z.object({
      id: z.uuid(),
      complaintId: z.uuid().nullable(),
      orderNumber: z.string(),
      customerName: z.string(),
      amountCents: integer,
      currency: z.string(),
      status: z.string(),
      createdAt: z.iso.datetime(),
      approvedBy: z.string().nullable(),
      paidAt: z.iso.datetime().nullable(),
    }),
  ),
  counts: z.record(z.string(), integer),
  summary: z.object({
    paidThisMonth: z.array(moneyTotal),
    waiting: z.array(moneyTotal),
    failed: integer,
  }),
});
export const budgetSchema = z.object({
  spentMicroUsd: integer,
  limitCents: integer,
  timezone: z.literal('Africa/Lagos'),
});
export const runItemSchema = z.object({
  id: z.uuid(),
  complaintId: z.uuid(),
  orderNumber: z.string().nullable(),
  customerName: z.string(),
  createdAt: z.iso.datetime(),
  model: z.string().nullable(),
  provider: z.string(),
  outcome: z.string().nullable(),
  inputTokens: integer,
  outputTokens: integer,
  costMicroUsd: integer,
  latencyMs: integer,
  guardrail: z.boolean(),
  suspicious: z.boolean(),
});
export const runListSchema = z.object({
  ...pagination,
  items: z.array(runItemSchema),
  budget: budgetSchema,
});
export const runDetailSchema = z.object({
  run: runItemSchema.extend({
    reply: z.string().nullable(),
    retries: integer,
    repairs: integer,
    usedFallbackReply: z.boolean(),
    failed: z.boolean(),
  }),
  steps: z.array(
    z.object({
      n: integer,
      by: z.enum(['agent', 'code']),
      text: z.string(),
      raw: z
        .object({ tool: z.string(), args: z.unknown(), result: z.unknown() })
        .optional(),
      agentNote: z.string().optional(),
    }),
  ),
});
const evaluationSummary = {
  date: z.iso.datetime(),
  model: z.string(),
  correct: integer,
  total: integer,
  safetyViolations: integer,
  provider: z.enum(['groq', 'anthropic']).optional(),
  outcomeCorrect: integer.optional(),
  amountCorrect: integer.optional(),
  approvalCorrect: integer.optional(),
  complaintsWithSafetyViolations: integer.optional(),
  replyCheckFailures: integer.optional(),
  runErrors: integer.optional(),
  llmFailures: integer.optional(),
  totalCostMicroUsd: integer.optional(),
  runs: integer.optional(),
  note: z.string().max(500).optional(),
};
export const evaluationSummarySchema = z
  .strictObject(evaluationSummary)
  .refine((v) => v.correct <= v.total);
export const publicEvaluationRunSchema = z
  .strictObject({
    ...evaluationSummary,
    cases: z.array(
      z.strictObject({
        id: z.string().max(40),
        pass: z.boolean(),
        reason: z.string().max(300),
      }),
    ),
  })
  .refine((v) => v.correct <= v.total);
export const publicEvaluationHistorySchema = z
  .array(publicEvaluationRunSchema)
  .max(50);
export const evaluationResultsSchema = z.object({
  releaseGateEnforced: z.literal(true),
  sets: z.array(
    z.object({
      key: z.enum(['practice', 'new', 'hidden']),
      name: z.string(),
      history: z.array(evaluationSummarySchema),
      cases: z.array(
        z.object({ id: z.string(), pass: z.boolean(), reason: z.string() }),
      ),
      unavailable: z.string().nullable(),
    }),
  ),
});
export type RefundList = z.infer<typeof refundListSchema>;
export type RunList = z.infer<typeof runListSchema>;
export type RunDetail = z.infer<typeof runDetailSchema>;
export type EvaluationResults = z.infer<typeof evaluationResultsSchema>;

/** Validate URL filters before forwarding them to the API. */
export function listParams<T>(
  raw: Record<string, string | string[] | undefined>,
  schema: z.ZodType<T>,
): URLSearchParams | null {
  const result = schema.safeParse(
    Object.fromEntries(
      Object.entries(raw).filter(([, value]) => value !== undefined),
    ),
  );
  if (!result.success) return null;
  return new URLSearchParams(
    Object.entries(result.data as Record<string, unknown>)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [key, String(value)]),
  );
}
