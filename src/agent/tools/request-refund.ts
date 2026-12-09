import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/client.js';
import { orders } from '../../db/schema.js';
import { RefundError } from '../../refunds/errors.js';
import { requestRefund } from '../../refunds/service.js';
import { escalateToHumanTool } from './escalate-to-human.js';
import { orderNotFound } from './lookup-order.js';
import type { AgentTool } from './types.js';

class PolicyEscalation extends Error {}

const input = z.strictObject({
  orderNumber: z.string().trim().toUpperCase().min(1),
  amountCents: z.number().int().positive(),
  reason: z.string().min(1),
});
export const requestRefundTool: AgentTool<z.infer<typeof input>> = {
  name: 'request_refund',
  description:
    'Request a refund in integer cents for this customer’s order. This reserves the amount and may require human approval; it does not pay out money.',
  input,
  async run(args, ctx) {
    const [order] = await db
      .select({ id: orders.id })
      .from(orders)
      .where(
        and(
          eq(orders.orderNumber, args.orderNumber),
          eq(orders.customerId, ctx.customerId),
        ),
      );
    if (!order) return orderNotFound();
    try {
      const refund = await requestRefund(
        {
          orderId: order.id,
          amount: args.amountCents,
          reason: args.reason,
          decidedBy: 'agent',
          complaintId: ctx.complaintId,
        },
        {
          requireHumanAfterFailure: true,
          approvalFacts: ctx.facts,
          amountForOrder(lockedOrder) {
            const facts = ctx.facts;
            const remaining =
              lockedOrder.amountTotal - lockedOrder.amountRefunded;
            if (!facts || facts.refundScope === 'none')
              throw new PolicyEscalation(
                'No refund amount could be established from the complaint.',
              );
            const amount =
              facts.refundScope === 'full'
                ? remaining
                : facts.amountRequestedCents;
            if (amount === null || !Number.isSafeInteger(amount) || amount <= 0)
              throw new PolicyEscalation(
                'No valid refund amount was stated in the complaint.',
              );
            if (facts.refundScope === 'specific_amount' && amount > remaining)
              throw new PolicyEscalation(
                'Customer asked for more than was paid (policy 3.5).',
              );
            if (args.amountCents !== amount)
              throw new PolicyEscalation(
                'Refund amount did not match the policy amount.',
              );
            return amount;
          },
        },
      );
      return {
        ok: true,
        data: {
          refundId: refund.id,
          status: refund.status,
          amountCents: refund.amount,
          needsHumanApproval: refund.status === 'pending_approval',
        },
      };
    } catch (err) {
      if (
        err instanceof PolicyEscalation ||
        (err instanceof RefundError && err.code === 'EARLIER_REFUND_FAILED')
      ) {
        const result = await escalateToHumanTool.run(
          { reason: err.message },
          ctx,
        );
        return result.ok
          ? { ok: true, data: { escalated: true, reason: err.message } }
          : result;
      }
      if (err instanceof RefundError)
        return { ok: false, error: err.code, message: err.message };
      throw err;
    }
  },
};
