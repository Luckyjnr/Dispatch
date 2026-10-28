import { and, eq, notInArray } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/client.js';
import { orders, refunds } from '../../db/schema.js';
import type { AgentTool, ToolResult } from './types.js';

export function orderNotFound(): ToolResult {
  return {
    ok: false,
    error: 'ORDER_NOT_FOUND',
    message: 'No order with that number was found for this customer.',
  };
}

const input = z.strictObject({
  orderNumber: z.string().trim().toUpperCase().min(1),
});
export const lookupOrderTool: AgentTool<z.infer<typeof input>> = {
  name: 'lookup_order',
  description:
    'Look up an order for this customer by its order number. Returns amounts in cents and any active or succeeded refund.',
  input,
  async run(args, ctx) {
    const [order] = await db
      .select()
      .from(orders)
      .where(
        and(
          eq(orders.orderNumber, args.orderNumber),
          eq(orders.customerId, ctx.customerId),
        ),
      );
    if (!order) return orderNotFound();
    const [refund] = await db
      .select({ status: refunds.status, amountCents: refunds.amount })
      .from(refunds)
      .where(
        and(
          eq(refunds.orderId, order.id),
          notInArray(refunds.status, ['failed', 'rejected']),
        ),
      )
      .limit(1);
    return {
      ok: true,
      data: {
        orderNumber: order.orderNumber,
        currency: order.currency,
        totalCents: order.amountTotal,
        refundedCents: order.amountRefunded,
        remainingCents: order.amountTotal - order.amountRefunded,
        existingRefund: refund ?? null,
      },
    };
  },
};
