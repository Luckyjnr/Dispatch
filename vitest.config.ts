import { defineConfig } from 'vitest/config';
import { config } from './src/config/env.js';

export default defineConfig({
  test: {
    environment: 'node',
    globalSetup: ['./tests/global-setup.ts'],
    setupFiles: ['./tests/setup.ts'],
    fileParallelism: false,
    include: ['tests/**/*.test.ts'],
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: config.TEST_DATABASE_URL,
      TEST_DATABASE_URL: config.TEST_DATABASE_URL,
    },
    testTimeout: 10_000,
    hookTimeout: 10_000,
  },
});
