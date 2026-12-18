import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { z } from 'zod';

// Deployment environments may provide variables directly without an .env file.
if (existsSync('.env')) loadEnvFile('.env');

const databaseUrl = z.url({ protocol: /^postgres(ql)?$/ });
const schema = z
  .object({
    LLM_PROVIDER: z.enum(['groq', 'anthropic']).default('groq'),
    ANTHROPIC_API_KEY: z.string().startsWith('sk-ant-').optional(),
    ANTHROPIC_MODEL: z.string().trim().min(1).default('claude-haiku-5-5'),
    LLM_DAILY_BUDGET_CENTS: z.coerce
      .number()
      .int()
      .nonnegative()
      .max(214748)
      .default(50),
    SLACK_WEBHOOK_URL: z
      .url()
      .startsWith('https://hooks.slack.com/services/')
      .optional(),
    DEMO_MODE: z
      .stringbool({ truthy: ['true'], falsy: ['false'] })
      .default(false),
    MAIL_PROVIDER: z.enum(['smtp', 'sendbyte']).default('smtp'),
    EMAIL_DELIVERY: z.enum(['send', 'capture']).default('send'),
    MAIL_REPLY_TO: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.email().optional(),
    ),
    SENDBYTE_API_KEY: z
      .string()
      .regex(/^sk_(test|live)_.+$/)
      .optional(),
    MAIL_REDIRECT_TO: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.email().optional(),
    ),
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
        return (
          ['http:', 'https:'].includes(url.protocol) && value === url.origin
        );
      })
      .default('http://localhost:3000'),
    ADMIN_DISPLAY_NAME: z.string().trim().min(1).max(80).default('Admin'),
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
    EVAL_DATABASE_URL: databaseUrl.optional(),
    APPROVAL_THRESHOLD_CENTS: z.coerce.number().int().positive(),
    STRIPE_SECRET_KEY: z.string().startsWith('sk_test_'),
  })
  .superRefine((value, ctx) => {
    if (value.MAIL_PROVIDER === 'sendbyte' && !value.SENDBYTE_API_KEY)
      ctx.addIssue({
        code: 'custom',
        path: ['SENDBYTE_API_KEY'],
        message: 'Required when MAIL_PROVIDER is sendbyte',
      });
    if (
      value.SENDBYTE_API_KEY &&
      ((value.NODE_ENV === 'production' &&
        value.SENDBYTE_API_KEY.startsWith('sk_test_')) ||
        (value.NODE_ENV !== 'production' &&
          value.SENDBYTE_API_KEY.startsWith('sk_live_')))
    )
      ctx.addIssue({
        code: 'custom',
        path: ['SENDBYTE_API_KEY'],
        message: 'Wrong key mode for NODE_ENV',
      });
    if (value.LLM_PROVIDER === 'anthropic' && !value.ANTHROPIC_API_KEY)
      ctx.addIssue({
        code: 'custom',
        path: ['ANTHROPIC_API_KEY'],
        message: 'Required',
      });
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

if (result.data.NODE_ENV === 'production') {
  if (result.data.EMAIL_DELIVERY === 'capture' && !result.data.DEMO_MODE)
    throw new Error(
      'EMAIL_DELIVERY=capture requires DEMO_MODE=true in production.',
    );
  if (
    result.data.MAIL_PROVIDER === 'sendbyte' &&
    /\.local\.?\s*>?\s*$/i.test(result.data.MAIL_FROM)
  )
    throw new Error(
      'MAIL_FROM must use your verified SendByte domain in production.',
    );
  if (result.data.DEMO_MODE && !result.data.MAIL_REDIRECT_TO)
    throw new Error(
      'MAIL_REDIRECT_TO is required when DEMO_MODE is true in production.',
    );
}

const evalUrl = new URL(
  result.data.EVAL_DATABASE_URL ?? result.data.DATABASE_URL,
);
if (!result.data.EVAL_DATABASE_URL) {
  evalUrl.pathname = '/dispatch_eval';
  for (const name of ['database', 'dbname'])
    if (evalUrl.searchParams.has(name))
      evalUrl.searchParams.set(name, 'dispatch_eval');
}
export const config = Object.freeze({
  ...result.data,
  EVAL_DATABASE_URL: evalUrl.toString(),
});
