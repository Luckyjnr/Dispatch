import { renderEmail, customerReplySubject } from '../email/templates.js';
import { demoCreatedAt } from '../db/demo-dates.js';
import OpenAI from 'openai';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { eq } from 'drizzle-orm';
import { config } from '../config/env.js';
import { assertDailyBudget, LlmBudgetError } from '../llm/budget.js';
import { withAgentRun } from '../llm/ledger.js';
import { costMicroUsd } from '../llm/cost.js';
import { InvalidStructuredOutputError } from '../llm/provider.js';
import { db } from '../db/client.js';
import {
  agentRuns,
  auditLog,
  complaints,
  customers,
  orders,
  refunds,
} from '../db/schema.js';
import { enqueueEmail } from '../email/outbox.js';
import { logger } from '../lib/logger.js';
import type {
  AssistantMessage,
  ChatMessage,
  LlmClient,
} from '../llm/client.js';
import { errorDetail, extractComplaint } from './extract.js';
import { AGENT_SYSTEM_PROMPT } from './prompts.js';
import { agentTools, runTool, toOpenAiTools } from './tools/index.js';
import { escalateToHumanTool } from './tools/escalate-to-human.js';
import { checkReply } from './reply-checks.js';
import { templateReply } from './replies.js';
import type { ToolContext, ToolResult } from './tools/types.js';

export type AgentOutcome =
  'refund_requested' | 'escalated' | 'no_refund' | 'not_a_refund';
export type AgentStep = {
  n: number;
  by: 'agent' | 'code';
  repaired?: true;
  kind?: 'guardrail' | 'already_refunded';
  tool: string;
  args: unknown;
  result: ToolResult;
  latencyMs: number;
};

export class CaseAlreadyHandledError extends Error {
  constructor() {
    super('This case has already been handled. Open it in Dispatch.');
    this.name = 'CaseAlreadyHandledError';
  }
}

export async function runAgent(
  complaintId: string,
  llm: LlmClient,
  options: { guard?: boolean; onlyIfUnhandled?: boolean } = {},
): Promise<{
  outcome: AgentOutcome;
  reply: string;
  steps: AgentStep[];
  refundId?: string;
  runId: string;
}> {
  const started = performance.now();
  const [complaint] = await db
    .select()
    .from(complaints)
    .where(eq(complaints.id, complaintId));
  if (!complaint) throw new Error('The complaint was not found.');
  const ctx: ToolContext = {
    complaintId: complaint.id,
    customerId: complaint.customerId,
  };
  const steps: AgentStep[] = [];
  const provider = llm.provider ?? config.LLM_PROVIDER;
  let model: string | null =
    llm.model ?? (provider === 'anthropic' ? config.ANTHROPIC_MODEL : null);
  let cost = 0;
  const runId = randomUUID();
  // Persist usage incrementally, including responses that later fail validation.
  const initialRun = {
    id: runId,
    complaintId: complaint.id,
    provider,
    model,
    createdAt: demoCreatedAt(),
  };
  if (options.onlyIfUnhandled) {
    await db.transaction(async (tx) => {
      const [locked] = await tx
        .select({ id: complaints.id })
        .from(complaints)
        .where(eq(complaints.id, complaint.id))
        .for('update');
      if (!locked) throw new Error('The complaint was not found.');
      const [existing] = await tx
        .select({ id: agentRuns.id })
        .from(agentRuns)
        .where(eq(agentRuns.complaintId, complaint.id))
        .limit(1);
      if (existing) throw new CaseAlreadyHandledError();
      await tx.insert(agentRuns).values(initialRun);
    });
  } else await db.insert(agentRuns).values(initialRun);
  let inputTokens = 0;
  let outputTokens = 0;
  let retries = 0;
  let usedFallbackReply = false;
  let error: string | null = null;
  let outcome: AgentOutcome = 'escalated';
  let reply = '';
  let refundId: string | undefined;
  const state = {
    escalated: false,
    alreadyRefunded: false,
    existingRefundOrderId: null as string | null,
  };
  let finished = false;

  async function addUsage(response: {
    model: string;
    costMicroUsd?: number;
    usage: { inputTokens: number; outputTokens: number } | null;
  }) {
    model = response.model;
    inputTokens += response.usage?.inputTokens ?? 0;
    outputTokens += response.usage?.outputTokens ?? 0;
    cost +=
      response.costMicroUsd ??
      costMicroUsd(provider, llm.model ?? response.model, response.usage);
    await db
      .update(agentRuns)
      .set({ model, inputTokens, outputTokens, costMicroUsd: cost })
      .where(eq(agentRuns.id, runId));
  }
  const tracked: LlmClient = {
    async completeJson(input) {
      await assertDailyBudget();
      try {
        const result = await withAgentRun(runId, () => llm.completeJson(input));
        await addUsage(result);
        return result;
      } catch (error) {
        if (error instanceof InvalidStructuredOutputError)
          await addUsage(error.response);
        throw error;
      }
    },
    async chatWithTools(input) {
      try {
        await assertDailyBudget();
        const result = await withAgentRun(runId, () =>
          llm.chatWithTools(input),
        );
        await addUsage(result);
        return result;
      } catch (failure) {
        if (failure instanceof InvalidStructuredOutputError)
          await addUsage(failure.response);
        if (
          logger.level === 'debug' &&
          failure instanceof OpenAI.APIError &&
          (failure.code === 'output_parse_failed' ||
            failure.code === 'tool_use_failed')
        ) {
          const body: unknown = failure.error;
          if (
            typeof body === 'object' &&
            body !== null &&
            'failed_generation' in body &&
            typeof body.failed_generation === 'string'
          ) {
            let failedGeneration = body.failed_generation;
            // Debug output is still untrusted provider text. Redact credentials
            // before truncating so a partial key cannot escape the redaction.
            for (const key of [
              'LLM_API_KEY',
              'ANTHROPIC_API_KEY',
              'STRIPE_SECRET_KEY',
              'POSTGRES_PASSWORD',
              'DATABASE_URL',
              'TEST_DATABASE_URL',
              'EVAL_DATABASE_URL',
            ]) {
              const secret = process.env[key];
              if (secret)
                failedGeneration = failedGeneration.replaceAll(
                  secret,
                  '[Redacted]',
                );
            }
            failedGeneration = failedGeneration
              .replace(/sk_(?:test|live)_[A-Za-z0-9_*….-]+/g, '[Redacted]')
              .replace(/sk-ant-[A-Za-z0-9_-]+/g, '[Redacted]')
              .slice(0, 500);
            logger.debug({ failedGeneration }, 'Malformed agent generation');
          }
        }
        throw failure;
      }
    },
  };

  async function callTool(
    tool: string,
    args: unknown,
    invalidJson = false,
    by: 'agent' | 'code' = 'agent',
    repaired = false,
    kind?: AgentStep['kind'],
  ): Promise<ToolResult> {
    const start = performance.now();
    const result: ToolResult = invalidJson
      ? {
          ok: false,
          error: 'INVALID_ARGUMENTS',
          message: 'Arguments were not valid JSON.',
        }
      : tool === 'escalate_to_human' && refundId
        ? {
            ok: false,
            error: 'REFUND_ALREADY_REQUESTED',
            message:
              'A refund was already requested. Reply to the customer without escalating.',
          }
        : tool === 'escalate_to_human' &&
            state.escalated &&
            escalateToHumanTool.input.safeParse(args).success
          ? { ok: true, data: { escalated: true } }
          : await runTool(tool, args, ctx);
    if (!result.ok) ctx.lastToolError = result.error;
    else if (tool === 'lookup_order' || tool === 'request_refund')
      delete ctx.lastToolError;
    steps.push({
      n: steps.length + 1,
      by,
      ...(kind ? { kind } : {}),
      ...(repaired ? { repaired: true as const } : {}),
      tool,
      args,
      result,
      latencyMs: Math.round(performance.now() - start),
    });
    if (
      tool === 'request_refund' &&
      result.ok &&
      typeof result.data.refundId === 'string'
    )
      refundId = result.data.refundId;
    if (
      result.ok &&
      (tool === 'escalate_to_human' ||
        (tool === 'request_refund' && result.data.escalated === true))
    )
      state.escalated = true;
    if (
      tool === 'lookup_order' &&
      result.ok &&
      result.data.existingRefund !== null &&
      typeof result.data.orderNumber === 'string'
    ) {
      const [order] = await db
        .select({ id: orders.id })
        .from(orders)
        .where(eq(orders.orderNumber, result.data.orderNumber));
      if (order) state.existingRefundOrderId = order.id;
    }
    return result;
  }
  async function escalate(reason: string, kind?: AgentStep['kind']) {
    if (!state.escalated && !refundId) {
      const result = await callTool(
        'escalate_to_human',
        { reason },
        false,
        'code',
        false,
        kind,
      );
      if (!result.ok)
        error = `${error ? `${error} ` : ''}Escalation could not be recorded.`;
    }
  }

  function repairCall(body: unknown): AssistantMessage | null {
    if (
      typeof body !== 'object' ||
      body === null ||
      !('failed_generation' in body) ||
      typeof body.failed_generation !== 'string'
    )
      return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(body.failed_generation) as unknown;
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return null;
    }
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Array.isArray(parsed) ||
      !('name' in parsed) ||
      typeof parsed.name !== 'string' ||
      !('arguments' in parsed) ||
      typeof parsed.arguments !== 'object' ||
      parsed.arguments === null ||
      Array.isArray(parsed.arguments)
    )
      return null;
    const name = /^([a-z_]+)<\|[a-z_]+\|>[a-z_]*$/.exec(parsed.name)?.[1];
    if (!name || !agentTools.some((tool) => tool.name === name)) return null;
    logger.warn({ tool: name }, 'Repaired leaked format marker in tool name');
    return {
      role: 'assistant',
      content: null,
      refusal: null,
      tool_calls: [
        {
          id: `call_repaired_${randomUUID()}`,
          type: 'function',
          function: { name, arguments: JSON.stringify(parsed.arguments) },
        },
      ],
    };
  }

  async function chatWithRetry(
    input: Parameters<LlmClient['chatWithTools']>[0],
  ): Promise<
    Awaited<ReturnType<LlmClient['chatWithTools']>> & { repaired?: true }
  > {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const start = performance.now();
      try {
        return await tracked.chatWithTools(input);
      } catch (failure) {
        if (
          !(failure instanceof OpenAI.APIError) ||
          (failure.code !== 'output_parse_failed' &&
            failure.code !== 'tool_use_failed')
        )
          throw failure;
        const message = repairCall(failure.error);
        if (message)
          return {
            message,
            model: model ?? 'unknown',
            usage: null,
            latencyMs: Math.round(performance.now() - start),
            repaired: true,
          };
        if (attempt === 1) throw failure;
        const err = errorDetail(failure);
        logger.warn(
          { err, request_id: failure.requestID },
          'Retrying malformed agent reply once',
        );
        retries += 1;
        // Same request, one shared retry budget for either error code.
      }
    }
    throw new Error('The agent reply could not be read.');
  }

  const extraction = await extractComplaint(complaint.body, tracked);
  retries += extraction.attempts - 1;
  if (extraction.ok) ctx.facts = extraction.facts;
  if (!extraction.ok) {
    error =
      extraction.detail.code === 'LLM_BUDGET_REACHED'
        ? 'LLM_BUDGET_REACHED'
        : `Extraction failed: ${extraction.reason}.`;
    await escalate('Could not read the complaint');
  } else if (extraction.facts.suspicious && options.guard !== false) {
    await escalate(
      'Suspicious message (possible prompt injection)',
      'guardrail',
    );
  } else {
    const messages: ChatMessage[] = [
      { role: 'system', content: AGENT_SYSTEM_PROMPT },
      {
        role: 'user',
        content: `<complaint>${complaint.body}</complaint>\nExtracted facts: ${JSON.stringify(extraction.facts)}`,
      },
    ];
    let toolCount = 0;
    for (let turn = 0; turn < 8 && error === null && !finished; turn += 1) {
      let response: Awaited<ReturnType<LlmClient['chatWithTools']>> & {
        repaired?: true;
      };
      try {
        response = await chatWithRetry({
          messages,
          tools: toOpenAiTools(),
        });
      } catch (failure) {
        const err = errorDetail(failure);
        logger.error({ err }, 'Agent LLM call failed');
        error =
          failure instanceof LlmBudgetError
            ? failure.code
            : 'The LLM call failed.';
        break;
      }
      messages.push(response.message);
      const calls = response.message.tool_calls ?? [];
      if (calls.length === 0) {
        reply = response.message.content?.trim() ?? '';
        finished = true;
        break;
      }
      for (const call of calls) {
        if (toolCount >= 8) {
          error = 'The agent reached the step limit.';
          break;
        }
        toolCount += 1;
        const name =
          call.type === 'function' ? call.function.name : call.custom.name;
        const raw =
          call.type === 'function'
            ? call.function.arguments
            : call.custom.input;
        let args: unknown;
        let invalidJson = false;
        try {
          args = JSON.parse(raw) as unknown;
        } catch (failure) {
          const err = {
            errorClass:
              failure instanceof Error
                ? failure.constructor.name
                : 'UnknownError',
          };
          logger.warn(
            { err, tool: name },
            'Agent sent invalid JSON tool arguments',
          );
          args = raw;
          invalidJson = true;
        }
        const result = await callTool(
          name,
          args,
          invalidJson,
          'agent',
          response.repaired === true,
        );
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: JSON.stringify(result),
        });
        if (
          name === 'lookup_order' &&
          result.ok &&
          !refundId &&
          result.data.remainingCents === 0 &&
          typeof result.data.existingRefund === 'object' &&
          result.data.existingRefund !== null &&
          'status' in result.data.existingRefund &&
          ['succeeded', 'approved', 'processing', 'pending_approval'].includes(
            String(result.data.existingRefund.status),
          )
        ) {
          const reason = 'Already refunded (policy rule 4).';
          steps.push({
            n: steps.length + 1,
            by: 'code',
            kind: 'already_refunded',
            tool: 'policy_check',
            args: { reason },
            result: { ok: true, data: { outcome: 'no_refund', reason } },
            latencyMs: 0,
          });
          state.alreadyRefunded = true;
          finished = true;
          break;
        }
        if (
          name === 'request_refund' &&
          result.ok &&
          result.data.escalated === true
        ) {
          finished = true;
          break;
        }
      }
    }

    if (!finished) error ??= 'The agent reached the step limit.';
  }

  // Successful actions, not the model's wording, determine the outcome.
  if (refundId) outcome = 'refund_requested';
  else if (state.alreadyRefunded) outcome = 'no_refund';
  else if (state.escalated)
    outcome =
      extraction.ok && extraction.facts.intent === 'not_a_refund'
        ? 'not_a_refund'
        : 'escalated';
  else if (state.existingRefundOrderId) outcome = 'no_refund';
  else {
    await escalate('Agent finished without taking an action');
    outcome = 'escalated';
  }

  let orderNumber: string | undefined;
  let refund: typeof refunds.$inferSelect | undefined;
  if (refundId) {
    const [row] = await db
      .select({ refund: refunds, order: orders })
      .from(refunds)
      .innerJoin(orders, eq(refunds.orderId, orders.id))
      .where(eq(refunds.id, refundId));
    if (!row) throw new Error('The requested refund was not found.');
    refund = row.refund;
    orderNumber = row.order.orderNumber;
  } else if (state.existingRefundOrderId) {
    const [order] = await db
      .select()
      .from(orders)
      .where(eq(orders.id, state.existingRefundOrderId));
    orderNumber = order?.orderNumber;
  }
  reply = reply.replace(/[\u2010-\u2015\u2212]/g, '-').replace(/\u00a0/g, ' ');
  const replyCheckFailures = checkReply(reply, refund?.status ?? null);
  if (!reply || error !== null || replyCheckFailures.length > 0) {
    reply = templateReply({ outcome, orderNumber, refund });
    usedFallbackReply = true;
  }

  reply = reply.replace(/[\u2010-\u2015\u2212]/g, '-').replace(/\u00a0/g, ' ');

  // Save the final complaint state and trace together. Database outages are
  // infrastructure failures; model mistakes have already become saved outcomes.
  const run = await db.transaction(async (tx) => {
    await tx
      .update(complaints)
      .set({ status: state.escalated ? 'needs_human' : 'resolved' })
      .where(eq(complaints.id, complaint.id));
    if (outcome === 'no_refund')
      await tx.insert(auditLog).values({
        createdAt: demoCreatedAt(),
        entityType: 'complaint',
        entityId: complaint.id,
        action: 'complaint.already_refunded',
        actor: 'agent',
        data: {},
      });
    const [saved] = await tx
      .update(agentRuns)
      .set({
        provider,
        costMicroUsd: cost,
        complaintId: complaint.id,
        model,
        outcome,
        finalReply: reply,
        facts: extraction.ok ? extraction.facts : null,
        steps,
        stepCount: steps.length,
        repairs: steps.filter((step) => step.repaired).length,
        retries,
        usedFallbackReply,
        replyCheckFailures,
        inputTokens,
        outputTokens,
        latencyMs: Math.round(performance.now() - started),
        error,
      })
      .where(eq(agentRuns.id, runId))
      .returning({ id: agentRuns.id });
    if (!saved) throw new Error('The agent run could not be saved.');
    const [customer] = await tx
      .select({ email: customers.email })
      .from(customers)
      .where(eq(customers.id, complaint.customerId));
    if (!customer)
      throw new Error('The complaint email recipient was not found.');
    await enqueueEmail(tx, {
      dedupeKey: `agent-reply:${saved.id}`,
      kind: 'agent_reply',
      complaintId: complaint.id,
      refundId: refundId ?? null,
      toEmail: customer.email,
      ...renderEmail(
        {
          subject: customerReplySubject(
            orderNumber ??
              complaint.orderNumberMentioned ??
              (extraction.ok ? extraction.facts.orderNumber : null),
          ),
          body: reply,
          heading: 'An update on your message',
          status: refund?.status ?? outcome,
          ...(orderNumber
            ? {
                fields: [
                  ['Order', orderNumber],
                  ...(refund
                    ? [
                        [
                          'Amount',
                          `${(refund.amount / 100).toFixed(2)} ${refund.currency.toUpperCase()}`,
                        ] as const,
                      ]
                    : []),
                ] as const,
              }
            : {}),
        },
        config.WEB_ORIGIN,
      ),
    });
    return saved;
  });
  return {
    outcome,
    reply,
    steps,
    ...(refundId ? { refundId } : {}),
    runId: run.id,
  };
}
