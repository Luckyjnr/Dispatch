import type { AgentOutcome } from './run-agent.js';

function dollars(cents: number): string {
  const digits = String(cents).padStart(3, '0');
  return `$${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

// Callers supply only rows read back from the database, never model arguments.
export function templateReply(input: {
  outcome: AgentOutcome;
  orderNumber?: string;
  refund?: { amount: number; status: string };
}): string {
  if (input.outcome === 'refund_requested') {
    if (!input.refund || !input.orderNumber)
      throw new Error(
        'Refund reply requires database refund and order values.',
      );
    const amount = dollars(input.refund.amount);
    if (input.refund.status === 'approved')
      return `We've approved a refund of ${amount} for order ${input.orderNumber}. Thank you for letting us know.`;
    if (input.refund.status === 'pending_approval')
      return `We've received your refund request for ${amount} on order ${input.orderNumber}. Our team is reviewing it and will be in touch.`;
    // A concurrent status change must not produce a false approval claim.
  }
  if (input.outcome === 'no_refund') {
    if (!input.orderNumber)
      throw new Error(
        'Existing refund reply requires a database order number.',
      );
    return `Order ${input.orderNumber} has already been refunded. If something else is wrong, please reply and our team will help.`;
  }
  return 'Thanks for getting in touch. A member of our team will review your message and reply to you directly.';
}
