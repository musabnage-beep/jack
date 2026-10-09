import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DELIVERY_CODE_LENGTH,
  DELIVERY_CODE_MAX_ATTEMPTS,
  DELIVERY_CODE_RESEND_COOLDOWN_MS,
  DELIVERY_CODE_TTL_MS,
  ERROR_CODES,
} from '@jack/contracts';

import { AppException } from '../../common/errors/app.exception';
import { DeliveryVerificationService, newDeliveryCode } from '../delivery-verification.service';
import type { NotificationsService } from '../../notifications/notifications.service';
import type { PrismaService } from '../../common/prisma/prisma.service';
import type { RequestDriver } from '../../auth/auth.types';

const ORDER_ID = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-03-01T12:00:00.000Z');

const driver = { id: 'courier-1', branchId: 'branch-1' } as RequestDriver;

type LegRow = {
  id: string;
  verificationCode: string | null;
  verificationExpiresAt: Date | null;
  verificationAttempts: number;
};

function leg(overrides: Partial<LegRow> = {}): LegRow {
  return {
    id: 'delivery-1',
    verificationCode: '4071',
    verificationExpiresAt: new Date(NOW.getTime() + DELIVERY_CODE_TTL_MS),
    verificationAttempts: 0,
    ...overrides,
  };
}

function build(found: LegRow | null) {
  const prisma = {
    delivery: {
      findUnique: vi.fn().mockResolvedValue(found),
      update: vi.fn().mockResolvedValue(undefined),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    order: { findFirst: vi.fn() },
  };
  const notifications = { notify: vi.fn().mockResolvedValue(undefined) };

  const service = new DeliveryVerificationService(
    prisma as unknown as PrismaService,
    notifications as unknown as NotificationsService,
  );

  return { service, prisma, notifications };
}

/**
 * The refusal itself, so a test can read its machine-readable code.
 *
 * A call that succeeds fails the test rather than returning something awkward:
 * every case below is about the server saying no, and a silent pass would be the
 * exact regression worth catching.
 */
async function refusalOf(promise: Promise<unknown>): Promise<AppException> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AppException);
    return error as AppException;
  }
  throw new Error('expected a refusal, got a success');
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

/**
 * Spending a guess at the customer's code.
 *
 * The matrix the brief asks for - correct, wrong, expired, reused, too many -
 * is decided by the pure rule in `@jack/contracts` and tested exhaustively
 * there. What is tested here is the part only a service can get wrong: which
 * failures are *written down*, and when.
 */
describe('consuming a delivery code', () => {
  it('lets the right code through and writes nothing at all', () => {
    // Deliberately silent on success. The verification is recorded by the
    // transition that follows, under the order's own row lock, so a verified
    // code and a delivered order are decided together or not at all.
    const { service, prisma } = build(leg());

    return expect(service.consume(ORDER_ID, '4071'))
      .resolves.toBeUndefined()
      .then(() => {
        expect(prisma.delivery.update).not.toHaveBeenCalled();
      });
  });

  it('charges a wrong guess an attempt, immediately', async () => {
    // Written here rather than inside the caller's transaction on purpose: an
    // increment that rolled back with the refusal it accompanies would make a
    // wrong guess free, and five attempts has to mean five.
    const { service, prisma } = build(leg());

    expect(await refusalOf(service.consume(ORDER_ID, '9999'))).toMatchObject({
      code: ERROR_CODES.OTP_INVALID,
    });
    expect(prisma.delivery.update).toHaveBeenCalledWith({
      where: { id: 'delivery-1' },
      data: { verificationAttempts: { increment: 1 } },
    });
  });

  it('does not charge a guess against a code that had already expired', async () => {
    // The replacement code's budget belongs to the replacement. A driver who
    // waited too long must not arrive at a fresh code with four attempts left.
    const { service, prisma } = build(leg({ verificationExpiresAt: new Date(NOW.getTime() - 1) }));

    expect(await refusalOf(service.consume(ORDER_ID, '4071'))).toMatchObject({
      code: ERROR_CODES.OTP_EXPIRED,
    });
    expect(prisma.delivery.update).not.toHaveBeenCalled();
  });

  it('does not charge a guess once the budget is already gone', async () => {
    const { service, prisma } = build(leg({ verificationAttempts: DELIVERY_CODE_MAX_ATTEMPTS }));

    expect(await refusalOf(service.consume(ORDER_ID, '0000'))).toMatchObject({
      code: ERROR_CODES.OTP_TOO_MANY_ATTEMPTS,
    });
    expect(prisma.delivery.update).not.toHaveBeenCalled();
  });

  it('does not charge a guess when no code was ever issued', async () => {
    // Otherwise a driver could run the counter up before the customer's code
    // existed, and the first real code would arrive already dead.
    const { service, prisma } = build(leg({ verificationCode: null, verificationExpiresAt: null }));

    expect(await refusalOf(service.consume(ORDER_ID, '0000'))).toMatchObject({
      code: ERROR_CODES.OTP_INVALID,
    });
    expect(prisma.delivery.update).not.toHaveBeenCalled();
  });

  it('answers a missing delivery leg as an invalid code, not a missing order', async () => {
    // The order is not missing and the caller already proved it is theirs. This
    // is a pickup, or a delivery nobody has dispatched.
    const { service } = build(null);

    expect(await refusalOf(service.consume(ORDER_ID, '4071'))).toMatchObject({
      code: ERROR_CODES.OTP_INVALID,
    });
  });
});

/**
 * "Send them a new code."
 *
 * The driver's escape hatch for the doorstep that did not go to plan. It is also
 * the thing that would undo the attempt cap if it had no cooldown, which is why
 * most of these tests are about refusing.
 */
describe('reissuing a delivery code', () => {
  function arrived(verificationIssuedAt: Date | null) {
    return {
      id: ORDER_ID,
      orderNumber: 'JM-2026-000123',
      customerId: 'customer-1',
      status: 'arrived' as const,
      delivery: { verificationIssuedAt },
    };
  }

  it('issues one, tells the driver only when it dies, and nudges the customer', async () => {
    const { service, prisma, notifications } = build(leg());
    prisma.order.findFirst.mockResolvedValue(arrived(null));

    const issued = await service.reissue(driver, ORDER_ID);

    // The expiry and nothing else. The driver's app needs to know how long to
    // keep a keypad on screen; the one thing it must never learn is what to type.
    expect(issued).toEqual({
      orderId: ORDER_ID,
      expiresAt: new Date(NOW.getTime() + DELIVERY_CODE_TTL_MS).toISOString(),
    });
    expect(Object.keys(issued)).toEqual(['orderId', 'expiresAt']);
    expect(notifications.notify).toHaveBeenCalledWith('customer-1', expect.anything());
    // The push nudges them to open the app. It does not carry the code either.
    expect(JSON.stringify(notifications.notify.mock.calls)).not.toContain(
      prisma.delivery.updateMany.mock.calls[0]?.[0].data.verificationCode,
    );
  });

  it('resets the attempt counter with the code, so the budget is the code\u2019s', async () => {
    const { service, prisma } = build(leg({ verificationAttempts: 4 }));
    prisma.order.findFirst.mockResolvedValue(arrived(null));

    await service.reissue(driver, ORDER_ID);

    expect(prisma.delivery.updateMany).toHaveBeenCalledWith({
      where: { orderId: ORDER_ID },
      data: expect.objectContaining({ verificationAttempts: 0 }),
    });
  });

  it('refuses inside the cooldown, which is what makes four digits defensible', async () => {
    // Without this a driver has five guesses, then five more, then five more,
    // against a ten-thousand-wide space.
    const { service, prisma } = build(leg());
    prisma.order.findFirst.mockResolvedValue(
      arrived(new Date(NOW.getTime() - DELIVERY_CODE_RESEND_COOLDOWN_MS + 1_000)),
    );

    expect(await refusalOf(service.reissue(driver, ORDER_ID))).toMatchObject({
      code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
    });
    expect(prisma.delivery.updateMany).not.toHaveBeenCalled();
  });

  it('allows one once the cooldown has run out', async () => {
    const { service, prisma } = build(leg());
    prisma.order.findFirst.mockResolvedValue(
      arrived(new Date(NOW.getTime() - DELIVERY_CODE_RESEND_COOLDOWN_MS)),
    );

    await service.reissue(driver, ORDER_ID);

    expect(prisma.delivery.updateMany).toHaveBeenCalledOnce();
  });

  it('refuses before the driver has reported arriving', async () => {
    // A code is about one visit. A driver still driving has nothing for the
    // customer to be verifying, and a code minted now would be stale on arrival.
    const { service, prisma } = build(leg());
    prisma.order.findFirst.mockResolvedValue({ ...arrived(null), status: 'out_for_delivery' });

    expect(await refusalOf(service.reissue(driver, ORDER_ID))).toMatchObject({
      code: ERROR_CODES.ILLEGAL_STATUS_TRANSITION,
    });
    expect(prisma.delivery.updateMany).not.toHaveBeenCalled();
  });

  it('reads another driver\u2019s order as missing', async () => {
    // Scoped by the courier on the delivery, not by a courierId in the request.
    // Without that scope this endpoint mails a code to any customer whose order
    // id a driver can name.
    const { service, prisma } = build(leg());
    prisma.order.findFirst.mockResolvedValue(null);

    await expect(service.reissue(driver, ORDER_ID)).rejects.toBeInstanceOf(AppException);
    expect(prisma.order.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: ORDER_ID, delivery: { courierId: 'courier-1' } },
      }),
    );
  });
});

/**
 * The code the customer is allowed to read.
 *
 * Three conditions, all of them narrowing. The screen is already polling this
 * order every fifteen seconds, so "is there a code right now" is answered on
 * every poll and has to be answered the same way every time.
 */
describe('the code as the customer may read it', () => {
  it('is there while the driver is at the door', async () => {
    const { service } = build(leg());

    await expect(service.codeForCustomer({ id: ORDER_ID, status: 'arrived' })).resolves.toBe(
      '4071',
    );
  });

  it('is withheld while the order is still on the road', async () => {
    // A code on a moving order would train customers to read one out to whoever
    // asks, which is the habit the code exists to make unnecessary.
    const { service, prisma } = build(leg());

    await expect(
      service.codeForCustomer({ id: ORDER_ID, status: 'out_for_delivery' }),
    ).resolves.toBeNull();
    // Not even read. The status alone settles it.
    expect(prisma.delivery.findUnique).not.toHaveBeenCalled();
  });

  it('is withheld once the order is delivered', async () => {
    const { service } = build(leg());

    await expect(
      service.codeForCustomer({ id: ORDER_ID, status: 'delivered' }),
    ).resolves.toBeNull();
  });

  it('is withheld once it has expired, even with the driver still outside', async () => {
    const { service } = build(leg({ verificationExpiresAt: new Date(NOW.getTime() - 1) }));

    await expect(service.codeForCustomer({ id: ORDER_ID, status: 'arrived' })).resolves.toBeNull();
  });

  it('is null for a pickup order with no delivery leg', async () => {
    const { service } = build(null);

    await expect(service.codeForCustomer({ id: ORDER_ID, status: 'arrived' })).resolves.toBeNull();
  });
});

describe('minting a code', () => {
  it('is the agreed number of digits, zero-padded, every time', () => {
    // `String(randomInt(0, 10000))` is three characters one time in ten. A
    // keypad that only accepts four would reject a legitimate code, and the
    // customer would be reading out the right digits to no effect.
    for (let i = 0; i < 500; i += 1) {
      const code = newDeliveryCode(NOW).verificationCode;
      expect(code).toHaveLength(DELIVERY_CODE_LENGTH);
      expect(code).toMatch(/^\d+$/);
    }
  });

  it('dates the window from the moment it was asked for', () => {
    const issued = newDeliveryCode(NOW);

    expect(issued.verificationIssuedAt).toEqual(NOW);
    expect(issued.verificationExpiresAt).toEqual(new Date(NOW.getTime() + DELIVERY_CODE_TTL_MS));
  });

  it('clears the attempts, and that is the only place they are cleared', () => {
    // A correct answer does not reset them: a driver who got it right on the
    // fifth try has still had four wrong ones. The budget belongs to the code.
    expect(newDeliveryCode(NOW).verificationAttempts).toBe(0);
  });
});
