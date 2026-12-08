import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import pino from 'pino';
import { config } from '../config/env.js';

// Pretty printing is a development dependency and is absent in runtime images.
const hasPretty = (
  createRequire(import.meta.url).resolve.paths('pino-pretty') ?? []
).some((path) => existsSync(join(path, 'pino-pretty', 'package.json')));

export const logger = pino({
  level: config.LOG_LEVEL,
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
    'LLM_API_KEY',
  ],
  ...(config.NODE_ENV === 'development' && process.stdout.isTTY && hasPretty
    ? { transport: { target: 'pino-pretty', options: { colorize: true } } }
    : {}),
});
