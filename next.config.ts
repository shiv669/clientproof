import type { NextConfig } from 'next';
const nextConfig: NextConfig = {
  typescript: { ignoreBuildErrors: true },
  experimental: { cpus: 1, workerThreads: true },
  async headers() {
    return [{ source: '/review/:path*', headers: [{ key: 'Cache-Control', value: 'private, no-store, max-age=0' }] }];
  }
};
export default nextConfig;
