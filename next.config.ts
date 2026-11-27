import type { NextConfig } from 'next';

// NEXT_DIST_DIR lets several dev servers run side by side during the build (one per agent);
// Docker and normal runs use the default `.next`.
const nextConfig: NextConfig = {
  output: 'standalone',
  distDir: process.env.NEXT_DIST_DIR || '.next',
  // Native module: keep it out of the bundle; the standalone tracer copies it (Dockerfile copies it too).
  serverExternalPackages: ['better-sqlite3'],
  eslint: { ignoreDuringBuilds: true },
  poweredByHeader: false,
};

export default nextConfig;
