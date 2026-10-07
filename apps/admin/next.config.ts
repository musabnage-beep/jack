import { join } from 'node:path';
import type { NextConfig } from 'next';

/**
 * The dashboard never ships the API's address to the browser.
 *
 * Every call to the backend is made from the Next server, which is what lets the
 * access token stay in an httpOnly cookie and keeps the API free of a second
 * CORS surface. `API_URL` is therefore a server-only variable, deliberately not
 * prefixed with NEXT_PUBLIC_.
 */
const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Stated rather than inferred: Next walks up looking for a lockfile, and any
  // stray one in a parent directory would make it trace the wrong tree and ship
  // a deployment missing the workspace packages.
  outputFileTracingRoot: join(import.meta.dirname, '../..'),
  // The workspace packages ship TypeScript source rather than build output.
  transpilePackages: ['@jack/contracts', '@jack/tokens', '@jack/web-kit'],
  eslint: {
    // Linting is a separate, stricter task in the pipeline; running it again
    // inside the build would only report the same findings more slowly.
    ignoreDuringBuilds: true,
  },
  poweredByHeader: false,
};

export default nextConfig;
