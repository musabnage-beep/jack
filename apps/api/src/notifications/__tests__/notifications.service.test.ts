import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { assignmentNotification } from '@jack/contracts';
import type { NotificationPayload } from '@jack/contracts';

import { NotificationsService } from '../notifications.service';
import type { PushProvider, PushResult } from '../providers/push-provider';
import type { PrismaService } from '../../common/prisma/prisma.service';

const USER = 'user-1';

function payload(): NotificationPayload {
  return assignmentNotification({
    orderId: 'order-1',
    orderNumber: 'JK-2026-0001',
    courierId: 'courier-1',
    branchName: 'فرع الملز',
    customerArea: 'حي النخيل',
    total: 18750,
    paymentMethod: 'cod',
  });
}

/** The error Postgres raises when the `dedupeKey` index refuses a second row. */
function uniqueViolation(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: '6.19.3',
  });
}

/**
 * Just enough Prisma to exercise the service.
 *
 * `notification.create` is backed by a real set of dedupe keys rather than a
 * canned rejection, so "the second call is refused" is a consequence of the
 * same uniqueness the database enforces rather than something the test asserts
 * into existence.
 */
function fakePrisma() {
  const keys = new Set<string>();
  const tokens: string[] = [];
  const created: Array<Record<string, unknown>> = [];
  const updated: Array<Record<string, unknown>> = [];
  const deletedTokens: string[][] = [];

  const create = vi.fn(({ data }: { data: Record<string, unknown> }) => {
    const key = data.dedupeKey as string | null;
    if (key !== null && keys.has(key)) return Promise.reject(uniqueViolation());
    if (key !== null) keys.add(key);
    created.push(data);
    return Promise.resolve({ id: `notification-${created.length}` });
  });

  const update = vi.fn((args: Record<string, unknown>) => {
    updated.push(args);
    return Promise.resolve({});
  });

  const updateMany = vi.fn(() => Promise.resolve({ count: 0 }));
  const findNotifications = vi.fn(() => Promise.resolve([]));

  const findDevices = vi.fn(() => Promise.resolve(tokens.map((token) => ({ token }))));

  const deleteMany = vi.fn((args: { where: { token?: { in?: string[] } } }) => {
    const removed = args.where.token?.in ?? [];
    deletedTokens.push(removed);
    // Spliced in place rather than reassigned, so the array the test holds is
    // the array the fake mutates.
    const survivors = tokens.filter((token) => !removed.includes(token));
    tokens.splice(0, tokens.length, ...survivors);
    return Promise.resolve({ count: removed.length });
  });

  const upsert = vi.fn(() => Promise.resolve({}));

  const prisma = {
    notification: { create, update, updateMany, findMany: findNotifications },
    deviceToken: { findMany: findDevices, deleteMany, upsert },
  } as unknown as PrismaService;

  return {
    prisma,
    tokens,
    created,
    updated,
    deletedTokens,
    create,
    updateMany,
    deleteMany,
    upsert,
  };
}

function fakePush(result: Partial<PushResult> = {}) {
  const send = vi.fn((tokens: readonly string[]) =>
    Promise.resolve<PushResult>({
      delivered: result.delivered ?? tokens.length,
      staleTokens: result.staleTokens ?? [],
    }),
  );
  return { name: 'fake', send } satisfies PushProvider;
}

describe('sending a notification twice', () => {
  let db: ReturnType<typeof fakePrisma>;
  let push: ReturnType<typeof fakePush>;
  let service: NotificationsService;

  beforeEach(() => {
    db = fakePrisma();
    db.tokens.push('token-a');
    push = fakePush();
    service = new NotificationsService(db.prisma, push);
  });

  it('notifies on the first call', async () => {
    await expect(service.notify(USER, payload())).resolves.toBe(true);
    expect(push.send).toHaveBeenCalledTimes(1);
  });

  it('sends nothing on the second, and says so', async () => {
    // Two API instances handling the same retried assignment both attempt the
    // insert; Postgres refuses one, and that instance reads its own P2002 as
    // "somebody already told them".
    await service.notify(USER, payload());
    await expect(service.notify(USER, payload())).resolves.toBe(false);

    expect(push.send).toHaveBeenCalledTimes(1);
    expect(db.created).toHaveLength(1);
  });

  it('suppresses the duplicate even when both calls race', async () => {
    const [first, second] = await Promise.all([
      service.notify(USER, payload()),
      service.notify(USER, payload()),
    ]);

    expect([first, second].filter(Boolean)).toHaveLength(1);
    expect(push.send).toHaveBeenCalledTimes(1);
  });

  it('still notifies a different driver about the same order', async () => {
    // Suppressing this would be the bug: handing an order to somebody else is a
    // genuinely new event and the new driver has heard nothing.
    await service.notify(USER, payload());

    const handedOver = assignmentNotification({
      orderId: 'order-1',
      orderNumber: 'JK-2026-0001',
      courierId: 'courier-2',
      branchName: 'فرع الملز',
      customerArea: 'حي النخيل',
      total: 18750,
      paymentMethod: 'cod',
      isReassignment: true,
    });

    await expect(service.notify('user-2', handedOver)).resolves.toBe(true);
    expect(push.send).toHaveBeenCalledTimes(2);
  });

  it('rethrows a failure that is not a duplicate', async () => {
    // A lost connection is not "somebody already told them", and swallowing it
    // would report a notification that was never recorded.
    const broken = fakePrisma();
    broken.create.mockRejectedValueOnce(new Error('connection lost'));

    const failing = new NotificationsService(broken.prisma, push);

    await expect(failing.notify(USER, payload())).rejects.toThrow('connection lost');
  });
});

describe('delivering to the handsets', () => {
  it('stamps sentAt once a device actually took it', async () => {
    const db = fakePrisma();
    db.tokens.push('token-a');
    const service = new NotificationsService(db.prisma, fakePush());

    await service.notify(USER, payload());

    expect(db.updated).toHaveLength(1);
  });

  it('leaves sentAt null when nothing was delivered', async () => {
    // The row is the durable fact and stays either way; claiming it was sent
    // when no handset took it would make the column a lie.
    const db = fakePrisma();
    db.tokens.push('token-a');
    const service = new NotificationsService(db.prisma, fakePush({ delivered: 0 }));

    await service.notify(USER, payload());

    expect(db.updated).toHaveLength(0);
  });

  it('records the notification for a user with no devices at all', async () => {
    // A driver who has never opened the app still has the order in their list.
    const db = fakePrisma();
    const push = fakePush();
    const service = new NotificationsService(db.prisma, push);

    await expect(service.notify(USER, payload())).resolves.toBe(true);
    expect(push.send).not.toHaveBeenCalled();
    expect(db.created).toHaveLength(1);
  });

  it('prunes only the tokens the provider called permanently dead', async () => {
    const db = fakePrisma();
    db.tokens.push('live', 'dead');
    const service = new NotificationsService(
      db.prisma,
      fakePush({ delivered: 1, staleTokens: ['dead'] }),
    );

    await service.notify(USER, payload());

    expect(db.deletedTokens).toEqual([['dead']]);
    expect(db.tokens).toEqual(['live']);
  });

  it('never throws at the caller, who is a committed transaction', async () => {
    // The assignment already happened. A provider outage costs a buzz, and
    // there is nothing the caller could do about it anyway.
    const db = fakePrisma();
    db.tokens.push('token-a');
    const exploding = {
      name: 'exploding',
      send: vi.fn(() => Promise.reject(new Error('FCM unreachable'))),
    } satisfies PushProvider;

    const service = new NotificationsService(db.prisma, exploding);

    await expect(service.notify(USER, payload())).resolves.toBe(true);
    expect(db.created).toHaveLength(1);
  });
});

describe('registering a handset', () => {
  it('moves a shared device to whoever signed in last', async () => {
    // A shop-floor tablet a second driver signs into must stop receiving the
    // first driver's orders, so the upsert is on the token, not the pair.
    const db = fakePrisma();
    const service = new NotificationsService(db.prisma, fakePush());

    await service.registerDevice(USER, { token: 'shared', platform: 'android', locale: 'ar' });

    expect(db.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { token: 'shared' } }));
  });

  it('only ever drops a token the caller owns', async () => {
    // A token string is effectively known to whoever holds the handset. Without
    // the user scope, knowing one would be enough to silence someone's phone.
    const db = fakePrisma();
    const service = new NotificationsService(db.prisma, fakePush());

    await service.unregisterDevice(USER, 'someone-elses-token');

    expect(db.deleteMany).toHaveBeenCalledWith({
      where: { userId: USER, token: 'someone-elses-token' },
    });
  });
});

describe('reading a notification', () => {
  it('marks read through updateMany, so another user is matched by nothing', async () => {
    const db = fakePrisma();
    const service = new NotificationsService(db.prisma, fakePush());

    await service.markRead(USER, 'notification-9');

    expect(db.updateMany).toHaveBeenCalledWith({
      where: { id: 'notification-9', userId: USER, readAt: null },
      data: { readAt: expect.any(Date) },
    });
  });
});
