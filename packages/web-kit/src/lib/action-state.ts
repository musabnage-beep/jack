/**
 * What every server action in this dashboard hands back to its form.
 *
 * Kept out of the `'use server'` files on purpose: those may export nothing but
 * async functions, so a shared constant living beside the actions would fail the
 * build. Both halves are nullable and independent - an action reports either
 * what went wrong or what it did, and a form that shows both slots never has to
 * guess which one it is looking at.
 */
export type ActionState = {
  error: string | null;
  message: string | null;
  /**
   * A 422's `details`, flattened to one message per field.
   *
   * Optional because most refusals are about state rather than about a box: a
   * conflict has no field to blame, and a form with nothing to highlight simply
   * omits this and shows the banner.
   */
  fieldErrors?: Record<string, string>;
};

export const emptyActionState: ActionState = { error: null, message: null };

/**
 * Sign-in reports per-field faults as well, so a rejected email says so under
 * the email box rather than as one banner over the whole form.
 */
export type LoginState = {
  message: string | null;
  fieldErrors: { email?: string; password?: string };
};

export const emptyLoginState: LoginState = { message: null, fieldErrors: {} };
