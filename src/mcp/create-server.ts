import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { LlmClient } from '../llm/client.js';
import { createToolRunner, mcpTools } from './tools.js';

export function createMcpServer(options: { llm?: LlmClient } = {}) {
  // Audit invalid calls before application validation, using the low-level request handler.
  // eslint-disable-next-line @typescript-eslint/no-deprecated
  const server = new Server(
    { name: 'dispatch-refunds', version: '0.1.0' },
    { capabilities: { tools: {} } },
  );
  const run = createToolRunner(options);
  const active = new Set<Promise<unknown>>();
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: mcpTools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: { ...z.toJSONSchema(tool.input), type: 'object' as const },
      annotations: {
        readOnlyHint: tool.name !== 'run_agent',
        destructiveHint: tool.name === 'run_agent',
        idempotentHint: tool.name !== 'run_agent',
        openWorldHint: tool.name === 'run_agent',
      },
    })),
  }));
  server.setRequestHandler(CallToolRequestSchema, (request) => {
    const job = run(request.params.name, request.params.arguments);
    active.add(job);
    return job.finally(() => active.delete(job));
  });
  return Object.assign(server, {
    async waitForIdle() {
      while (active.size > 0) await Promise.allSettled([...active]);
    },
  });
}
