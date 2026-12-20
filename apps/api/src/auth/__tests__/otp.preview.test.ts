import { describe, expect, it } from 'vitest';

import type { AppConfig } from '../../config/config.module';
import type { PrismaService } from '../../common/prisma/prisma.service';
import { OtpService } from '../otp.service';
import type { OtpTransport } from '../otp.transport';

const PREVIEW_PHONE = '+966500000000';
const PREVIEW_CODE = '000000';

/**
 * The preview branch of [OtpService] is defined by what it does *not* touch: no
 * OtpCode row, no transport. So the Prisma stub throws on any access - a test
 * that reached the database would mean the short-circuit was not taken.
 */
function makeService(): OtpService {
  const prisma = new Proxy(
    {},
    {
      get() {
        throw new Error('the preview login path must not touch the database');
      },
    },
  ) as unknown as PrismaService;

  const values: Record<string, unknown> = {
    OTP_TTL_SECONDS: 300,
    OTP_MAX_ATTEMPTS: 5,
    PREVIEW_LOGIN_PHONE: PREVIEW_PHONE,
    PREVIEW_LOGIN_CODE: PREVIEW_CODE,
  };
  const config = {
    get: <K extends string>(key: K) => values[key],
  } as unknown as AppConfig;

  const transport: OtpTransport = {
    send() {
      throw new Error('the preview login path must not send an SMS');
    },
  };

  return new OtpService(prisma, config, transport);
}

describe('OtpService preview login', () => {
  it('issues an expiry for the preview number without a database row or an SMS', async () => {
    const service = makeService();

    const { expiresAt } = await service.request(PREVIEW_PHONE, 'login');

    expect(expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it('accepts the fixed preview code', async () => {
    const service = makeService();

    await expect(service.verify(PREVIEW_PHONE, 'login', PREVIEW_CODE)).resolves.toBeUndefined();
  });

  it('rejects any other code for the preview number', async () => {
    const service = makeService();

    await expect(service.verify(PREVIEW_PHONE, 'login', '111111')).rejects.toThrow(
      /not correct/,
    );
  });
});
