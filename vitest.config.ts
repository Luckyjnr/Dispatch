import { defineConfig } from 'vitest/config';
// Only the test process gets fixture credentials; production has no defaults.
process.env.ADMIN_DISPLAY_NAME ??= 'Noah L.';
process.env.ADMIN_EMAIL ??= 'admin@dispatch.test';
process.env.ADMIN_PASSWORD ??= 'test-only-admin-password';
const { config } = await import('./src/config/env.js');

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
