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
      const invalid = [
        ...new Set(
          parsed.error.issues.flatMap((issue) => {
            const field = issue.path[0];
            return typeof field === 'string' && fields.includes(field)
              ? [field]
              : [];
          }),
        ),
      ];
      const parts: string[] = [];
      if (invalid.length)
        parts.push(`Invalid or missing: ${invalid.join(', ')}.`);
      if (
        parsed.error.issues.some((issue) => issue.code === 'unrecognized_keys')
      ) {
        parts.push('Unexpected fields are not allowed.');
      }
      parts.push(`Expected fields: ${fields.join(', ')}.`);
      return {
        ok: false,
        error: 'INVALID_ARGUMENTS',
        message: parts.join(' '),
      };
    }
    return await tool.run(parsed.data, ctx);
  } catch (error) {
    // Whitelist diagnostics from the direct error or Drizzle's cause. Never
    // serialize the exception itself: it can contain SQL and customer data.
    const err: { errorClass: string; code?: string; constraint?: string } = {
      errorClass:
        error instanceof Error ? error.constructor.name : 'UnknownError',
    };
    const cause =
      typeof error === 'object' && error !== null && 'cause' in error
        ? error.cause
        : undefined;
    for (const candidate of [error, cause]) {
      if (
        typeof candidate !== 'object' ||
        candidate === null ||
        !('code' in candidate)
      )
        continue;
      if (
        typeof candidate.code !== 'string' ||
        !/^[0-9A-Z]{5}$/.test(candidate.code)
      )
        continue;
      err.code = candidate.code;
      if (
        'constraint' in candidate &&
        typeof candidate.constraint === 'string'
      ) {
        err.constraint = candidate.constraint;
      }
      break;
    }
    logger.error({ tool: name, err }, 'Agent tool failed');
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
