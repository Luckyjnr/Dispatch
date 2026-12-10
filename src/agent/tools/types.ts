import type { z } from 'zod';
import type { ComplaintFacts } from '../complaint-facts.js';

export type ToolContext = {
  complaintId: string;
  customerId: string;
  facts?: ComplaintFacts;
  lastToolError?: string;
};
export interface AgentTool<I> {
  name: string;
  description: string;
  input: z.ZodType<I>;
  run(input: I, ctx: ToolContext): Promise<ToolResult>;
}
export type ToolResult =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; error: string; message: string };
