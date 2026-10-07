import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * `server-only` is a marker package: imported anywhere but a React Server
 * Component it throws on load, which is exactly what makes it useful in the
 * source and an obstacle in a test runner. Aliasing it to an empty module lets
 * the server-side modules be exercised without weakening the guard that keeps
 * them out of a browser bundle.
 */
export default defineConfig({
  resolve: {
    alias: {
      'server-only': fileURLToPath(new URL('./test/server-only.ts', import.meta.url)),
    },
  },
});
