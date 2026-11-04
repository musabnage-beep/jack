/**
 * Stable, machine-readable error codes. Every API failure carries one so the mobile
 * app and the dashboards can react precisely (retry, re-login, show which item is out
 * of stock) instead of pattern-matching on English prose.
 */

export const ERROR_CODES = {
  // auth
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  ACCOUNT_LOCKED: 'ACCOUNT_LOCKED',
  ACCOUNT_SUSPENDED: 'ACCOUNT_SUSPENDED',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  TOKEN_INVALID: 'TOKEN_INVALID',
  REFRESH_TOKEN_REUSED: 'REFRESH_TOKEN_REUSED',
  OTP_INVALID: 'OTP_INVALID',
  OTP_EXPIRED: 'OTP_EXPIRED',
  OTP_TOO_MANY_ATTEMPTS: 'OTP_TOO_MANY_ATTEMPTS',
  PHONE_ALREADY_REGISTERED: 'PHONE_ALREADY_REGISTERED',
  EMAIL_ALREADY_REGISTERED: 'EMAIL_ALREADY_REGISTERED',

  // authorisation
  FORBIDDEN: 'FORBIDDEN',
  BRANCH_SCOPE_VIOLATION: 'BRANCH_SCOPE_VIOLATION',

  // validation
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  NOT_FOUND: 'NOT_FOUND',

  // user administration
  /** The system must always keep someone who can administer it. */
  LAST_ADMIN_PROTECTED: 'LAST_ADMIN_PROTECTED',
  /** An administrator may not suspend, demote or delete their own account. */
  SELF_ADMINISTRATION_REFUSED: 'SELF_ADMINISTRATION_REFUSED',
  /** A customer has no role, no branch and no password for an admin to change. */
  CUSTOMER_NOT_ADMINISTRABLE: 'CUSTOMER_NOT_ADMINISTRABLE',
  /**
   * Self-deletion is refused while an order is still open.
   *
   * A driver may be at the door with the bag, or money may have been taken for
   * goods not yet handed over. Releasing the phone number mid-delivery leaves an
   * order nobody can be contacted about.
   */
  ACCOUNT_HAS_OPEN_ORDERS: 'ACCOUNT_HAS_OPEN_ORDERS',
  /**
   * Only a customer may delete their own account. A driver's or an employee's
   * account is the branch's record of an employment, and ending that is the
   * dashboard's job, not the app's.
   */
  SELF_DELETION_NOT_AVAILABLE: 'SELF_DELETION_NOT_AVAILABLE',

  // catalog & inventory
  PRODUCT_UNAVAILABLE: 'PRODUCT_UNAVAILABLE',
  PRODUCT_NOT_IN_BRANCH: 'PRODUCT_NOT_IN_BRANCH',
  INSUFFICIENT_STOCK: 'INSUFFICIENT_STOCK',
  NEGATIVE_STOCK_REJECTED: 'NEGATIVE_STOCK_REJECTED',

  // cart & checkout
  CART_EMPTY: 'CART_EMPTY',
  CART_BRANCH_MISMATCH: 'CART_BRANCH_MISMATCH',
  PRICE_CHANGED: 'PRICE_CHANGED',
  MINIMUM_ORDER_NOT_MET: 'MINIMUM_ORDER_NOT_MET',
  ADDRESS_OUT_OF_COVERAGE: 'ADDRESS_OUT_OF_COVERAGE',
  BRANCH_CLOSED: 'BRANCH_CLOSED',

  // coupons
  COUPON_NOT_FOUND: 'COUPON_NOT_FOUND',
  COUPON_EXPIRED: 'COUPON_EXPIRED',
  COUPON_NOT_STARTED: 'COUPON_NOT_STARTED',
  COUPON_INACTIVE: 'COUPON_INACTIVE',
  COUPON_USAGE_LIMIT_REACHED: 'COUPON_USAGE_LIMIT_REACHED',
  COUPON_USER_LIMIT_REACHED: 'COUPON_USER_LIMIT_REACHED',
  COUPON_MIN_ORDER_NOT_MET: 'COUPON_MIN_ORDER_NOT_MET',
  COUPON_BRANCH_NOT_ELIGIBLE: 'COUPON_BRANCH_NOT_ELIGIBLE',

  // orders
  ILLEGAL_STATUS_TRANSITION: 'ILLEGAL_STATUS_TRANSITION',
  ORDER_ALREADY_TERMINAL: 'ORDER_ALREADY_TERMINAL',
  ORDER_NOT_CANCELLABLE: 'ORDER_NOT_CANCELLABLE',

  // drivers
  /**
   * The account has the driver role but no usable courier record behind it, so
   * there is nothing to be assigned to. Distinct from FORBIDDEN: the credential
   * is genuine and the fix is an administrative one, not a different login.
   */
  DRIVER_PROFILE_REQUIRED: 'DRIVER_PROFILE_REQUIRED',
  /** The driver is off shift or already carrying an order, so cannot take this one. */
  DRIVER_UNAVAILABLE: 'DRIVER_UNAVAILABLE',
  /** Going off shift is refused while an order is still in the driver's hands. */
  DRIVER_ON_ACTIVE_DELIVERY: 'DRIVER_ON_ACTIVE_DELIVERY',
  /**
   * The courier record has been deactivated or retired. Deliberately not
   * DRIVER_UNAVAILABLE: that one is a shift the driver can end and restart, this
   * one is an administrative decision they cannot undo from the app.
   */
  DRIVER_NOT_ACTIVE: 'DRIVER_NOT_ACTIVE',
  /**
   * The courier belongs to a different branch. Distinct from
   * BRANCH_SCOPE_VIOLATION, which is about the *employee* reaching outside their
   * own branch; this is a correctly-scoped employee naming a driver who is not
   * theirs to dispatch.
   */
  DRIVER_BRANCH_MISMATCH: 'DRIVER_BRANCH_MISMATCH',

  // dispatch
  /** The order is cancelled, delivered, collected in person, or not yet ready to dispatch. */
  ORDER_NOT_ASSIGNABLE: 'ORDER_NOT_ASSIGNABLE',
  /** Another dispatcher got there first, or the named driver already holds it. */
  ORDER_ALREADY_ASSIGNED: 'ORDER_ALREADY_ASSIGNED',
  /** The driver has already accepted or declined this assignment. */
  ASSIGNMENT_ALREADY_ANSWERED: 'ASSIGNMENT_ALREADY_ANSWERED',

  // delivery issues
  /**
   * The report has already been answered, so there is nothing left to do to it.
   *
   * Almost always two people at one dispatch screen, or one person double-tapping
   * "تم الحل". Distinct from a validation failure: the request was well formed and
   * the issue is real, it is simply already closed - and reopening it to apply a
   * second resolution would overwrite the first employee's words with the second
   * employee's, leaving no record that the first ever answered.
   */
  DELIVERY_ISSUE_ALREADY_HANDLED: 'DELIVERY_ISSUE_ALREADY_HANDLED',

  // idempotency & concurrency
  IDEMPOTENCY_KEY_REQUIRED: 'IDEMPOTENCY_KEY_REQUIRED',
  IDEMPOTENCY_KEY_CONFLICT: 'IDEMPOTENCY_KEY_CONFLICT',
  IDEMPOTENT_REQUEST_IN_PROGRESS: 'IDEMPOTENT_REQUEST_IN_PROGRESS',
  CONCURRENT_MODIFICATION: 'CONCURRENT_MODIFICATION',

  // payments
  PAYMENT_FAILED: 'PAYMENT_FAILED',
  PAYMENT_METHOD_UNAVAILABLE: 'PAYMENT_METHOD_UNAVAILABLE',
  PAYMENT_ALREADY_SETTLED: 'PAYMENT_ALREADY_SETTLED',
  WEBHOOK_SIGNATURE_INVALID: 'WEBHOOK_SIGNATURE_INVALID',
  REFUND_EXCEEDS_PAID_AMOUNT: 'REFUND_EXCEEDS_PAID_AMOUNT',
  /** Distinct from the above: there is no collected money to give back at all. */
  REFUND_NOT_ALLOWED: 'REFUND_NOT_ALLOWED',

  // cash settlement
  /**
   * The driver has no cash outstanding, so there is nothing for a settlement to
   * be about.
   *
   * Almost always a duplicate: the first request settled the cash and the second
   * - a double tap, or a retry after a timeout - finds nothing left. Answering it
   * with an empty settlement would file a second record of one count.
   */
  NOTHING_TO_SETTLE: 'NOTHING_TO_SETTLE',
  /**
   * The cash on this order has already been counted in, or written off. Distinct
   * from NOTHING_TO_SETTLE, which is about a driver; this is about one order
   * somebody is trying to move a second time.
   */
  COLLECTION_ALREADY_CLOSED: 'COLLECTION_ALREADY_CLOSED',

  // infrastructure
  RATE_LIMIT_EXCEEDED: 'RATE_LIMIT_EXCEEDED',
  UPSTREAM_UNAVAILABLE: 'UPSTREAM_UNAVAILABLE',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

/** Uniform error envelope returned by every API failure. */
export type ApiErrorBody = {
  statusCode: number;
  code: ErrorCode;
  message: string;
  /** Field-level messages, keyed by dotted path. Present for VALIDATION_FAILED. */
  details?: Record<string, string[]>;
  /** Populated for INSUFFICIENT_STOCK so the cart can highlight offending lines. */
  items?: Array<{ productId: string; requested: number; available: number }>;
  requestId: string;
  timestamp: string;
};

/** Codes the client should treat as "retry may succeed". */
export const RETRYABLE_ERROR_CODES: readonly ErrorCode[] = [
  ERROR_CODES.UPSTREAM_UNAVAILABLE,
  ERROR_CODES.INTERNAL_ERROR,
  ERROR_CODES.IDEMPOTENT_REQUEST_IN_PROGRESS,
  ERROR_CODES.CONCURRENT_MODIFICATION,
];

/** Codes that must force a re-authentication flow. */
export const REAUTH_ERROR_CODES: readonly ErrorCode[] = [
  ERROR_CODES.TOKEN_EXPIRED,
  ERROR_CODES.TOKEN_INVALID,
  ERROR_CODES.REFRESH_TOKEN_REUSED,
];

export function isRetryable(code: ErrorCode): boolean {
  return RETRYABLE_ERROR_CODES.includes(code);
}

export function requiresReauth(code: ErrorCode): boolean {
  return REAUTH_ERROR_CODES.includes(code);
}
