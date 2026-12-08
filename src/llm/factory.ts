import { getLlmConfig } from './config.js';
import { costMicroUsd } from './cost.js';
import { config } from '../config/env.js';
import { AnthropicClient } from './anthropic.js';
import { GroqClient } from './groq.js';
import { assertDailyBudget } from './budget.js';
import type { LlmProvider, ProviderName } from './provider.js';
export function createLlmClient(
  options: {
    provider?: ProviderName;
    model?: string;
    singleAttempt?: boolean;
  } = {},
): LlmProvider {
  if (
    (options.provider ?? config.LLM_PROVIDER) === 'anthropic' &&
    !config.ANTHROPIC_API_KEY
  )
    throw new Error('ANTHROPIC_API_KEY is required.');
  return (options.provider ?? config.LLM_PROVIDER) === 'anthropic'
    ? new AnthropicClient({
        model: options.model,
        singleAttempt: options.singleAttempt,
        beforeCall: assertDailyBudget,
      })
    : new GroqClient({
        model: options.model,
        singleAttempt: options.singleAttempt,
        beforeCall: assertDailyBudget,
      });
}

export function providerSettings(
  options: { provider?: ProviderName; model?: string } = {},
) {
  const provider = options.provider ?? config.LLM_PROVIDER;
  const groq = provider === 'groq' ? getLlmConfig() : undefined;
  const model = options.model ?? groq?.LLM_MODEL ?? config.ANTHROPIC_MODEL;
  costMicroUsd(provider, model, null);
  return {
    provider,
    model,
    reasoningEffort: groq?.LLM_REASONING_EFFORT ?? 'default',
    temperatureSet: provider === 'groq',
    temperature: provider === 'groq' ? 0 : null,
  };
}
