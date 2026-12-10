import { escalationReason } from '../escalation-reasons.js';
import { demoCreatedAt } from '../../db/demo-dates.js';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/client.js';
import { auditLog, complaints } from '../../db/schema.js';
import type { AgentTool } from './types.js';

const input = z.strictObject({ reason: z.string().min(1) });
export const escalateToHumanTool: AgentTool<z.infer<typeof input>> = {
  name: 'escalate_to_human',
  description:
    'Send this customer’s complaint to a human reviewer with a reason. Use this when the complaint needs human judgment or the tools cannot resolve it.',
  input,
  async run(args, ctx) {
    const reason = escalationReason(
      ctx.lastToolError ??
        (ctx.facts?.suspicious ? 'Suspicious message' : args.reason),
    );
    return db.transaction(async (tx) => {
      const [complaint] = await tx
        .update(complaints)
        .set({ status: 'needs_human' })
        .where(
          and(
            eq(complaints.id, ctx.complaintId),
            eq(complaints.customerId, ctx.customerId),
          ),
        )
        .returning({ id: complaints.id });
      if (!complaint)
        return {
          ok: false,
          error: 'COMPLAINT_NOT_FOUND',
          message: 'No complaint was found for this customer.',
        };
      await tx.insert(auditLog).values({
        createdAt: demoCreatedAt(),
        entityType: 'complaint',
        entityId: complaint.id,
        action: 'complaint.escalated',
        actor: 'agent',
        data: { reason },
      });
      return { ok: true, data: { escalated: true, reason } };
    });
  },
};
