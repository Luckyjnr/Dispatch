import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { z } from 'zod';

// Deployment environments may provide variables directly without an .env file.
if (existsSync('.env')) loadEnvFile('.env');

const databaseUrl = z.url({ protocol: /^postgres(ql)?$/ });
const schema = z.object({
  SLACK_WEBHOOK_URL: z
    .url()
    .startsWith('https://hooks.slack.com/services/')
    .optional(),
  MAIL_HOST: z.string().trim().min(1).default('localhost'),
  MAIL_PORT: z.coerce.number().int().min(1).max(65535).default(1025),
  MAIL_FROM: z
    .string()
    .min(1)
    .refine((value) => !/[\r\n]/.test(value))
    .default('Dispatch Refunds <refunds@dispatch.local>'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  WEB_ORIGIN: z
    .url()
    .refine((value) => {
      const url = new URL(value);
      return ['http:', 'https:'].includes(url.protocol) && value === url.origin;
    })
    .default('http://localhost:3000'),
  ADMIN_EMAIL: z.email().trim().toLowerCase(),
  ADMIN_PASSWORD: z.string().min(12).max(1024),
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
  APPROVAL_THRESHOLD_CENTS: z.coerce.number().int().positive(),
  STRIPE_SECRET_KEY: z.string().startsWith('sk_test_'),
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
