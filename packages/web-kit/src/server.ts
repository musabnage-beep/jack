import 'server-only';

/**
 * The half of the kit that may hold a token.
 *
 * Split from the default entry point so a client component that reaches for the
 * API by mistake fails to build, rather than shipping the backend's address and
 * an access token into a browser bundle.
 */

export { apiRequest, refreshSession, revokeSession, staffLogin } from './lib/api';
export { createSessionLayer } from './lib/session';
export type { SessionConfig, SessionLayer } from './lib/session';
export { createSignInAction } from './lib/sign-in';
export type { SignInConfig } from './lib/sign-in';
export { apiUrl, isSecureDeployment, mapsBrowserKey } from './lib/env';
export { trackingStream } from './lib/tracking-stream';
export type { TrackingStreamOptions } from './lib/tracking-stream';
