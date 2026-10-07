import { z } from 'zod';

import { BRANCH_STAFF_ROLES, USER_ROLES, USER_STATUSES } from '../enums.js';
import {
  emailSchema,
  localeSchema,
  paginationQuerySchema,
  passwordSchema,
  saudiPhoneSchema,
  uuidSchema,
  type LocalizedText,
} from './common.js';

/* --------------------------------- customer -------------------------------- */

export const requestOtpSchema = z.object({
  phone: saudiPhoneSchema,
  purpose: z.enum(['login', 'register', 'verify_phone']).default('login'),
});
export type RequestOtpInput = z.infer<typeof requestOtpSchema>;

export const verifyOtpSchema = z.object({
  phone: saudiPhoneSchema,
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6-digit code'),
});
export type VerifyOtpInput = z.infer<typeof verifyOtpSchema>;

export const completeCustomerProfileSchema = z.object({
  fullName: z.string().trim().min(2, 'Enter your full name').max(80),
  email: emailSchema.nullable().optional(),
  locale: localeSchema.default('ar'),
});
export type CompleteCustomerProfileInput = z.infer<typeof completeCustomerProfileSchema>;

/* ------------------------------- staff (web) ------------------------------- */

export const staffLoginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Enter your password'),
});
export type StaffLoginInput = z.infer<typeof staffLoginSchema>;

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password'),
    newPassword: passwordSchema,
    confirmPassword: z.string(),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  })
  .refine((data) => data.newPassword !== data.currentPassword, {
    message: 'The new password must differ from the current one',
    path: ['newPassword'],
  });
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

/* --------------------------------- tokens ---------------------------------- */

/**
 * Mobile clients post the refresh token in the body; web clients send it as an
 * httpOnly cookie and omit the field entirely.
 */
export const refreshTokenSchema = z.object({
  refreshToken: z.string().min(20).optional(),
});
export type RefreshTokenInput = z.infer<typeof refreshTokenSchema>;

export const authUserSchema = z.object({
  id: uuidSchema,
  role: z.enum(USER_ROLES),
  status: z.enum(USER_STATUSES),
  fullName: z.string(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  locale: localeSchema,
  /** Null for customers and admins; set for employees, who are scoped to one branch. */
  branchId: uuidSchema.nullable(),
  phoneVerifiedAt: z.string().datetime().nullable(),
});
export type AuthUser = z.infer<typeof authUserSchema>;

export const authTokensSchema = z.object({
  accessToken: z.string(),
  /** Omitted on web, where the refresh token lives in an httpOnly cookie. */
  refreshToken: z.string().optional(),
  expiresIn: z.number().int().positive(),
  tokenType: z.literal('Bearer'),
});
export type AuthTokens = z.infer<typeof authTokensSchema>;

export const authSessionSchema = z.object({
  user: authUserSchema,
  tokens: authTokensSchema,
});
export type AuthSession = z.infer<typeof authSessionSchema>;

/* ---------------------------- user administration --------------------------- */

/**
 * The admin's view of an account.
 *
 * A superset of `AuthUser` rather than a separate shape, so the two can never
 * disagree about what a user is. The extra fields are the ones an administrator
 * needs in order to act: when the account was last used, whether it is currently
 * locked out, and - for an employee - which branch they answer for by name,
 * because a uuid is not something anyone can recognise in a list.
 */
export type UserDto = AuthUser & {
  branchName: LocalizedText | null;
  lastLoginAt: string | null;
  /** Set only while a staff account is locked out after repeated failed logins. */
  lockedUntil: string | null;
  createdAt: string;
};

/**
 * One role or a comma-separated set of them.
 *
 * The Employees screen is a single roster of `employee,admin` - an admin is a
 * member of staff, and paging two separate lists into one table would give a
 * page that is neither list's page. `?role=customer` still means exactly what
 * it always did.
 */
const roleFilterSchema = z.preprocess(
  (value) => (typeof value === 'string' ? value.split(',').map((part) => part.trim()) : value),
  z.array(z.enum(USER_ROLES)).min(1).max(USER_ROLES.length),
);

export const userQuerySchema = paginationQuerySchema.extend({
  role: roleFilterSchema.optional(),
  status: z.enum(USER_STATUSES).optional(),
  branchId: uuidSchema.optional(),
  /** Matches name, phone or email. */
  search: z.string().trim().min(1).max(80).optional(),
});
export type UserQuery = z.infer<typeof userQuerySchema>;

/**
 * The roles an administrator may assign to an account.
 *
 * Customers are deliberately absent: a customer account is brought into being by
 * someone proving they hold a phone number, and an admin-created one would have
 * no verified owner. Drivers are absent for the mirror-image reason - a driver
 * signs in with a phone and has no password, so it is `PATCH /couriers/:id/login`
 * that brings one into being, against an existing courier record.
 */
export const ASSIGNABLE_STAFF_ROLES = ['employee', 'branch_manager', 'admin'] as const;

/**
 * The branch rule, shared by creation and editing.
 *
 * Branch staff - `employee` and `branch_manager` - are scoped to exactly one
 * branch. It is what every branch-isolation check in the API reads, so one
 * without a branch could see nothing. An admin is unrestricted, so a branch on an
 * admin would imply a limit that is not enforced anywhere. Each is rejected
 * against its own field, because both are mistakes on the same form control.
 */
export function branchRuleIssue(
  role: (typeof USER_ROLES)[number],
  branchId: string | null | undefined,
): string | null {
  const isBranchStaff = (BRANCH_STAFF_ROLES as readonly string[]).includes(role);
  if (isBranchStaff && (branchId === null || branchId === undefined)) {
    return 'This role must belong to a branch';
  }
  if (role === 'admin' && branchId !== null && branchId !== undefined) {
    return 'An admin is not scoped to a branch';
  }
  return null;
}

export const createStaffSchema = z
  .object({
    role: z.enum(ASSIGNABLE_STAFF_ROLES),
    fullName: z.string().trim().min(2, 'Enter the full name').max(80),
    email: emailSchema,
    password: passwordSchema,
    phone: saudiPhoneSchema.nullable().optional(),
    branchId: uuidSchema.nullable().optional(),
    locale: localeSchema.default('ar'),
  })
  .superRefine((data, ctx) => {
    const message = branchRuleIssue(data.role, data.branchId);
    if (message !== null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['branchId'], message });
    }
  });
export type CreateStaffInput = z.infer<typeof createStaffSchema>;

/**
 * Editing an account. Every field is optional, but the same branch rule applies
 * to whatever the change would leave behind - which the service checks against
 * the stored role, since a request may move the role, the branch, or both.
 */
export const updateUserSchema = z
  .object({
    fullName: z.string().trim().min(2).max(80).optional(),
    email: emailSchema.nullable().optional(),
    phone: saudiPhoneSchema.nullable().optional(),
    role: z.enum(ASSIGNABLE_STAFF_ROLES).optional(),
    status: z.enum(['active', 'suspended']).optional(),
    branchId: uuidSchema.nullable().optional(),
    locale: localeSchema.optional(),
  })
  .refine((data) => Object.values(data).some((value) => value !== undefined), {
    message: 'Provide at least one field to change',
  });
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

/**
 * An admin resetting someone else's password.
 *
 * Separate from `changePasswordSchema` because it cannot ask for the current
 * password - the whole point is that nobody knows it. That makes it the more
 * dangerous route of the two, so it is admin-only and always ends the target's
 * sessions.
 */
export const resetStaffPasswordSchema = z.object({ newPassword: passwordSchema });
export type ResetStaffPasswordInput = z.infer<typeof resetStaffPasswordSchema>;

/** JWT access-token payload. Kept minimal: authority is re-read from the DB per request. */
export type AccessTokenPayload = {
  sub: string;
  role: (typeof USER_ROLES)[number];
  branchId: string | null;
  /** Session id, so a single device can be revoked without killing the others. */
  sid: string;
  iat: number;
  exp: number;
};
