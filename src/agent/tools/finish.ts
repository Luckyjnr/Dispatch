import { z } from 'zod';
import type { AgentTool } from './types.js';

const input = z.strictObject({
  outcome: z.enum([
    'refund_requested',
    'escalated',
    'no_refund',
    'not_a_refund',
  ]),
  replyToCustomer: z.string(),
});
export const finishTool: AgentTool<z.infer<typeof input>> = {
  name: 'finish',
  description:
    'Finish handling the complaint and provide the outcome and a reply to the customer. This records no changes and does not perform a refund.',
  input,
  run(args) {
    return Promise.resolve({
      ok: true,
      data: { outcome: args.outcome, replyToCustomer: args.replyToCustomer },
    });
  },
};
