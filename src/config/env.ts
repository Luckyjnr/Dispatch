import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { z } from 'zod';

// Deployment environments may provide variables directly without an .env file.
if (existsSync('.env')) loadEnvFile('.env');

const databaseUrl = z
  .url()
  .refine(
    (value) => ['postgres:', 'postgresql:'].includes(new URL(value).protocol),
    'Must be a PostgreSQL connection URL',
  );
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']),
  LOG_LEVEL: z.enum([
    'fatal',
    'error',
    'warn',
    'info',
    'debug',
    'trace',
    'silent',
  ]),
  POSTGRES_USER: z.string().min(1),
  POSTGRES_PASSWORD: z.string().min(1),
  POSTGRES_DB: z.string().min(1),
  DATABASE_URL: databaseUrl,
  TEST_DATABASE_URL: databaseUrl,
});

const result = schema.safeParse(process.env);
if (!result.success) {
  // Report field names only so credentials never appear in validation errors.
  const fields = [
    ...new Set(result.error.issues.map((issue) => issue.path.join('.'))),
  ];
  throw new Error(
    `Invalid or missing environment variables: ${fields.join(', ')}. Check .env.example.`,
  );
}

export const config = Object.freeze(result.data);
