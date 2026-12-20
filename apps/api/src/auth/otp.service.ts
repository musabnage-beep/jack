import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ERROR_CODES } from '@jack/contracts';
import type { OtpPurpose } from '@prisma/client';

import { AppConfig } from '../config/config.module';
import { AppException } from '../common/errors/app.exception';
import { PrismaService } from '../common/prisma/prisma.service';
import { OtpTransport } from './otp.transport';

/** A new code cannot be requested for the same number more often than this. */
const RESEND_COOLDOWN_MS = 60_000;

/** Codes issued to one number within the TTL window, to blunt SMS-pumping. */
const MAX_ACTIVE_CODES = 5;

@Injectable()
export class OtpService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
    private readonly transport: OtpTransport,
  ) {}

  /**
   * Issues a code and sends it.
   *
   * Returns the expiry only. The code itself is never returned over the API,
   * even in development, so the endpoint cannot be used as an oracle.
   */
  async request(phone: string, purpose: OtpPurpose): Promise<{ expiresAt: Date }> {
    const ttlMs = this.config.get('OTP_TTL_SECONDS') * 1000;

    // The preview number never touches the OtpCode table or the transport: the
    // only code that will verify is the fixed one in the environment, so there
    // is nothing to store and no SMS to send. Returning an expiry keeps the
    // handset's "code sent" screen behaving exactly as it does for a real send.
    // validateEnv forbids the preview variables in production.
    if (this.isPreviewPhone(phone)) {
      return { expiresAt: new Date(Date.now() + ttlMs) };
    }

    const windowStart = new Date(Date.now() - ttlMs);

    const recent = await this.prisma.otpCode.findMany({
      where: { phone, createdAt: { gte: windowStart } },
      orderBy: { createdAt: 'desc' },
      take: MAX_ACTIVE_CODES,
    });

    const newest = recent[0];
    if (newest && Date.now() - newest.createdAt.getTime() < RESEND_COOLDOWN_MS) {
      const waitSeconds = Math.ceil(
        (RESEND_COOLDOWN_MS - (Date.now() - newest.createdAt.getTime())) / 1000,
      );
      throw AppException.conflict(
        ERROR_CODES.RATE_LIMIT_EXCEEDED,
        `Please wait ${String(waitSeconds)} seconds before requesting another code.`,
      );
    }

    if (recent.length >= MAX_ACTIVE_CODES) {
      throw AppException.conflict(
        ERROR_CODES.OTP_TOO_MANY_ATTEMPTS,
        'Too many codes requested. Please try again later.',
      );
    }

    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const expiresAt = new Date(Date.now() + ttlMs);

    await this.prisma.$transaction(async (tx) => {
      // Only the newest code for a purpose should ever be valid.
      await tx.otpCode.updateMany({
        where: { phone, purpose, consumedAt: null },
        data: { consumedAt: new Date() },
      });

      await tx.otpCode.create({
        data: { phone, purpose, codeHash: this.hash(phone, code), expiresAt },
      });
    });

    await this.transport.send(phone, code);

    return { expiresAt };
  }

  /**
   * Consumes a code. A code is single-use: it is marked consumed on success,
   * and every failure burns an attempt so codes cannot be brute-forced.
   */
  async verify(phone: string, purpose: OtpPurpose, code: string): Promise<void> {
    // The preview number is proven by the one fixed code in the environment, not
    // by a row in the table. It fails with the same error a wrong real code does.
    if (this.isPreviewPhone(phone)) {
      if (this.matchesPreviewCode(code)) return;
      throw AppException.badRequest(ERROR_CODES.OTP_INVALID, 'That code is not correct.');
    }

    const record = await this.prisma.otpCode.findFirst({
      where: { phone, purpose, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });

    if (record === null) {
      throw AppException.badRequest(
        ERROR_CODES.OTP_INVALID,
        'That code is not valid. Request a new one.',
      );
    }

    if (record.expiresAt.getTime() <= Date.now()) {
      await this.prisma.otpCode.update({
        where: { id: record.id },
        data: { consumedAt: new Date() },
      });
      throw AppException.badRequest(ERROR_CODES.OTP_EXPIRED, 'That code has expired.');
    }

    const maxAttempts = this.config.get('OTP_MAX_ATTEMPTS');
    if (record.attempts >= maxAttempts) {
      await this.prisma.otpCode.update({
        where: { id: record.id },
        data: { consumedAt: new Date() },
      });
      throw AppException.badRequest(
        ERROR_CODES.OTP_TOO_MANY_ATTEMPTS,
        'Too many incorrect attempts. Request a new code.',
      );
    }

    if (!this.matches(phone, code, record.codeHash)) {
      const { attempts } = await this.prisma.otpCode.update({
        where: { id: record.id },
        data: { attempts: { increment: 1 } },
      });

      // Burn the code entirely once the budget is spent.
      if (attempts >= maxAttempts) {
        await this.prisma.otpCode.update({
          where: { id: record.id },
          data: { consumedAt: new Date() },
        });
      }

      throw AppException.badRequest(ERROR_CODES.OTP_INVALID, 'That code is not correct.');
    }

    const consumed = await this.prisma.otpCode.updateMany({
      where: { id: record.id, consumedAt: null },
      data: { consumedAt: new Date() },
    });

    // Two requests raced; only the one that flipped the row may proceed.
    if (consumed.count === 0) {
      throw AppException.badRequest(
        ERROR_CODES.OTP_INVALID,
        'That code is not valid. Request a new one.',
      );
    }
  }

  /**
   * The `otp:v1` prefix domain-separates this HMAC from the refresh-token one
   * that shares the same key. Binding the phone number in means a hash stolen
   * for one number is worthless against another.
   */
  private hash(phone: string, code: string): string {
    return createHmac('sha256', this.config.get('JWT_REFRESH_SECRET'))
      .update(`otp:v1:${phone}:${code}`)
      .digest('hex');
  }

  private matches(phone: string, code: string, expected: string): boolean {
    const actual = Buffer.from(this.hash(phone, code));
    const stored = Buffer.from(expected);
    if (actual.length !== stored.length) return false;
    return timingSafeEqual(actual, stored);
  }

  /**
   * Whether this is the configured demo number. Undefined - the normal case and
   * the only case in production - means no number is privileged and every login
   * goes through a real code.
   */
  private isPreviewPhone(phone: string): boolean {
    const preview = this.config.get('PREVIEW_LOGIN_PHONE');
    return preview !== undefined && preview === phone;
  }

  private matchesPreviewCode(code: string): boolean {
    const expected = this.config.get('PREVIEW_LOGIN_CODE');
    if (expected === undefined) return false;
    const actual = Buffer.from(code);
    const stored = Buffer.from(expected);
    if (actual.length !== stored.length) return false;
    return timingSafeEqual(actual, stored);
  }
}
