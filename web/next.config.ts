import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

const apiUrl = (process.env.API_URL ?? 'http://localhost:4000').replace(
  /\/$/,
  '',
);
const config: NextConfig = {
  devIndicators: false,
  output: 'standalone',
  outputFileTracingRoot: fileURLToPath(new URL('..', import.meta.url)),
  rewrites() {
    return Promise.resolve([
      { source: '/api/:path*', destination: `${apiUrl}/api/:path*` },
    ]);
  },
};
export default config;
