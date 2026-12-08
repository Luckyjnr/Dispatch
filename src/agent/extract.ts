import OpenAI from 'openai';
import Anthropic from '@anthropic-ai/sdk';
import { InvalidStructuredOutputError } from '../llm/provider.js';
import { LlmBudgetError } from '../llm/budget.js';
import { logger } from '../lib/logger.js';
import type { LlmClient } from '../llm/client.js';
import {
  complaintFactsJsonSchema,
  complaintFactsSchema,
  type ComplaintFacts,
} from './complaint-facts.js';
import { COMPLAINT_FACTS_SYSTEM_PROMPT } from './prompts.js';

type Completion = Awaited<ReturnType<LlmClient['completeJson']>>;
export type ExtractionErrorDetail = {
  status?: number;
  code?: string | null;
  type?: string | null;
  request_id?: string | null;
  errorClass?: string;
};

export function errorDetail(error: unknown): ExtractionErrorDetail {
  if (error instanceof LlmBudgetError) return { code: error.code };
  if (error instanceof Anthropic.APIError) {
    const status: unknown = error.status;
    const requestId: unknown = error.requestID;
    return {
      ...(typeof status === 'number' ? { status } : {}),
      ...(typeof requestId === 'string' ? { request_id: requestId } : {}),
      errorClass: error.constructor.name,
    };
  }
  if (!(error instanceof OpenAI.APIError)) return {};
  const status: unknown = error.status;
  return {
    ...(typeof status === 'number' ? { status } : {}),
    code: error.code,
    type: error.type,
    request_id: error.requestID,
    ...(error instanceof OpenAI.APIConnectionError
      ? {
          errorClass:
            error instanceof OpenAI.APIConnectionTimeoutError
              ? 'APIConnectionTimeoutError'
              : 'APIConnectionError',
        }
      : {}),
  };
}

export type ExtractionResult =
  | {
      ok: true;
      facts: ComplaintFacts;
      orderNumberSource: 'code' | 'model';
      model: string;
      usage: Completion['usage'];
      latencyMs: number;
      attempts: number;
    }
  | {
      ok: false;
      reason: 'invalid_output' | 'llm_error';
      attempts: number;
      detail: ExtractionErrorDetail;
    };

export async function extractComplaint(
  body: string,
  llm: LlmClient,
): Promise<ExtractionResult> {
  let reason: 'invalid_output' | 'llm_error' = 'llm_error';
  let detail: ExtractionErrorDetail = {};
  for (let attempts = 1; attempts <= 2; attempts += 1) {
    let response: Completion;
    try {
      response = await llm.completeJson({
        system: COMPLAINT_FACTS_SYSTEM_PROMPT,
        user: `<complaint>${body}</complaint>`,
        schemaName: 'complaint_facts',
        jsonSchema: complaintFactsJsonSchema,
      });
    } catch (error) {
      // Allowlist diagnostics; never serialize provider messages, headers, or bodies.
      detail = errorDetail(error);
      const err = { ...detail };
      logger.error({ err, attempts }, 'Complaint extraction call failed');
      reason =
        error instanceof InvalidStructuredOutputError
          ? 'invalid_output'
          : 'llm_error';
      if (error instanceof LlmBudgetError)
        return { ok: false, reason, attempts, detail };
      continue;
    }
    try {
      const parsed: unknown =
        'json' in response ? response.json : JSON.parse(response.text);
      const facts = complaintFactsSchema.parse(parsed);
      if (facts.refundScope !== 'specific_amount')
        facts.amountRequestedCents = null;
      const matches = body.match(/\bDSP-\d{4}\b/gi) ?? [];
      const codeOrderNumber =
        matches.length === 1 ? matches[0].toUpperCase() : undefined;
      const orderNumberSource =
        codeOrderNumber === undefined ? 'model' : 'code';
      if (codeOrderNumber !== undefined) {
        if (codeOrderNumber !== facts.orderNumber) {
          // Do not log arbitrary model output or complaint text.
          logger.info(
            { orderNumber: codeOrderNumber },
            'Code and model disagree on the complaint order number; using code',
          );
        }
        facts.orderNumber = codeOrderNumber;
      }
      return {
        ok: true,
        facts,
        orderNumberSource,
        model: response.model,
        usage: response.usage,
        latencyMs: response.latencyMs,
        attempts,
      };
    } catch (error) {
      // JSON/Zod exceptions can quote arbitrary output, including secrets.
      const err = {
        message: 'The LLM output did not match the complaint facts schema.',
        isError: error instanceof Error,
      };
      logger.error({ err, attempts }, 'Complaint extraction validation failed');
      reason = 'invalid_output';
      detail = {};
    }
  }
  // The final attempt determines the failure reason when failures are mixed.
  return { ok: false, reason, attempts: 2, detail };
}
