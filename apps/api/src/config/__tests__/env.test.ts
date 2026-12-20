import { describe, expect, it } from 'vitest';

import { validateEnv } from '../env';

const SECRET_A = 'a'.repeat(32);
const SECRET_B = 'b'.repeat(32);

const base = {
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
  JWT_ACCESS_SECRET: SECRET_A,
  JWT_REFRESH_SECRET: SECRET_B,
};

describe('validateEnv', () => {
  it('applies documented defaults', () => {
    const env = validateEnv({ ...base });

    expect(env.NODE_ENV).toBe('development');
    expect(env.API_PORT).toBe(4000);
    expect(env.OTP_TTL_SECONDS).toBe(300);
    expect(env.RATE_LIMIT_LIMIT).toBe(120);
    expect(env.PAYMENT_PROVIDER).toBe('mock');
  });

  it('coerces numeric strings into integers', () => {
    const env = validateEnv({ ...base, API_PORT: '8080', OTP_MAX_ATTEMPTS: '3' });

    expect(env.API_PORT).toBe(8080);
    expect(env.OTP_MAX_ATTEMPTS).toBe(3);
  });

  it('rejects a non-numeric port instead of silently falling back', () => {
    expect(() => validateEnv({ ...base, API_PORT: 'not-a-port' })).toThrow(/API_PORT/);
  });

  it('splits CORS_ORIGINS into a de-duplicated list', () => {
    const env = validateEnv({
      ...base,
      CORS_ORIGINS: 'https://a.example, https://b.example ,https://a.example,',
    });

    expect(env.CORS_ORIGINS).toEqual(['https://a.example', 'https://b.example']);
  });

  it('requires DATABASE_URL', () => {
    const { DATABASE_URL: _omitted, ...withoutDatabase } = base;

    expect(() => validateEnv(withoutDatabase)).toThrow(/DATABASE_URL/);
  });

  it('rejects JWT secrets shorter than 32 characters', () => {
    expect(() => validateEnv({ ...base, JWT_ACCESS_SECRET: 'short' })).toThrow(
      /JWT_ACCESS_SECRET must be at least 32 characters/,
    );
  });

  it('treats an unset REDIS_URL as "no Redis" outside production', () => {
    expect(validateEnv({ ...base }).REDIS_URL).toBeUndefined();
    expect(validateEnv({ ...base, REDIS_URL: '   ' }).REDIS_URL).toBeUndefined();
  });

  it('expands the escaped newlines in an FCM private key', () => {
    // Env vars cannot hold real newlines, so Google's PEM arrives flattened.
    // Handing the literal two-character sequence to a signer would fail.
    const env = validateEnv({
      ...base,
      PUSH_TRANSPORT: 'fcm',
      FCM_PROJECT_ID: 'jack-market',
      FCM_CLIENT_EMAIL: 'push@jack-market.iam.gserviceaccount.com',
      FCM_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\nexample\\n-----END PRIVATE KEY-----\\n',
    });

    expect(env.FCM_PRIVATE_KEY).toBe(
      '-----BEGIN PRIVATE KEY-----\nexample\n-----END PRIVATE KEY-----\n',
    );
  });

  it('demands the whole service account whenever FCM is selected', () => {
    // Not just in production: a half-configured transport boots happily and
    // then fails on the first assignment, which a dispatcher cannot see.
    expect(() => validateEnv({ ...base, PUSH_TRANSPORT: 'fcm' })).toThrow(/FCM_PROJECT_ID/);
  });

  describe('preview login', () => {
    it('accepts a complete preview pair outside production', () => {
      const env = validateEnv({
        ...base,
        PREVIEW_LOGIN_PHONE: '+966500000000',
        PREVIEW_LOGIN_CODE: '000000',
      });

      expect(env.PREVIEW_LOGIN_PHONE).toBe('+966500000000');
      expect(env.PREVIEW_LOGIN_CODE).toBe('000000');
    });

    it('refuses a phone without a code', () => {
      expect(() => validateEnv({ ...base, PREVIEW_LOGIN_PHONE: '+966500000000' })).toThrow(
        /must be set together/,
      );
    });

    it('refuses a code without a phone', () => {
      expect(() => validateEnv({ ...base, PREVIEW_LOGIN_CODE: '000000' })).toThrow(
        /must be set together/,
      );
    });

    it('refuses a code that is not six digits', () => {
      expect(() =>
        validateEnv({ ...base, PREVIEW_LOGIN_PHONE: '+966500000000', PREVIEW_LOGIN_CODE: '12ab' }),
      ).toThrow(/six digits/);
    });
  });

  describe('production', () => {
    const prod = {
      ...base,
      NODE_ENV: 'production',
      CORS_ORIGINS: 'https://app.example',
      OTP_TRANSPORT: 'twilio',
      REDIS_URL: 'redis://cache:6379',
      PAYMENT_PROVIDER: 'moyasar',
      MOYASAR_SECRET_KEY: 'sk_live_example',
      MOYASAR_WEBHOOK_SECRET: 'whsec_example',
      PUSH_TRANSPORT: 'fcm',
      FCM_PROJECT_ID: 'jack-market',
      FCM_CLIENT_EMAIL: 'push@jack-market.iam.gserviceaccount.com',
      FCM_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\nexample\\n-----END PRIVATE KEY-----\\n',
    };

    it('accepts a complete production environment', () => {
      expect(() => validateEnv(prod)).not.toThrow();
    });

    it('refuses to reuse one secret for both tokens', () => {
      expect(() => validateEnv({ ...prod, JWT_REFRESH_SECRET: SECRET_A })).toThrow(
        /must differ in production/,
      );
    });

    it('refuses to run without an explicit CORS allowlist', () => {
      expect(() => validateEnv({ ...prod, CORS_ORIGINS: '' })).toThrow(/CORS_ORIGINS/);
    });

    it('refuses the developer OTP transport', () => {
      expect(() => validateEnv({ ...prod, OTP_TRANSPORT: 'dev' })).toThrow(/OTP_TRANSPORT/);
    });

    it('refuses a preview login credential', () => {
      // A fixed, shareable number-and-code pair that mints a session.
      expect(() =>
        validateEnv({
          ...prod,
          PREVIEW_LOGIN_PHONE: '+966500000000',
          PREVIEW_LOGIN_CODE: '000000',
        }),
      ).toThrow(/PREVIEW_LOGIN_PHONE is a fixed credential/);
    });

    it('requires Redis so instances share state', () => {
      const { REDIS_URL: _omitted, ...withoutRedis } = prod;

      expect(() => validateEnv(withoutRedis)).toThrow(/REDIS_URL is required in production/);
    });

    it('refuses the mock payment provider', () => {
      // It approves every payment, which in production gives groceries away.
      expect(() => validateEnv({ ...prod, PAYMENT_PROVIDER: 'mock' })).toThrow(
        /PAYMENT_PROVIDER=mock/,
      );
    });

    it('refuses Moyasar without its secret key', () => {
      const { MOYASAR_SECRET_KEY: _omitted, ...withoutKey } = prod;

      expect(() => validateEnv(withoutKey)).toThrow(/MOYASAR_SECRET_KEY/);
    });

    it('refuses to expose an unsigned webhook endpoint', () => {
      const { MOYASAR_WEBHOOK_SECRET: _omitted, ...unsigned } = prod;

      expect(() => validateEnv(unsigned)).toThrow(/MOYASAR_WEBHOOK_SECRET/);
    });

    it('refuses the log push transport', () => {
      // It writes the notification to stdout, so a driver with an order waiting
      // would never hear about it.
      expect(() => validateEnv({ ...prod, PUSH_TRANSPORT: 'log' })).toThrow(/PUSH_TRANSPORT/);
    });

    it('refuses FCM without its service account', () => {
      const { FCM_PRIVATE_KEY: _omitted, ...withoutKey } = prod;

      expect(() => validateEnv(withoutKey)).toThrow(/FCM_PRIVATE_KEY/);
    });

    it('reports every problem at once rather than one per restart', () => {
      const message = (() => {
        try {
          validateEnv({ NODE_ENV: 'production' });
          return '';
        } catch (error) {
          return (error as Error).message;
        }
      })();

      expect(message).toContain('DATABASE_URL');
      expect(message).toContain('JWT_ACCESS_SECRET');
      expect(message).toContain('JWT_REFRESH_SECRET');
    });
  });
});
