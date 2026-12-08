import { EvalSetupError } from './setup-error.js';
import type { ProviderName } from '../llm/provider.js';
export function providerOptions(args: string[]) {
  const remaining: string[] = [];
  let provider: ProviderName | undefined;
  let model: string | undefined;
  for (let i = 0; i < args.length; i += 1) {
    const flag = args[i];
    if (flag !== '--provider' && flag !== '--model') {
      if (flag !== undefined) remaining.push(flag);
      continue;
    }
    const value = args[++i]?.trim();
    if (!value || value.startsWith('--'))
      throw new EvalSetupError(`${flag} requires a value.`);
    if (flag === '--provider') {
      if (provider)
        throw new EvalSetupError('--provider was supplied more than once.');
      if (value !== 'groq' && value !== 'anthropic')
        throw new EvalSetupError('--provider must be groq or anthropic.');
      provider = value;
    } else {
      if (model)
        throw new EvalSetupError('--model was supplied more than once.');
      model = value;
    }
  }
  return { remaining, provider, model };
}
