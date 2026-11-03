import type { NextConfig } from 'next';

const apiUrl = (process.env.API_URL ?? 'http://localhost:4000').replace(
  /\/$/,
  '',
);
const config: NextConfig = {
  devIndicators: false,
  rewrites() {
    return Promise.resolve([
      { source: '/api/:path*', destination: `${apiUrl}/api/:path*` },
    ]);
  },
};
export default config;
