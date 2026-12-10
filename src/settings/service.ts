import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/client.js';
import { auditLog, settings } from '../db/schema.js';
import { config } from '../config/env.js';
import { ApiError } from '../api/errors.js';
import {
  approvalLimitKey,
  minimumApprovalLimitCents,
  maximumApprovalLimitCents,
} from '../../shared/approval-limit.js';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
const action = 'settings.approval_limit_changed';
const changeData = z.object({
  old_value: z.number().int(),
  new_value: z.number().int(),
  user: z.string(),
});
export async function ensureSettings(
  writer: Pick<typeof db, 'insert' | 'select'>,
): Promise<void> {
  const [existing] = await writer
    .select({ key: settings.key })
    .from(settings)
    .where(eq(settings.key, approvalLimitKey));
  if (existing) return;
  const value = config.APPROVAL_THRESHOLD_CENTS;
  if (value < minimumApprovalLimitCents || value > maximumApprovalLimitCents)
    throw new Error(
      'The initial approval limit must be between $50.00 and $5,000.00.',
    );
  await writer
    .insert(settings)
    .values({ key: approvalLimitKey, value, updatedBy: 'system' })
    .onConflictDoNothing({ target: settings.key });
}
export async function readApprovalThreshold(tx: Transaction): Promise<number> {
  const [row] = await tx
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, approvalLimitKey))
    .for('share');
  if (!row)
    throw new Error(
      'The approval limit has not been initialized. Run database migrations.',
    );
  return row.value;
}
async function snapshot(reader: Pick<typeof db, 'select'>) {
  const [current] = await reader
    .select()
    .from(settings)
    .where(eq(settings.key, approvalLimitKey))
    .for('share');
  if (!current)
    throw new Error(
      'The approval limit has not been initialized. Run database migrations.',
    );
  const changes = await reader
    .select()
    .from(auditLog)
    .where(
      and(
        eq(auditLog.entityType, 'settings'),
        eq(auditLog.entityId, approvalLimitKey),
        eq(auditLog.action, action),
      ),
    )
    .orderBy(desc(auditLog.id))
    .limit(10);
  return {
    approvalThresholdCents: current.value,
    updatedBy: current.updatedBy,
    updatedAt: current.updatedAt,
    changes: changes.map((row) => {
      const data = changeData.parse(row.data);
      return {
        id: String(row.id),
        oldCents: data.old_value,
        newCents: data.new_value,
        user: data.user,
        createdAt: row.createdAt,
      };
    }),
  };
}
export async function getSettings() {
  return db.transaction(snapshot);
}
export async function changeApprovalLimit(cents: number, user: string) {
  if (
    !Number.isSafeInteger(cents) ||
    cents < minimumApprovalLimitCents ||
    cents > maximumApprovalLimitCents
  )
    throw new ApiError(
      400,
      'INVALID_APPROVAL_LIMIT',
      'Choose an approval limit between $50.00 and $5,000.00, in whole cents.',
    );
  return db.transaction(async (tx) => {
    const [previous] = await tx
      .select()
      .from(settings)
      .where(eq(settings.key, approvalLimitKey))
      .for('update');
    if (!previous)
      throw new Error(
        'The approval limit has not been initialized. Run database migrations.',
      );
    if (previous.value !== cents) {
      await tx
        .update(settings)
        .set({ value: cents, updatedBy: user, updatedAt: new Date() })
        .where(eq(settings.key, approvalLimitKey));
      await tx.insert(auditLog).values({
        entityType: 'settings',
        entityId: approvalLimitKey,
        action,
        actor: 'human',
        data: { old_value: previous.value, new_value: cents, user },
      });
    }
    return snapshot(tx);
  });
}

// Called inside the demo seed transaction so fixtures and the policy reset commit together.
export async function restoreDemoApprovalLimit(tx: Transaction): Promise<void> {
  const value = config.APPROVAL_THRESHOLD_CENTS;
  if (value < minimumApprovalLimitCents || value > maximumApprovalLimitCents)
    throw new Error(
      'The demo approval limit must be between $50.00 and $5,000.00.',
    );
  const [previous] = await tx
    .select()
    .from(settings)
    .where(eq(settings.key, approvalLimitKey))
    .for('update');
  if (!previous)
    throw new Error(
      'The approval limit has not been initialized. Run database migrations.',
    );
  await tx
    .update(settings)
    .set({ value, updatedBy: 'Demo reset', updatedAt: new Date() })
    .where(eq(settings.key, approvalLimitKey));
  await tx.insert(auditLog).values({
    entityType: 'settings',
    entityId: approvalLimitKey,
    action,
    actor: 'system',
    data: { old_value: previous.value, new_value: value, user: 'Demo reset' },
  });
}
