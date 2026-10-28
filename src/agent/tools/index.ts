import { z } from 'zod';
import { logger } from '../../lib/logger.js';
import { lookupOrderTool } from './lookup-order.js';
import { requestRefundTool } from './request-refund.js';
import { escalateToHumanTool } from './escalate-to-human.js';
import { finishTool } from './finish.js';
import type { AgentTool, ToolContext, ToolResult } from './types.js';

export const agentTools: AgentTool<unknown>[] = [
  lookupOrderTool,
  requestRefundTool,
  escalateToHumanTool,
  finishTool,
];

export async function runTool(
  name: string,
  rawArgs: unknown,
  ctx: ToolContext,
): Promise<ToolResult> {
  try {
    const tool = agentTools.find((candidate) => candidate.name === name);
    if (!tool)
      return {
        ok: false,
        error: 'UNKNOWN_TOOL',
        message: 'The requested tool is not available.',
      };
    const parsed = tool.input.safeParse(rawArgs);
    if (!parsed.success) {
      // Do not echo values, unknown property names, or Zod messages. Only
      // schema-defined field names are safe to return to the model.
      const fields = Object.keys(z.toJSONSchema(tool.input).properties ?? {});
      return {
        ok: false,
        error: 'INVALID_ARGUMENTS',
        message: fields.join(', '),
      };
    }
    return await tool.run(parsed.data, ctx);
  } catch (error) {
    // Database errors can echo complaint text and credentials in their detail.
    const err = {
      message: 'Unexpected tool execution error.',
      isError: error instanceof Error,
    };
    logger.error({ err }, 'Agent tool failed');
    return {
      ok: false,
      error: 'TOOL_FAILED',
      message: 'The tool failed. Escalate to a human.',
    };
  }
}

export function toOpenAiTools() {
  return agentTools.map((tool) => ({
    type: 'function' as const,
    function: {
      name: tool.name,
      description: tool.description,
      strict: true,
      parameters: z.toJSONSchema(tool.input),
    },
  }));
}
