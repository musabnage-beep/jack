import { ERROR_CODES } from '@jack/contracts';
import { describe, expect, it, vi } from 'vitest';

import { AppException } from '../../common/errors/app.exception';
import { AuthService } from '../auth.service';
import type { OtpService } from '../otp.service';
import type { PrismaService } from '../../common/prisma/prisma.service';
import type { TokenService } from '../token.service';

const USER = '44444444-4444-4444-8444-444444444444';

type Seed = {
  role?: string;
  email?: string | null;
  deletedAt?: Date | null;
  openOrders?: number;
};

/**
 * Enough Prisma to exercise `deleteOwnAccount`, with the two things that matter
 * made real rather than asserted on.
 *
 * `order.count` honours its own `where`, so "an undelivered order blocks this"
 * is a consequence of the status list the service passes and not of the fake
 * agreeing with it - a fake that returned a fixed number would pass whatever
 * statuses were named, including an empty list.
 *
 * `$transaction` runs the callback against the same object it hands out, so the
 * writes inside it land on these same recorders. Nothing here simulates a
 * rollback: that it is one transaction is a database guarantee, and the test
 * that would prove it needs a database.
 */
function fakePrisma(seed: Seed = {}) {
  const user = {
    id: USER,
    role: seed.role ?? 'customer',
    email: seed.email === undefined ? 'customer@example.com' : seed.email,
    deletedAt: seed.deletedAt ?? null,
  };

  const orders = Array.from({ length: seed.openOrders ?? 0 }, () => ({
    customerId: USER,
    status: 'out_for_delivery',
  })).concat([
    // Always present, and always ignored by a correct `where`: the account being
    // closed has a history, and a service that counted every order would refuse
    // every customer who ever bought anything.
    { customerId: USER, status: 'delivered' },
    { customerId: USER, status: 'cancelled' },
  ]);

  const calls = {
    userUpdate: vi.fn(),
    sessionUpdateMany: vi.fn(),
    deviceTokenDeleteMany: vi.fn(),
    addressUpdateMany: vi.fn(),
  };

  const client = {
    user: {
      findFirst: vi.fn(({ where }: { where: { deletedAt: null | Date } }) =>
        Promise.resolve(user.deletedAt === where.deletedAt ? user : null),
      ),
      update: calls.userUpdate.mockResolvedValue(user),
    },
    order: {
      count: vi.fn(({ where }: { where: { status: { notIn: string[] } } }) =>
        Promise.resolve(orders.filter((row) => !where.status.notIn.includes(row.status)).length),
      ),
    },
    session: { updateMany: calls.sessionUpdateMany.mockResolvedValue({ count: 2 }) },
    deviceToken: { deleteMany: calls.deviceTokenDeleteMany.mockResolvedValue({ count: 1 }) },
    address: { updateMany: calls.addressUpdateMany.mockResolvedValue({ count: 3 }) },
  };

  return {
    calls,
    prisma: {
      ...client,
      $transaction: (fn: (tx: typeof client) => Promise<unknown>) => fn(client),
    } as unknown as PrismaService,
  };
}

function serviceFor(seed: Seed = {}) {
  const { prisma, calls } = fakePrisma(seed);
  return {
    calls,
    service: new AuthService(prisma, {} as TokenService, {} as OtpService),
  };
}

describe('AuthService.deleteOwnAccount', () => {
  it('releases the phone so the same person can sign up again', async () => {
    const { service, calls } = serviceFor();

    await service.deleteOwnAccount(USER);

    const data = calls.userUpdate.mock.calls[0]?.[0].data as Record<string, unknown>;
    // The column is unique platform-wide. Left in place it would hold the number
    // hostage, and the person would be locked out of their own phone number.
    expect(data.phone).toBeNull();
    expect(data.deletedAt).toBeInstanceOf(Date);
    expect(data.status).toBe('deleted');
    expect(data.fullName).not.toContain('customer');
  });

  it('replaces an email with an address that can never be delivered to', async () => {
    const { service, calls } = serviceFor({ email: 'customer@example.com' });

    await service.deleteOwnAccount(USER);

    const data = calls.userUpdate.mock.calls[0]?.[0].data as { email: string };
    expect(data.email).not.toContain('customer@example.com');
    // RFC 2606 reserves `.invalid`, so this can never collide with a real inbox
    // nor be mistaken for one by anything that later tries to mail it.
    expect(data.email.endsWith('.invalid')).toBe(true);
  });

  it('leaves the email null when there never was one', async () => {
    const { service, calls } = serviceFor({ email: null });

    await service.deleteOwnAccount(USER);

    const data = calls.userUpdate.mock.calls[0]?.[0].data as { email: string | null };
    expect(data.email).toBeNull();
  });

  it('signs out every handset and stops every push', async () => {
    const { service, calls } = serviceFor();

    await service.deleteOwnAccount(USER);

    expect(calls.sessionUpdateMany).toHaveBeenCalledWith({
      where: { userId: USER, revokedAt: null },
      data: { revokedAt: expect.any(Date), revokedReason: 'account_deleted' },
    });
    // Hard deleted, unlike everything else here: a push token addresses a
    // handset and records nothing that happened.
    expect(calls.deviceTokenDeleteMany).toHaveBeenCalledWith({ where: { userId: USER } });
    expect(calls.addressUpdateMany).toHaveBeenCalledWith({
      where: { userId: USER, deletedAt: null },
      data: { deletedAt: expect.any(Date) },
    });
  });

  it('refuses while an order is still out for delivery', async () => {
    const { service, calls } = serviceFor({ openOrders: 1 });

    await expect(service.deleteOwnAccount(USER)).rejects.toMatchObject({
      code: ERROR_CODES.ACCOUNT_HAS_OPEN_ORDERS,
    });
    // Nothing partial: the phone is still reachable for the driver at the door.
    expect(calls.userUpdate).not.toHaveBeenCalled();
    expect(calls.sessionUpdateMany).not.toHaveBeenCalled();
  });

  it('does not count a delivered or cancelled order as open', async () => {
    // The seed always carries one of each, so this passing is the proof that
    // `notIn` names both terminal statuses.
    const { service } = serviceFor({ openOrders: 0 });

    await expect(service.deleteOwnAccount(USER)).resolves.toBeUndefined();
  });

  it('refuses a driver, whose account is the branch record of an employment', async () => {
    const { service, calls } = serviceFor({ role: 'driver' });

    await expect(service.deleteOwnAccount(USER)).rejects.toMatchObject({
      code: ERROR_CODES.SELF_DELETION_NOT_AVAILABLE,
    });
    expect(calls.userUpdate).not.toHaveBeenCalled();
  });

  it('refuses an employee for the same reason', async () => {
    const { service } = serviceFor({ role: 'employee' });

    await expect(service.deleteOwnAccount(USER)).rejects.toMatchObject({
      code: ERROR_CODES.SELF_DELETION_NOT_AVAILABLE,
    });
  });

  it('is idempotent in the only way it can be - a second call finds nothing', async () => {
    const { service } = serviceFor({ deletedAt: new Date('2026-01-01T00:00:00.000Z') });

    // 404 rather than 204: the token that reached here was already revoked, so
    // this is only reachable by replaying one, and a replay is not a deletion.
    await expect(service.deleteOwnAccount(USER)).rejects.toBeInstanceOf(AppException);
  });
});
