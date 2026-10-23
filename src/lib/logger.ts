import pino from 'pino';
import { config } from '../config/env.js';

export const logger = pino({
  level: config.LOG_LEVEL,
  redact: [
    'password',
    'authorization',
    'DATABASE_URL',
    'TEST_DATABASE_URL',
    'POSTGRES_PASSWORD',
    'STRIPE_SECRET_KEY',
  ],
  ...(config.NODE_ENV === 'development'
    ? { transport: { target: 'pino-pretty', options: { colorize: true } } }
    : {}),
});
