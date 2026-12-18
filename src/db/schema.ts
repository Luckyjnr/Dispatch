import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const refundStatus = pgEnum('refund_status', [
  'requested',
  'pending_approval',
  'approved',
  'processing',
  'succeeded',
  'failed',
  'rejected',
]);
export const complaintStatus = pgEnum('complaint_status', [
  'new',
  'processing',
  'resolved',
  'needs_human',
]);
export const actor = pgEnum('actor', ['agent', 'human', 'system', 'mcp']);
export const userRole = pgEnum('user_role', ['admin', 'viewer']);

const createdAt = () =>
  timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().notNull(),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    displayName: text('display_name').notNull().default('Team member'),
    role: userRole('role').notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ name: 'users_pkey', columns: [table.id] }),
    unique('users_email_unique').on(table.email),
  ],
);

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').defaultRandom().notNull(),
    tokenHash: text('token_hash').notNull(),
    userId: uuid('user_id').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ name: 'sessions_pkey', columns: [table.id] }),
    unique('sessions_token_hash_unique').on(table.tokenHash),
    foreignKey({
      name: 'sessions_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    index('sessions_user_id_idx').on(table.userId),
    index('sessions_expires_at_idx').on(table.expiresAt),
  ],
);

export const customers = pgTable(
  'customers',
  {
    id: uuid('id').defaultRandom().notNull(),
    email: text('email').notNull(),
    name: text('name'),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ name: 'customers_pkey', columns: [table.id] }),
    unique('customers_email_unique').on(table.email),
  ],
);

export const orders = pgTable(
  'orders',
  {
    id: uuid('id').defaultRandom().notNull(),
    orderNumber: text('order_number').notNull(),
    customerId: uuid('customer_id').notNull(),
    currency: text('currency').notNull().default('usd'),
    amountTotal: integer('amount_total').notNull(),
    amountRefunded: integer('amount_refunded').notNull().default(0),
    stripePaymentIntentId: text('stripe_payment_intent_id'),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ name: 'orders_pkey', columns: [table.id] }),
    unique('orders_order_number_unique').on(table.orderNumber),
    unique('orders_stripe_payment_intent_id_unique').on(
      table.stripePaymentIntentId,
    ),
    foreignKey({
      name: 'orders_customer_id_fkey',
      columns: [table.customerId],
      foreignColumns: [customers.id],
    }),
    check('orders_amount_total_positive', sql`${table.amountTotal} > 0`),
    check(
      'orders_amount_refunded_bounds',
      sql`${table.amountRefunded} >= 0 AND ${table.amountRefunded} <= ${table.amountTotal}`,
    ),
  ],
);

export const complaints = pgTable(
  'complaints',
  {
    id: uuid('id').defaultRandom().notNull(),
    customerId: uuid('customer_id').notNull(),
    // Untrusted text from the complaint, deliberately not a foreign key.
    orderNumberMentioned: text('order_number_mentioned'),
    body: text('body').notNull(),
    status: complaintStatus('status').notNull().default('new'),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ name: 'complaints_pkey', columns: [table.id] }),
    foreignKey({
      name: 'complaints_customer_id_fkey',
      columns: [table.customerId],
      foreignColumns: [customers.id],
    }),
  ],
);

export const refunds = pgTable(
  'refunds',
  {
    id: uuid('id').defaultRandom().notNull(),
    orderId: uuid('order_id').notNull(),
    complaintId: uuid('complaint_id'),
    amount: integer('amount').notNull(),
    currency: text('currency').notNull(),
    reason: text('reason').notNull(),
    status: refundStatus('status').notNull().default('requested'),
    decidedBy: actor('decided_by').notNull(),
    approvedBy: text('approved_by'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    rejectedBy: text('rejected_by'),
    rejectedAt: timestamp('rejected_at', { withTimezone: true }),
    idempotencyKey: text('idempotency_key').notNull(),
    stripeRefundId: text('stripe_refund_id'),
    failureReason: text('failure_reason'),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    primaryKey({ name: 'refunds_pkey', columns: [table.id] }),
    foreignKey({
      name: 'refunds_order_id_fkey',
      columns: [table.orderId],
      foreignColumns: [orders.id],
    }),
    foreignKey({
      name: 'refunds_complaint_id_fkey',
      columns: [table.complaintId],
      foreignColumns: [complaints.id],
    }),
    unique('refunds_idempotency_key_unique').on(table.idempotencyKey),
    unique('refunds_stripe_refund_id_unique').on(table.stripeRefundId),
    check('refunds_amount_positive', sql`${table.amount} > 0`),
    uniqueIndex('refunds_one_live_per_order')
      .on(table.orderId)
      .where(sql`${table.status} NOT IN ('failed', 'rejected')`),
    index('refunds_status_idx').on(table.status),
  ],
);

export const auditLog = pgTable(
  'audit_log',
  {
    id: bigint('id', { mode: 'bigint' })
      .generatedAlwaysAsIdentity({ name: 'audit_log_id_seq' })
      .notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    action: text('action').notNull(),
    actor: actor('actor').notNull(),
    data: jsonb('data')
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ name: 'audit_log_pkey', columns: [table.id] }),
    index('audit_log_entity_type_entity_id_idx').on(
      table.entityType,
      table.entityId,
    ),
  ],
);

export const agentRuns = pgTable(
  'agent_runs',
  {
    id: uuid('id').notNull().defaultRandom(),
    complaintId: uuid('complaint_id').notNull(),
    provider: text('provider').notNull().default('groq'),
    model: text('model'),
    costMicroUsd: integer('cost_micro_usd').notNull().default(0),
    outcome: text('outcome'),
    finalReply: text('final_reply'),
    facts: jsonb('facts'),
    steps: jsonb('steps')
      .notNull()
      .default(sql`'[]'::jsonb`),
    stepCount: integer('step_count').notNull().default(0),
    repairs: integer('repairs').notNull().default(0),
    retries: integer('retries').notNull().default(0),
    usedFallbackReply: boolean('used_fallback_reply').notNull().default(false),
    replyCheckFailures: jsonb('reply_check_failures')
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    latencyMs: integer('latency_ms').notNull().default(0),
    error: text('error'),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ name: 'agent_runs_pkey', columns: [table.id] }),
    foreignKey({
      name: 'agent_runs_complaint_id_fkey',
      columns: [table.complaintId],
      foreignColumns: [complaints.id],
    }),
    check('agent_runs_cost_nonnegative', sql`${table.costMicroUsd} >= 0`),
    index('agent_runs_complaint_id_idx').on(table.complaintId),
  ],
);

export const emailKind = pgEnum('email_kind', [
  'approval_needed',
  'agent_reply',
  'refund_paid',
  'refund_rejected',
  'refund_failed',
]);
export const emailStatus = pgEnum('email_status', [
  'pending',
  'sent',
  'failed',
  'captured',
]);
export const emails = pgTable(
  'emails',
  {
    id: uuid('id').notNull().defaultRandom(),
    dedupeKey: text('dedupe_key').notNull(),
    kind: emailKind('kind').notNull(),
    // Standalone/manual refunds have no complaint; the recipient still comes from
    // their order's customer. Agent replies always supply a complaint ID.
    complaintId: uuid('complaint_id'),
    refundId: uuid('refund_id'),
    toEmail: text('to_email').notNull(),
    providerId: text('provider_id'),
    capturedAt: timestamp('captured_at', { withTimezone: true }),
    subject: text('subject').notNull(),
    body: text('body').notNull(),
    html: text('html'),
    status: emailStatus('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    lastErrorCode: text('last_error_code'),
    createdAt: createdAt(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
  },
  (table) => [
    primaryKey({ name: 'emails_pkey', columns: [table.id] }),
    unique('emails_dedupe_key_unique').on(table.dedupeKey),
    foreignKey({
      name: 'emails_complaint_id_fkey',
      columns: [table.complaintId],
      foreignColumns: [complaints.id],
    }),
    foreignKey({
      name: 'emails_refund_id_fkey',
      columns: [table.refundId],
      foreignColumns: [refunds.id],
    }),
    check('emails_attempts_nonnegative', sql`${table.attempts} >= 0`),
    check(
      'emails_sent_at_matches_status',
      sql`(${table.status} = 'sent') = (${table.sentAt} is not null)`,
    ),
    index('emails_pending_created_at_idx')
      .on(table.createdAt, table.id)
      .where(sql`${table.status} = 'pending'`),
    index('emails_complaint_id_idx').on(table.complaintId),
  ],
);

export const slackNotificationKind = pgEnum('slack_notification_kind', [
  'approval_needed',
  'refund_approved',
  'refund_rejected',
  'payment_failed',
]);
export const slackNotificationStatus = pgEnum('slack_notification_status', [
  'pending',
  'sent',
  'failed',
  'skipped',
]);
export const slackNotifications = pgTable(
  'slack_notifications',
  {
    id: uuid('id').notNull().defaultRandom(),
    dedupeKey: text('dedupe_key').notNull(),
    kind: slackNotificationKind('kind').notNull(),
    refundId: uuid('refund_id').notNull(),
    payload: jsonb('payload').notNull(),
    status: slackNotificationStatus('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    lastErrorCode: text('last_error_code'),
    createdAt: createdAt(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
  },
  (table) => [
    primaryKey({ name: 'slack_notifications_pkey', columns: [table.id] }),
    unique('slack_notifications_dedupe_key_unique').on(table.dedupeKey),
    foreignKey({
      name: 'slack_notifications_refund_id_fkey',
      columns: [table.refundId],
      foreignColumns: [refunds.id],
    }),
    check(
      'slack_notifications_attempts_nonnegative',
      sql`${table.attempts} >= 0`,
    ),
    check(
      'slack_notifications_sent_at_matches_status',
      sql`(${table.status} = 'sent') = (${table.sentAt} is not null)`,
    ),
    index('slack_notifications_pending_created_at_idx')
      .on(table.createdAt, table.id)
      .where(sql`${table.status} = 'pending'`),
    index('slack_notifications_refund_id_idx').on(table.refundId),
  ],
);

export const llmCalls = pgTable(
  'llm_calls',
  {
    id: uuid('id').notNull().defaultRandom(),
    createdAt: createdAt(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    inputTokens: integer('input_tokens').notNull(),
    outputTokens: integer('output_tokens').notNull(),
    costMicroUsd: integer('cost_micro_usd').notNull(),
    purpose: text('purpose').notNull(),
    agentRunId: uuid('agent_run_id'),
  },
  (table) => [
    primaryKey({ name: 'llm_calls_pkey', columns: [table.id] }),
    foreignKey({
      name: 'llm_calls_agent_run_id_fkey',
      columns: [table.agentRunId],
      foreignColumns: [agentRuns.id],
    }).onDelete('set null'),
    check('llm_calls_cost_nonnegative', sql`${table.costMicroUsd} >= 0`),
    check(
      'llm_calls_tokens_nonnegative',
      sql`${table.inputTokens} >= 0 AND ${table.outputTokens} >= 0`,
    ),
    check(
      'llm_calls_provider_valid',
      sql`${table.provider} in ('groq', 'anthropic')`,
    ),
    check(
      'llm_calls_purpose_valid',
      sql`${table.purpose} in ('agent', 'extract', 'eval')`,
    ),
    index('llm_calls_created_at_idx').on(table.createdAt),
    index('llm_calls_agent_run_id_idx').on(table.agentRunId),
  ],
);

export const settings = pgTable(
  'settings',
  {
    key: text('key').notNull(),
    value: integer('value').notNull(),
    updatedBy: text('updated_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'settings_pkey', columns: [table.key] }),
    check(
      'settings_approval_limit_bounds',
      sql`${table.key} <> 'approval_threshold_cents' OR ${table.value} BETWEEN 5000 AND 500000`,
    ),
  ],
);
