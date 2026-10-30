import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { z } from 'zod';

const schema = z.object({
  LLM_MAX_RETRY_WAIT_SECONDS: z.coerce.number().int().positive().default(60),
  LLM_REASONING_EFFORT: z.enum(['low', 'medium', 'high']).optional(),
  LLM_BASE_URL: z.url(),
  LLM_MODEL: z.string().trim().min(1),
  LLM_API_KEY: z.string().trim().min(1),
});
let cached: Readonly<z.infer<typeof schema>> | undefined;

export function getLlmConfig(): Readonly<z.infer<typeof schema>> {
  if (cached) return cached;
  if (existsSync('.env')) loadEnvFile('.env');
  const result = schema.safeParse(process.env);
  if (!result.success) {
    const fields = [
      ...new Set(result.error.issues.map((issue) => issue.path.join('.'))),
    ];
    throw new Error(
      `Invalid or missing LLM environment variables: ${fields.join(', ')}.`,
    );
  }
  cached = Object.freeze(result.data);
  return cached;
}
