import { logger } from '../lib/logger.js';
import type { LlmClient } from '../llm/client.js';
import {
  complaintFactsJsonSchema,
  complaintFactsSchema,
  type ComplaintFacts,
} from './complaint-facts.js';
import { COMPLAINT_FACTS_SYSTEM_PROMPT } from './prompts.js';

type Completion = Awaited<ReturnType<LlmClient['completeJson']>>;
export type ExtractionResult =
  | {
      ok: true;
      facts: ComplaintFacts;
      model: string;
      usage: Completion['usage'];
      latencyMs: number;
      attempts: number;
    }
  | { ok: false; reason: 'invalid_output' | 'llm_error'; attempts: number };

export async function extractComplaint(
  body: string,
  llm: LlmClient,
): Promise<ExtractionResult> {
  let reason: 'invalid_output' | 'llm_error' = 'llm_error';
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
      // Provider errors may contain credentials, request bodies, or headers.
      // Log only a safe diagnostic, never the raw SDK exception.
      const err = {
        message: 'The LLM request failed.',
        isError: error instanceof Error,
      };
      logger.error({ err, attempts }, 'Complaint extraction call failed');
      reason = 'llm_error';
      continue;
    }
    try {
      const parsed: unknown = JSON.parse(response.text);
      const facts = complaintFactsSchema.parse(parsed);
      return {
        ok: true,
        facts,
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
    }
  }
  // The final attempt determines the failure reason when failures are mixed.
  return { ok: false, reason, attempts: 2 };
}
