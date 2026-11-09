import { eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { refunds } from '../db/schema.js';
import { logger } from '../lib/logger.js';
import type { RefundGateway } from './gateway.js';
import { executeRefund } from './service.js';

export async function payApprovedRefunds(
  gateway: RefundGateway,
  { limit = 20 }: { limit?: number } = {},
): Promise<{ paid: number; stillProcessing: number; failed: number }> {
  if (!Number.isSafeInteger(limit) || limit <= 0)
    throw new Error('Payout limit must be a positive integer.');
  const candidates = await db
    .select({ id: refunds.id })
    .from(refunds)
    .where(eq(refunds.status, 'approved'))
    .orderBy(refunds.createdAt, refunds.id)
    .limit(limit);
  const counts = { paid: 0, stillProcessing: 0, failed: 0 };
  for (const candidate of candidates) {
    try {
      const result = await executeRefund(candidate.id, gateway);
      if (result?.status === 'succeeded') counts.paid += 1;
      else if (result?.status === 'failed' || result?.status === 'rejected') {
        logger.warn(
          { refundId: candidate.id, status: result.status },
          'Refund payout failed',
        );
        counts.failed += 1;
      } else counts.stillProcessing += 1;
    } catch (error) {
      // Never classify an infrastructure failure as a declined payment or release
      // its reservation. executeRefund's atomic claim leaves it for reconciliation.
      const err: { errorClass: string; code?: string; constraint?: string } = {
        errorClass:
          error instanceof Error ? error.constructor.name : 'UnknownError',
      };
      for (const item of [
        error,
        error instanceof Error ? error.cause : undefined,
      ]) {
        if (
          typeof item === 'object' &&
          item !== null &&
          'code' in item &&
          typeof item.code === 'string' &&
          /^[0-9A-Z]{5}$/.test(item.code)
        ) {
          err.code = item.code;
          if ('constraint' in item && typeof item.constraint === 'string')
            err.constraint = item.constraint;
          break;
        }
      }
      logger.error(
        { err, refundId: candidate.id },
        'Refund payout could not be completed',
      );
      counts.stillProcessing += 1;
    }
  }
  return counts;
}
