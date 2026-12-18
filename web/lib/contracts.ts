import { z } from 'zod';

const integer = z.number().int().nonnegative();
export const userSchema = z.object({
  displayName: z.string(),
  email: z.email().optional(),
  role: z.enum(['admin', 'viewer']),
});
export const summarySchema = z.object({
  handledToday: integer,
  modelSpendTodayMicroUsd: integer,
  paid: z.object({ cents: integer, count: integer }),
  approved: z.object({ cents: integer, count: integer }),
  waiting: z.object({ cents: integer, count: integer }),
  outcomes: z.object({
    refund_requested: integer,
    escalated: integer,
    no_refund: integer,
    not_a_refund: integer,
  }),
  latestTest: z
    .object({
      correct: integer,
      total: integer,
      safetyViolations: integer,
      date: z.iso.datetime(),
    })
    .nullable(),
});
export const approvalsSchema = z.array(
  z.object({
    id: z.uuid(),
    complaintId: z.uuid().nullable().optional(),
    customerName: z.string().nullable(),
    orderNumber: z.string(),
    amount: integer,
    complaintText: z.string().nullable(),
    reason: z.string(),
  }),
);
export const activitySchema = z.array(
  z.object({
    id: z.string(),
    complaintId: z.uuid().nullable().optional(),
    kind: z.enum([
      'refunded',
      'waiting',
      'approved',
      'rejected',
      'failed',
      'escalated',
      'no_refund',
    ]),
    message: z.string(),
    time: z.iso.datetime(),
  }),
);
export const apiErrorSchema = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});
export const refundResultSchema = z.object({
  status: z.enum([
    'requested',
    'pending_approval',
    'approved',
    'processing',
    'succeeded',
    'failed',
    'rejected',
  ]),
});
export type User = z.infer<typeof userSchema>;
export type Summary = z.infer<typeof summarySchema>;
export type Approval = z.infer<typeof approvalsSchema>[number];
export type Activity = z.infer<typeof activitySchema>[number];

export const inboxStatuses = [
  'all',
  'waiting',
  'human',
  'refunded',
  'already',
  'other',
  'unhandled',
] as const;
export const inboxSchema = z.object({
  items: z.array(
    z.object({
      id: z.uuid(),
      customerName: z.string().nullable(),
      orderNumber: z.string().nullable(),
      preview: z.string(),
      status: z.enum(inboxStatuses),
      amount: integer.nullable(),
      refundStatus: refundResultSchema.shape.status.nullable(),
      createdAt: z.iso.datetime(),
    }),
  ),
  counts: z.object({
    all: integer,
    waiting: integer,
    human: integer,
    refunded: integer,
    already: integer,
    other: integer,
    unhandled: integer,
  }),
  nextCursor: z.string().nullable(),
});
export const emailSchema = z.object({
  kind: z.enum([
    'approval_needed',
    'agent_reply',
    'refund_paid',
    'refund_rejected',
    'refund_failed',
  ]),
  subject: z.string(),
  status: z.enum(['pending', 'sent', 'failed', 'captured']),
  id: z.uuid(),
  recipientRole: z.enum(['Customer', 'Approver']),
  body: z.string(),
  html: z.string().nullable(),
  capturedAt: z.iso.datetime().nullable(),
  toEmail: z.string(),
  attempts: integer,
  lastErrorCode: z.string().nullable(),
  sentAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  isLatestReply: z.boolean(),
});
export type CustomerEmail = z.infer<typeof emailSchema>;
export const complaintDetailSchema = z.object({
  history: z.array(
    z.object({
      by: z.enum(['person', 'payment']),
      text: z.string(),
      at: z.iso.datetime(),
      change: z.enum(['approved', 'paid', 'rejected', 'marked as failed']),
    }),
  ),
  slack: z.object({
    configured: z.boolean(),
    notification: z
      .object({
        kind: z.enum([
          'approval_needed',
          'refund_approved',
          'refund_rejected',
          'payment_failed',
        ]),
        status: z.enum(['pending', 'sent', 'failed', 'skipped']),
        sentAt: z.iso.datetime().nullable(),
        createdAt: z.iso.datetime(),
      })
      .nullable(),
  }),
  emails: z.array(emailSchema),
  complaint: z.object({
    id: z.uuid(),
    body: z.string(),
    createdAt: z.iso.datetime(),
    orderNumber: z.string().nullable(),
  }),
  customer: z.object({ name: z.string().nullable(), email: z.string() }),
  order: z
    .object({
      number: z.string(),
      paid: integer,
      refunded: integer,
      refundedBefore: integer,
      reserved: integer,
      left: integer,
    })
    .nullable(),
  refund: z
    .object({
      id: z.uuid(),
      amount: integer,
      status: refundResultSchema.shape.status,
      approvedBy: z.string().nullable(),
      approvedAt: z.iso.datetime().nullable(),
      rejectedBy: z.string().nullable(),
      rejectedAt: z.iso.datetime().nullable(),
      reason: z.string(),
    })
    .nullable(),
  latestRun: z
    .object({
      id: z.uuid(),
      model: z.string().nullable(),
      provider: z.string(),
      costMicroUsd: integer,
      outcome: z.string().nullable(),
      reply: z.string().nullable(),
      facts: z.record(z.string(), z.unknown()).nullable(),
      inputTokens: integer,
      outputTokens: integer,
      latencyMs: integer,
      createdAt: z.iso.datetime(),
    })
    .nullable(),
  steps: z.array(
    z.object({
      n: integer,
      by: z.enum(['agent', 'code']),
      text: z.string(),
      agentNote: z.string().optional(),
      raw: z
        .object({
          tool: z.string(),
          args: z.unknown(),
          result: z.unknown(),
        })
        .optional(),
    }),
  ),
});
export type Inbox = z.infer<typeof inboxSchema>;

export const settingsSchema = z.object({
  approvalThresholdCents: z.number().int().min(5000).max(500000),
  updatedBy: z.string(),
  updatedAt: z.iso.datetime(),
  changes: z.array(
    z.object({
      id: z.string(),
      oldCents: z.number().int(),
      newCents: z.number().int(),
      user: z.string(),
      createdAt: z.iso.datetime(),
    }),
  ),
});
