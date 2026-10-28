import type { z } from 'zod';

export type ToolContext = { complaintId: string; customerId: string };
export interface AgentTool<I> {
  name: string;
  description: string;
  input: z.ZodType<I>;
  run(input: I, ctx: ToolContext): Promise<ToolResult>;
}
export type ToolResult =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; error: string; message: string };
