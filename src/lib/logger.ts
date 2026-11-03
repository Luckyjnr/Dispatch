import pino from 'pino';
import { config } from '../config/env.js';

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
    'POSTGRES_PASSWORD',
    'STRIPE_SECRET_KEY',
  ],
  ...(config.NODE_ENV === 'development'
    ? { transport: { target: 'pino-pretty', options: { colorize: true } } }
    : {}),
});
