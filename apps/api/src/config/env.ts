/**
 * Environment contract.
 *
 * The process refuses to boot with an invalid environment. A misconfigured
 * secret or a missing database URL must fail loudly at startup, never as a
 * confusing 500 in the middle of a customer checkout.
 */

import { z } from 'zod';

const nonEmpty = z.string().trim().min(1);

/** Absent and blank mean the same thing: not configured. */
const optionalString = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value !== undefined && value.length > 0 ? value : undefined));

/** Comma-separated list -> trimmed, de-duplicated array. */
const csv = z
  .string()
  .default('')
  .transform((value) =>
    Array.from(
      new Set(
        value
          .split(',')
          .map((entry) => entry.trim())
          .filter((entry) => entry.length > 0),
      ),
    ),
  );

/** Env vars arrive as strings; coerce then assert they are whole positive numbers. */
const positiveInt = (fallback: number) => z.coerce.number().int().positive().default(fallback);

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    API_PORT: positiveInt(4000),
    CORS_ORIGINS: csv,

    DATABASE_URL: nonEmpty,
    /**
     * Optional. Sessions, OTPs and idempotency keys all live in Postgres, so a
     * single instance is fully correct without Redis. Redis is what makes the
     * API horizontally scalable - shared rate-limit counters and the WebSocket
     * adapter - so production must set it.
     */
    REDIS_URL: z
      .string()
      .trim()
      .optional()
      .transform((value) => (value && value.length > 0 ? value : undefined)),

    // 32 characters is the minimum that makes a HS256 secret worth having.
    JWT_ACCESS_SECRET: nonEmpty.min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
    JWT_REFRESH_SECRET: nonEmpty.min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
    JWT_ACCESS_TTL: nonEmpty.default('15m'),
    JWT_REFRESH_TTL: nonEmpty.default('30d'),

    OTP_TTL_SECONDS: positiveInt(300),
    OTP_MAX_ATTEMPTS: positiveInt(5),
    OTP_TRANSPORT: z.enum(['dev', 'twilio']).default('dev'),

    /**
     * Preview login: one phone number that signs in with a fixed code instead of
     * a real SMS. It exists so a demo build can be handed to someone before an
     * SMS vendor is wired up - they type the number and the published code and
     * land in the app. The two are set together, and the code must look like a
     * real OTP (six digits) so the handset's code field accepts it.
     *
     * Forbidden in production below: a fixed, shareable credential that mints a
     * session is precisely what a live deployment must never carry.
     */
    PREVIEW_LOGIN_PHONE: optionalString,
    PREVIEW_LOGIN_CODE: optionalString,

    PAYMENT_PROVIDER: z.enum(['mock', 'moyasar']).default('mock'),
    MOYASAR_API_URL: nonEmpty.default('https://api.moyasar.com/v1'),
    MOYASAR_SECRET_KEY: optionalString,
    /** Safe to hand to a client: it can tokenise a card but never charge one. */
    MOYASAR_PUBLISHABLE_KEY: optionalString,
    /**
     * Shared secret every webhook signature is checked against. Without it,
     * anyone who learned an order id could announce that it had been paid.
     */
    MOYASAR_WEBHOOK_SECRET: optionalString,

    /**
     * `log` prints the payload instead of sending it, which is what a developer
     * without a Firebase project needs and what every test runs under. `fcm`
     * talks to Firebase Cloud Messaging HTTP v1 and needs the three service
     * account fields below.
     */
    PUSH_TRANSPORT: z.enum(['log', 'fcm']).default('log'),
    FCM_PROJECT_ID: optionalString,
    FCM_CLIENT_EMAIL: optionalString,
    /**
     * The service account's PEM private key. Env vars cannot hold real newlines,
     * so the literal two-character sequence `\n` is accepted and expanded here -
     * the form Google's own JSON key file uses when it is flattened into an env.
     */
    FCM_PRIVATE_KEY: optionalString.transform((value) => value?.replace(/\\n/g, '\n')),

    /**
     * Who prices a driver's journey to the door.
     *
     * `none` is the honest default and not a degraded mode: with it, every route
     * read returns `{ available: false, reason: 'not_configured' }`, every client
     * hides its ETA, and nothing anywhere invents one. That is what a developer
     * without a billing account should see, and it is what every test runs under.
     *
     * `google` talks to the Directions API. It is the only value that spends
     * money, and the only one that needs the key below.
     */
    ROUTE_PROVIDER: z.enum(['none', 'google']).default('none'),
    /**
     * A **server** key, which must be restricted to the Directions API and to
     * this API's egress addresses. It is never sent to a client: the handsets and
     * the dashboards each carry their own key for drawing tiles, and those keys
     * cannot call Directions. Splitting them is what stops a key lifted out of an
     * APK from running up a Directions bill.
     */
    GOOGLE_MAPS_SERVER_KEY: optionalString,
    GOOGLE_DIRECTIONS_URL: nonEmpty.default('https://maps.googleapis.com/maps/api/directions/json'),
    /** How long to wait on Directions before giving up and reporting no ETA. */
    ROUTE_TIMEOUT_MS: positiveInt(4_000),

    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

    RATE_LIMIT_TTL_SECONDS: positiveInt(60),
    RATE_LIMIT_LIMIT: positiveInt(120),
  })
  .superRefine((env, ctx) => {
    // Checked in every environment, not just production: a half-configured FCM
    // transport would boot happily and then fail silently on the first
    // assignment, which is the one failure mode a dispatcher cannot see.
    if (env.PUSH_TRANSPORT === 'fcm') {
      for (const key of ['FCM_PROJECT_ID', 'FCM_CLIENT_EMAIL', 'FCM_PRIVATE_KEY'] as const) {
        if (env[key] === undefined) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [key],
            message: `${key} is required when PUSH_TRANSPORT=fcm`,
          });
        }
      }
    }

    // Same reasoning as FCM above: a route provider named but not keyed would
    // boot, then report `provider_unavailable` on every delivery, which looks
    // exactly like Google being down and would be chased as an outage.
    if (env.ROUTE_PROVIDER === 'google' && env.GOOGLE_MAPS_SERVER_KEY === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['GOOGLE_MAPS_SERVER_KEY'],
        message: 'GOOGLE_MAPS_SERVER_KEY is required when ROUTE_PROVIDER=google',
      });
    }

    // Preview login is all-or-nothing, in every environment. A phone without a
    // code accepts no login, and a code without a phone guards nothing - both
    // are silent misconfigurations that would only surface as a demo that will
    // not sign in.
    if ((env.PREVIEW_LOGIN_PHONE === undefined) !== (env.PREVIEW_LOGIN_CODE === undefined)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [env.PREVIEW_LOGIN_PHONE === undefined ? 'PREVIEW_LOGIN_PHONE' : 'PREVIEW_LOGIN_CODE'],
        message: 'PREVIEW_LOGIN_PHONE and PREVIEW_LOGIN_CODE must be set together',
      });
    }
    if (env.PREVIEW_LOGIN_CODE !== undefined && !/^\d{6}$/.test(env.PREVIEW_LOGIN_CODE)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['PREVIEW_LOGIN_CODE'],
        message: 'PREVIEW_LOGIN_CODE must be six digits so the app accepts it',
      });
    }

    if (env.NODE_ENV !== 'production') return;

    if (env.PREVIEW_LOGIN_PHONE !== undefined || env.PREVIEW_LOGIN_CODE !== undefined) {
      // A published number-and-code pair that hands back a real session. In
      // production that is an open door, not a convenience.
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['PREVIEW_LOGIN_PHONE'],
        message: 'PREVIEW_LOGIN_PHONE is a fixed credential and is unusable in production',
      });
    }

    if (env.PUSH_TRANSPORT === 'log') {
      // It writes the notification to stdout. A driver with an order waiting
      // would never hear about it.
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['PUSH_TRANSPORT'],
        message: 'PUSH_TRANSPORT=log never reaches a device and is unusable in production',
      });
    }

    if (env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_REFRESH_SECRET'],
        message: 'Access and refresh secrets must differ in production',
      });
    }
    if (env.CORS_ORIGINS.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['CORS_ORIGINS'],
        message: 'CORS_ORIGINS must be set in production',
      });
    }
    if (env.OTP_TRANSPORT === 'dev') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['OTP_TRANSPORT'],
        message: 'OTP_TRANSPORT=dev prints codes to the log and is unusable in production',
      });
    }
    if (env.REDIS_URL === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['REDIS_URL'],
        message: 'REDIS_URL is required in production so instances share state',
      });
    }
    if (env.PAYMENT_PROVIDER === 'mock') {
      // The mock provider settles a payment because it was asked to. In
      // production that is a machine that gives away groceries.
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['PAYMENT_PROVIDER'],
        message: 'PAYMENT_PROVIDER=mock approves every payment and is unusable in production',
      });
    }
    if (env.PAYMENT_PROVIDER === 'moyasar' && env.MOYASAR_SECRET_KEY === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['MOYASAR_SECRET_KEY'],
        message: 'MOYASAR_SECRET_KEY is required when PAYMENT_PROVIDER=moyasar',
      });
    }
    if (env.MOYASAR_WEBHOOK_SECRET === undefined) {
      // An unsigned webhook endpoint is an open invitation to mark orders paid.
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['MOYASAR_WEBHOOK_SECRET'],
        message: 'MOYASAR_WEBHOOK_SECRET is required in production to verify webhook signatures',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);

  if (!result.success) {
    const lines = result.error.issues.map(
      (issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`,
    );
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }

  return result.data;
}
