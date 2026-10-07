import { createSessionMiddleware } from '@jack/web-kit/middleware';

/**
 * This dashboard's gate.
 *
 * The refresh dance itself lives in `@jack/web-kit`, because getting the expiry
 * window right matters equally in both dashboards. What is local is only the
 * cookie this app owns and the one page reachable without it.
 */
export const middleware = createSessionMiddleware({
  cookieName: 'jm_adm_session',
  publicPaths: ['/login'],
  loginPath: '/login',
});

export const config = {
  // Everything but Next's own assets and the favicon.
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.svg$).*)'],
};
