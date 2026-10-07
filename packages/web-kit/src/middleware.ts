/**
 * The edge-runtime entry point.
 *
 * Kept apart from both other entries because the edge runtime has neither
 * `next/headers` nor Node's built-ins: a middleware that reached for the wrong
 * export would fail at request time rather than at build time.
 */
export { createSessionMiddleware } from './lib/middleware';
export type { SessionMiddlewareConfig } from './lib/middleware';
