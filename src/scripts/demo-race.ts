import { and, count as countRows, eq, notInArray, sql } from 'drizzle-orm';
import { config } from '../config/env.js';
import { closeDb, db } from '../db/client.js';
import { auditLog, orders, refunds } from '../db/schema.js';
import { RefundError } from '../refunds/errors.js';
import { stripeGateway } from '../refunds/stripe-gateway.js';
import { executeRefund, requestRefund } from '../refunds/service.js';

function dollars(cents: number): string {
  const digits = String(cents).padStart(3, '0');
  return `$${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

function errorMessage(err: unknown): string {
  let message = err instanceof Error ? err.message : 'Unknown error';
  for (const secret of [
    config.STRIPE_SECRET_KEY,
    config.POSTGRES_PASSWORD,
    config.DATABASE_URL,
    config.TEST_DATABASE_URL,
  ]) {
    message = message.replaceAll(secret, '[Redacted]');
  }
  return message.replace(/[\r\n]+/g, ' ');
}

async function demo(): Promise<void> {
  if (config.NODE_ENV === 'production') {
    console.log('Refusing to run the race demo in production.');
    return;
  }

  const [orderNumber = 'DSP-0001', amountArg = '2000', countArg = '10'] =
    process.argv.slice(2);
  const amount = Number(amountArg);
  const count = Number(countArg);
  if (
    !Number.isSafeInteger(amount) ||
    amount <= 0 ||
    !Number.isSafeInteger(count) ||
    count <= 0
  ) {
    console.log(
      'Amount in cents and request count must be safe positive integers.',
    );
    console.log('Usage: pnpm demo:race [orderNumber] [amountCents] [count]');
    return;
  }

  const [order] = await db
    .select()
    .from(orders)
    .where(eq(orders.orderNumber, orderNumber));
  if (!order) {
    console.log(
      `Order ${orderNumber} was not found. Check the order number or seed the database first.`,
    );
    return;
  }
  const [existing] = await db
    .select({ id: refunds.id })
    .from(refunds)
    .where(
      and(
        eq(refunds.orderId, order.id),
        notInArray(refunds.status, ['failed', 'rejected']),
      ),
    )
    .limit(1);
  if (existing) {
    console.log('This order already has a refund. Run pnpm db:reset first.');
    return;
  }

  console.log(`Order: ${order.orderNumber}`);
  console.log(`Amount paid: ${dollars(order.amountTotal)}`);
  console.log(`Refunded so far: ${dollars(order.amountRefunded)}`);
  console.log('');
  console.log(
    `Firing ${String(count)} refund ${count === 1 ? 'request' : 'requests'} for ${dollars(amount)} at the same moment...`,
  );

  const results = await Promise.allSettled(
    Array.from({ length: count }, () =>
      requestRefund({
        orderId: order.id,
        amount,
        reason: 'Demo: concurrent refund requests',
        decidedBy: 'agent',
      }),
    ),
  );
  let succeeded = 0;
  for (const [index, result] of results.entries()) {
    if (result.status === 'fulfilled') {
      succeeded += 1;
      console.log(`${String(index + 1)}. OK ${result.value.status}`);
    } else {
      const err: unknown = result.reason;
      console.log(
        `${String(index + 1)}. REFUSED ${err instanceof RefundError ? err.code : errorMessage(err)}`,
      );
    }
  }
  console.log('');
  console.log(
    `Result: ${String(succeeded)} succeeded, ${String(count - succeeded)} refused`,
  );

  console.log('');
  const approved = results.find(
    (result) =>
      result.status === 'fulfilled' && result.value.status === 'approved',
  );
  if (approved?.status === 'fulfilled') {
    const paid = await executeRefund(approved.value.id, stripeGateway);
    if (paid)
      console.log(
        `Paid out through Stripe: ${paid.status} ${paid.stripeRefundId ?? 'not available'}`,
      );
  }
  console.log('');

  const [updated] = await db
    .select()
    .from(orders)
    .where(eq(orders.id, order.id));
  const [refundCount] = await db
    .select({ count: countRows() })
    .from(refunds)
    .where(eq(refunds.orderId, order.id));
  const [auditCount] = await db
    .select({ count: countRows() })
    .from(auditLog)
    .innerJoin(refunds, eq(auditLog.entityId, sql<string>`${refunds.id}::text`))
    .where(
      and(eq(auditLog.entityType, 'refund'), eq(refunds.orderId, order.id)),
    );
  if (!updated) {
    console.log('The order could not be found after the requests completed.');
    return;
  }
  console.log(`Refunded so far: ${dollars(updated.amountRefunded)}`);
  console.log(`Refund rows: ${String(refundCount?.count ?? 0)}`);
  console.log(`Audit log entries: ${String(auditCount?.count ?? 0)}`);
}

try {
  await demo();
} catch (err) {
  console.log(`Demo could not complete: ${errorMessage(err)}`);
} finally {
  try {
    await closeDb();
  } catch (err) {
    console.log(`Database cleanup failed: ${errorMessage(err)}`);
  }
  process.exitCode = 0;
}
