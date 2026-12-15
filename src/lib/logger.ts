import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import pino from 'pino';
import { config } from '../config/env.js';

// Pretty printing is a development dependency and is absent in runtime images.
const hasPretty = (
  createRequire(import.meta.url).resolve.paths('pino-pretty') ?? []
).some((path) => existsSync(join(path, 'pino-pretty', 'package.json')));

const stderrOnly = process.env.DISPATCH_MCP_STDIO === '1';
export const logger = pino(
  {
    level: config.LOG_LEVEL,
    ...(stderrOnly
      ? {
          formatters: {
            log(fields: Record<string, unknown>) {
              // MCP diagnostics never include arguments, model generations or message bodies.
              const error: unknown = fields.err;
              const safe: Record<string, unknown> = {};
              if (error instanceof Error)
                safe.errorClass = error.constructor.name;
              if (typeof error === 'object' && error !== null) {
                if (
                  'errorClass' in error &&
                  typeof error.errorClass === 'string' &&
                  /^[A-Za-z0-9_]{1,80}$/.test(error.errorClass)
                )
                  safe.errorClass = error.errorClass;
                if (
                  'code' in error &&
                  typeof error.code === 'string' &&
                  /^[A-Z0-9_]{2,40}$/.test(error.code)
                )
                  safe.code = error.code;
              }
              return safe;
            },
          },
        }
      : {}),
    redact: [
      'password',
      'ADMIN_PASSWORD',
      'passwordHash',
      'tokenHash',
      'cookie',
      'req.headers.cookie',
      'req.headers.authorization',
      'authorization',
      'DATABASE_URL',
      'TEST_DATABASE_URL',
      'EVAL_DATABASE_URL',
      'POSTGRES_PASSWORD',
      'STRIPE_SECRET_KEY',
      'ANTHROPIC_API_KEY',
      'SENDBYTE_API_KEY',
      'LLM_API_KEY',
    ],
    ...(!stderrOnly &&
    config.NODE_ENV === 'development' &&
    process.stdout.isTTY &&
    hasPretty
      ? { transport: { target: 'pino-pretty', options: { colorize: true } } }
      : {}),
  },
  stderrOnly ? pino.destination(2) : undefined,
);
