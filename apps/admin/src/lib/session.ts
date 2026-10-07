import 'server-only';

import { createSessionLayer } from '@jack/web-kit/server';

/**
 * This dashboard's session, configured once.
 *
 * The mechanics - the refresh dance, the render-time cookie restriction, the
 * single capped retry - live in `@jack/web-kit`. What belongs here is only what
 * makes this the *Admin* Dashboard: its own cookie, and the fact that an
 * employee is turned away rather than admitted with a reduced menu. Hiding
 * links an employee cannot use would still leave every admin action one typed
 * URL away, so the gate is on the role itself.
 */
const layer = createSessionLayer({
  cookieName: 'jm_adm_session',
  allowedRoles: ['admin'],
  loginPath: '/login',
});

export const { readSession, writeSession, endSession, serverFetch, actionFetch, currentUser } =
  layer;
