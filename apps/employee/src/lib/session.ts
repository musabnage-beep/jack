import 'server-only';

import { createSessionLayer } from '@jack/web-kit/server';

/**
 * This dashboard's session, configured once.
 *
 * The mechanics - the refresh dance, the render-time cookie restriction, the
 * single capped retry - live in `@jack/web-kit`. What belongs here is only what
 * makes this the *Employee* Dashboard: its own cookie, and the fact that an
 * admin is admitted alongside employees so a manager can work a branch.
 *
 * A `branch_manager` signs in here rather than into the Admin Dashboard. The
 * authority the role carries is over one branch - its queue, its shelves, its
 * settings, its roster, its numbers - and this is the dashboard already scoped
 * to exactly one branch. Admitting them to the Admin Dashboard instead would
 * mean gating branch creation, deletion and activation screen by screen, and a
 * hidden link is still one typed URL away.
 */
const layer = createSessionLayer({
  cookieName: 'jm_emp_session',
  allowedRoles: ['employee', 'branch_manager', 'admin'],
  loginPath: '/login',
});

export const { readSession, writeSession, endSession, serverFetch, actionFetch, currentUser } =
  layer;

/**
 * The branch the signed-in staff member acts on.
 *
 * Branch staff - employees and branch managers alike - are pinned to one branch
 * by the API, which fills it in server-side.
 * An admin signing in here has no branch of their own, so they must be given one
 * to work with; the dashboard asks them to pick rather than guessing.
 */
export async function currentBranchId(): Promise<string | null> {
  const user = await currentUser();
  return user.branchId;
}
