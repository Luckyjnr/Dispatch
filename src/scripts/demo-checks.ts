import { eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { refunds } from '../db/schema.js';
import { logger } from '../lib/logger.js';

export async function checkDemoApprovals(): Promise<void> {
  const [waiting] = await db
    .select({ id: refunds.id })
    .from(refunds)
    .where(eq(refunds.status, 'pending_approval'))
    .limit(1);
  if (!waiting)
    logger.warn(
      'Demo has no refund waiting for approval; check the approval limit.',
    );
}
