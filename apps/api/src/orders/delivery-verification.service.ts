import { randomInt } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  DELIVERY_CODE_LENGTH,
  DELIVERY_CODE_TTL_MS,
  ERROR_CODES,
  driverArrivedNotification,
  mayReissueDeliveryCode,
  reissueWaitSeconds,
  verifyDeliveryCode,
  type DeliveryCodeIssuedDto,
  type OrderStatus,
} from '@jack/contracts';

import { AppException } from '../common/errors/app.exception';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../common/prisma/prisma.service';
import type { RequestDriver } from '../auth/auth.types';

/**
 * The customer's delivery code: issuing it, reissuing it, and spending a guess at
 * it.
 *
 * Separate from `OtpService` rather than a fourth `OtpPurpose`, and the reasons
 * are structural rather than tidiness. That service is keyed by phone number and
 * keeps only the newest code per number, which would mean a household with two
 * orders out at once could only ever receive the second one. It sends over SMS,
 * and this code is read off a screen the customer already has open. And it returns
 * nothing to the caller by design, because a login code must never be readable
 * through the API - whereas this one has to be readable, by exactly one person.
 *
 * The code therefore lives on the delivery row, which is the thing it is about.
 */
@Injectable()
export class DeliveryVerificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * Spends one guess.
   *
   * Returns on success and throws the refusal otherwise. Nothing is written on
   * success: the transition that follows is what records the verification, under
   * the order's own row lock, so a verified code and a delivered order are decided
   * together or not at all.
   *
   * A failure, though, is written **here and now, outside any transaction the
   * caller has open**. That is the whole reason this is a method and not three
   * lines inside `applyTransition`: an increment inside the caller's transaction
   * would roll back with the refusal it accompanies, and a wrong guess that costs
   * nothing is not a capped guess. Five attempts has to mean five.
   */
  async consume(orderId: string, submitted: string): Promise<void> {
    const delivery = await this.prisma.delivery.findUnique({
      where: { orderId },
      select: {
        id: true,
        verificationCode: true,
        verificationExpiresAt: true,
        verificationAttempts: true,
      },
    });

    // No leg at all. A pickup order, or a delivery nobody has dispatched. Answered
    // as an invalid code rather than a missing order, because the order is not
    // missing and the caller already proved it is theirs.
    if (delivery === null) {
      throw AppException.badRequest(
        ERROR_CODES.OTP_INVALID,
        'No delivery code has been issued for this order yet.',
      );
    }

    const verdict = verifyDeliveryCode({
      state: {
        issued: delivery.verificationCode,
        expiresAt: delivery.verificationExpiresAt,
        attempts: delivery.verificationAttempts,
      },
      submitted,
      now: new Date(),
    });

    if (!verdict.ok) {
      // Only a real wrong guess costs an attempt. An expired code and an exhausted
      // one are already dead, and charging for a submission against a dead code
      // would let a driver who waited too long burn the budget of the replacement
      // before they asked for it.
      if (verdict.code === ERROR_CODES.OTP_INVALID && delivery.verificationCode !== null) {
        await this.prisma.delivery.update({
          where: { id: delivery.id },
          data: { verificationAttempts: { increment: 1 } },
        });
      }
      throw AppException.badRequest(verdict.code, verdict.message);
    }
  }

  /**
   * A fresh code, at the driver's request, for an order they are standing outside.
   *
   * The cooldown is the brute-force defence the attempt cap alone is not: without
   * it a driver would have five guesses, then five more, then five more, against a
   * four-digit space. At one code a minute, exhausting it means standing in the
   * street for days.
   *
   * Only out of `arrived`. A code is about one visit, and a driver still driving
   * has nothing for the customer to be verifying.
   */
  async reissue(driver: RequestDriver, orderId: string): Promise<DeliveryCodeIssuedDto> {
    const order = await this.prisma.order.findFirst({
      // Scoped to this driver's own delivery, so another driver's order reads as
      // missing. Without it this endpoint would mail a code to any customer whose
      // order id a driver could name.
      where: { id: orderId, delivery: { courierId: driver.id } },
      select: {
        id: true,
        orderNumber: true,
        customerId: true,
        status: true,
        delivery: { select: { verificationIssuedAt: true } },
      },
    });
    if (order === null) throw AppException.notFound('Order');

    if (order.status !== 'arrived') {
      throw AppException.conflict(
        ERROR_CODES.ILLEGAL_STATUS_TRANSITION,
        'Report arriving at the customer before asking for a delivery code.',
      );
    }

    const now = new Date();
    const issuedAt = order.delivery?.verificationIssuedAt ?? null;
    if (issuedAt !== null && !mayReissueDeliveryCode({ issuedAt, now })) {
      const wait = reissueWaitSeconds({ issuedAt, now });
      throw AppException.conflict(
        ERROR_CODES.RATE_LIMIT_EXCEEDED,
        `Wait ${String(wait)} seconds before asking for another code.`,
      );
    }

    const issued = newDeliveryCode(now);
    await this.prisma.delivery.updateMany({ where: { orderId: order.id }, data: issued });

    await this.notifications.notify(
      order.customerId,
      driverArrivedNotification({
        orderId: order.id,
        orderNumber: order.orderNumber,
        arrivedAt: now,
      }),
    );

    // The expiry, and never the code. The driver's own app needs to know when to
    // stop offering a keypad; it must not be told what to type into it.
    return { orderId: order.id, expiresAt: issued.verificationExpiresAt.toISOString() };
  }

  /**
   * The code as the customer is allowed to read it.
   *
   * Narrow on purpose: only while a driver is actually at the door, and only
   * before the code expires. A code that outlived its visit is not a secret worth
   * showing, and a code on the screen of an order that is still on the road would
   * train customers to read one out to whoever asks.
   *
   * Callers must already have established that the order belongs to this customer.
   */
  async codeForCustomer(order: { id: string; status: OrderStatus }): Promise<string | null> {
    if (order.status !== 'arrived') return null;

    const delivery = await this.prisma.delivery.findUnique({
      where: { orderId: order.id },
      select: { verificationCode: true, verificationExpiresAt: true },
    });
    if (delivery?.verificationCode == null || delivery.verificationExpiresAt === null) return null;
    if (delivery.verificationExpiresAt.getTime() <= Date.now()) return null;

    return delivery.verificationCode;
  }
}

/**
 * A new code and the window it is good for.
 *
 * `randomInt` rather than `Math.random`, because this is the only thing standing
 * between a driver and a delivery they can close from the car park, and a
 * predictable sequence would make the attempt cap irrelevant.
 *
 * The attempt counter is reset here and nowhere else. A correct answer does not
 * reset it - a driver who got it right on the fifth try has still had four wrong
 * ones - so the budget belongs to the code rather than to the delivery.
 */
export function newDeliveryCode(now: Date): {
  verificationCode: string;
  verificationIssuedAt: Date;
  verificationExpiresAt: Date;
  verificationAttempts: number;
} {
  const ceiling = 10 ** DELIVERY_CODE_LENGTH;

  return {
    verificationCode: String(randomInt(0, ceiling)).padStart(DELIVERY_CODE_LENGTH, '0'),
    verificationIssuedAt: now,
    verificationExpiresAt: new Date(now.getTime() + DELIVERY_CODE_TTL_MS),
    verificationAttempts: 0,
  };
}
