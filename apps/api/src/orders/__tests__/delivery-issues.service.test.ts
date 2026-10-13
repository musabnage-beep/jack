import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DeliveryIssuesService } from '../delivery-issues.service';
import type { NotificationsService } from '../../notifications/notifications.service';
import type { PrismaService } from '../../common/prisma/prisma.service';
import type { RequestDriver, RequestUser } from '../../auth/auth.types';

const BRANCH = '11111111-1111-4111-8111-111111111111';
const OTHER_BRANCH = '22222222-2222-4222-8222-222222222222';
const ORDER = '33333333-3333-4333-8333-333333333333';

const DRIVER: RequestDriver = { id: 'courier-1', branchId: BRANCH, availability: 'online' };

function employee(branchId = BRANCH): RequestUser {
  return { id: 'user-emp', role: 'employee', branchId, driver: null, sessionId: 'session-1' };
}

function admin(): RequestUser {
  return { id: 'user-admin', role: 'admin', branchId: null, driver: null, sessionId: 'session-2' };
}

/** The error Postgres raises when the `openKey` index refuses a second row. */
function uniqueViolation(): Error & { code: string } {
  return Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
}

type Row = {
  id: string;
  orderId: string;
  courierId: string;
  branchId: string;
  type: string;
  note: string | null;
  status: string;
  openKey: string | null;
  resolution: string | null;
  acknowledgedAt: Date | null;
  resolvedAt: Date | null;
  handledById: string | null;
  createdAt: Date;
  order: { orderNumber: string };
  courier: { name: string };
  handledBy: { fullName: string } | null;
};

/**
 * Enough Prisma to exercise the service, with the `openKey` index real.
 *
 * `deliveryIssue.create` rejects on a duplicate non-null `openKey` rather than
 * being told to by the test, so "the second tap returns the first row" is a
 * consequence of the same uniqueness the database enforces. The same goes for
 * `updateMany`, which honours its own `where` - the status guard inside it is
 * the thing that stops two dispatchers both answering, and a fake that ignored
 * the clause would make that test pass for no reason.
 */
function fakePrisma(seed: Partial<Row>[] = []) {
  const rows: Row[] = seed.map((partial, index) => ({
    id: `issue-${index + 1}`,
    orderId: ORDER,
    courierId: DRIVER.id,
    branchId: BRANCH,
    type: 'customer_unreachable',
    note: null,
    status: 'open',
    openKey: `${ORDER}:${DRIVER.id}:customer_unreachable`,
    resolution: null,
    acknowledgedAt: null,
    resolvedAt: null,
    handledById: null,
    createdAt: new Date(`2026-03-0${index + 1}T10:00:00.000Z`),
    order: { orderNumber: 'JK-2026-0001' },
    courier: { name: 'سعد' },
    handledBy: null,
    ...partial,
  }));

  const order = { id: ORDER, branchId: BRANCH };
  let orderIsThisDrivers = true;

  const matches = (row: Row, where: Record<string, unknown>): boolean =>
    Object.entries(where).every(([key, value]) => {
      const actual = (row as unknown as Record<string, unknown>)[key];
      if (value !== null && typeof value === 'object' && 'in' in value) {
        return (value as { in: unknown[] }).in.includes(actual);
      }
      return actual === value;
    });

  const create = vi.fn(({ data }: { data: Record<string, unknown> }) => {
    const openKey = data.openKey as string | null;
    if (openKey !== null && rows.some((row) => row.openKey === openKey)) {
      return Promise.reject(uniqueViolation());
    }
    // What the database would fill in, under whatever the service actually
    // wrote - so a test reads only the columns it cares about.
    const defaults = {
      id: `issue-${rows.length + 1}`,
      status: 'open',
      note: null,
      resolution: null,
      acknowledgedAt: null,
      resolvedAt: null,
      handledById: null,
      createdAt: new Date('2026-03-09T10:00:00.000Z'),
      order: { orderNumber: 'JK-2026-0001' },
      courier: { name: 'سعد' },
      handledBy: null,
    };
    const row = { ...defaults, ...data } as unknown as Row;
    rows.push(row);
    return Promise.resolve(row);
  });

  const updateMany = vi.fn(
    ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      const hit = rows.filter((row) => matches(row, where));
      for (const row of hit) Object.assign(row, data);
      return Promise.resolve({ count: hit.length });
    },
  );

  const findUnique = vi.fn(({ where }: { where: Record<string, unknown> }) =>
    Promise.resolve(rows.find((row) => matches(row, where)) ?? null),
  );

  const findUniqueOrThrow = vi.fn(({ where }: { where: Record<string, unknown> }) => {
    const row = rows.find((candidate) => matches(candidate, where));
    if (row === undefined) return Promise.reject(new Error('not found'));
    return Promise.resolve(row);
  });

  const findMany = vi.fn(({ where }: { where: Record<string, unknown> }) =>
    Promise.resolve(
      rows
        .filter((row) => matches(row, where))
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()),
    ),
  );

  const count = vi.fn(({ where }: { where: Record<string, unknown> }) =>
    Promise.resolve(rows.filter((row) => matches(row, where)).length),
  );

  const prisma = {
    order: {
      findFirst: vi.fn(() => Promise.resolve(orderIsThisDrivers ? order : null)),
    },
    courier: {
      findUnique: vi.fn(() => Promise.resolve({ userId: 'user-driver' })),
    },
    deliveryIssue: { create, updateMany, findUnique, findUniqueOrThrow, findMany, count },
  } as unknown as PrismaService;

  return {
    prisma,
    rows,
    create,
    updateMany,
    findMany,
    detachOrder: (): void => {
      orderIsThisDrivers = false;
    },
  };
}

function fakeNotifications() {
  const notify = vi.fn(() => Promise.resolve(true));
  return { service: { notify } as unknown as NotificationsService, notify };
}

const QUERY = { page: 1, limit: 20 } as const;

describe('a driver reporting a problem', () => {
  let db: ReturnType<typeof fakePrisma>;
  let push: ReturnType<typeof fakeNotifications>;
  let service: DeliveryIssuesService;

  beforeEach(() => {
    db = fakePrisma();
    push = fakeNotifications();
    service = new DeliveryIssuesService(db.prisma, push.service);
  });

  it('records the report', async () => {
    const issue = await service.report(DRIVER, ORDER, { type: 'customer_unreachable' });

    expect(issue.type).toBe('customer_unreachable');
    expect(issue.status).toBe('open');
    expect(issue.orderNumber).toBe('JK-2026-0001');
  });

  it('leaves the order alone', async () => {
    // The whole feature. A report is a sentence on a dispatch screen; whether
    // the delivery goes ahead is a decision a human makes afterwards.
    await service.report(DRIVER, ORDER, { type: 'delivery_attempt_failed' });

    expect(db.prisma.order).not.toHaveProperty('update');
    expect(db.prisma.order).not.toHaveProperty('updateMany');
  });

  it('files it against the order’s branch, not the driver’s', async () => {
    // They differ only when a courier record moved or an order predates a
    // transfer, and the report belongs to whoever has to deal with the order.
    const moved: RequestDriver = { ...DRIVER, branchId: OTHER_BRANCH };

    const issue = await service.report(moved, ORDER, { type: 'store_delayed' });

    expect(issue.branchId).toBe(BRANCH);
  });

  it('answers a second identical tap with the first report', async () => {
    // A dead spot outside a tower block, and a driver who tapped again. They
    // did nothing wrong, and a red banner would send them looking for staff.
    const first = await service.report(DRIVER, ORDER, { type: 'wrong_address' });
    const second = await service.report(DRIVER, ORDER, { type: 'wrong_address' });

    expect(second.id).toBe(first.id);
    expect(db.rows).toHaveLength(1);
  });

  it('suppresses the duplicate even when both taps race', async () => {
    const both = await Promise.all([
      service.report(DRIVER, ORDER, { type: 'wrong_address' }),
      service.report(DRIVER, ORDER, { type: 'wrong_address' }),
    ]);

    expect(both[0].id).toBe(both[1].id);
    expect(db.rows).toHaveLength(1);
  });

  it('still accepts a second report of a different kind', async () => {
    // "العميل لا يرد" and "العنوان غير صحيح" on the same doorstep are two
    // facts, and the second one is what tells the branch to phone the customer.
    await service.report(DRIVER, ORDER, { type: 'customer_unreachable' });
    await service.report(DRIVER, ORDER, { type: 'wrong_address' });

    expect(db.rows).toHaveLength(2);
  });

  it('accepts the same report again once the branch has closed the first', async () => {
    // `openKey` is nulled on resolve, and Postgres permits any number of nulls
    // in a unique index. The same address can be wrong twice in a week.
    await service.report(DRIVER, ORDER, { type: 'wrong_address' });
    await service.act(employee(), 'issue-1', { status: 'resolved', resolution: 'تم التأكيد' });

    await service.report(DRIVER, ORDER, { type: 'wrong_address' });

    expect(db.rows).toHaveLength(2);
  });

  it('answers 404 for an order that is not this driver’s', async () => {
    // Not 403: that would confirm the id names a real delivery, and an id is
    // the only thing somebody guessing has.
    db.detachOrder();

    await expect(service.report(DRIVER, ORDER, { type: 'other', note: 'test' })).rejects.toThrow(
      /not found/i,
    );
  });

  it('notifies nobody when a report is filed', async () => {
    // The branch is looking at a screen. A push here would buzz the driver's
    // own phone about their own tap.
    await service.report(DRIVER, ORDER, { type: 'order_problem' });

    expect(push.notify).not.toHaveBeenCalled();
  });
});

describe('a driver reading their own reports', () => {
  it('is filtered on the session’s courier record, not the query', async () => {
    const db = fakePrisma([{}]);
    const service = new DeliveryIssuesService(db.prisma, fakeNotifications().service);

    await service.listForDriver(DRIVER, { ...QUERY, courierId: 'courier-999' });

    expect(db.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ courierId: DRIVER.id }) }),
    );
  });

  it('cannot widen itself to another branch', async () => {
    const db = fakePrisma([{}]);
    const service = new DeliveryIssuesService(db.prisma, fakeNotifications().service);

    await service.listForDriver(DRIVER, { ...QUERY, branchId: OTHER_BRANCH });

    const where = db.findMany.mock.calls[0]?.[0].where as Record<string, unknown>;
    expect(where).not.toHaveProperty('branchId');
  });
});

describe('an employee reading the queue', () => {
  it('is pinned to their own branch', async () => {
    const db = fakePrisma([{}]);
    const service = new DeliveryIssuesService(db.prisma, fakeNotifications().service);

    await service.listForStaff(employee(), QUERY);

    expect(db.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ branchId: BRANCH }) }),
    );
  });

  it('is held to their own branch when they ask for another', async () => {
    // The scope is merged last. The order of those two spreads in the service
    // is a security property, which is why it is asserted here.
    const db = fakePrisma([{}]);
    const service = new DeliveryIssuesService(db.prisma, fakeNotifications().service);

    await service.listForStaff(employee(), { ...QUERY, branchId: OTHER_BRANCH });

    expect(db.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ branchId: BRANCH }) }),
    );
  });

  it('sees the driver’s name and the order number without a second lookup', async () => {
    const db = fakePrisma([{}]);
    const service = new DeliveryIssuesService(db.prisma, fakeNotifications().service);

    const page = await service.listForStaff(employee(), QUERY);

    expect(page.items[0]?.courierName).toBe('سعد');
    expect(page.items[0]?.orderNumber).toBe('JK-2026-0001');
  });

  it('gets the oldest report first', async () => {
    // A queue of people waiting, not a history. Newest-first starves the bottom
    // of the list, and the bottom of this list is the driver who has been
    // standing still longest.
    const db = fakePrisma([
      { createdAt: new Date('2026-03-01T09:00:00.000Z') },
      { createdAt: new Date('2026-03-01T08:00:00.000Z'), openKey: 'other-key' },
    ]);
    const service = new DeliveryIssuesService(db.prisma, fakeNotifications().service);

    const page = await service.listForStaff(employee(), QUERY);

    expect(page.items.map((item) => item.createdAt)).toEqual([
      '2026-03-01T08:00:00.000Z',
      '2026-03-01T09:00:00.000Z',
    ]);
  });

  it('shows an admin every branch', async () => {
    const db = fakePrisma([{}]);
    const service = new DeliveryIssuesService(db.prisma, fakeNotifications().service);

    await service.listForStaff(admin(), QUERY);

    const where = db.findMany.mock.calls[0]?.[0].where as Record<string, unknown>;
    expect(where).not.toHaveProperty('branchId');
  });
});

describe('an employee answering a report', () => {
  let db: ReturnType<typeof fakePrisma>;
  let push: ReturnType<typeof fakeNotifications>;
  let service: DeliveryIssuesService;

  beforeEach(() => {
    db = fakePrisma([{}]);
    push = fakeNotifications();
    service = new DeliveryIssuesService(db.prisma, push.service);
  });

  it('acknowledges it and tells the driver', async () => {
    // The point of `acknowledged`: without this message a driver waiting at a
    // wrong address cannot tell "nobody looked" from "someone is on the phone".
    const issue = await service.act(employee(), 'issue-1', { status: 'acknowledged' });

    expect(issue.status).toBe('acknowledged');
    expect(push.notify).toHaveBeenCalledTimes(1);
  });

  it('resolves it with the words that reach the driver', async () => {
    await service.act(employee(), 'issue-1', {
      status: 'resolved',
      resolution: 'تحدثنا مع العميل، سلّم الطلب للجار',
    });

    expect(push.notify).toHaveBeenCalledWith(
      'user-driver',
      expect.objectContaining({
        bodyAr: expect.stringContaining('تحدثنا مع العميل'),
      }),
    );
  });

  it('frees the dedupe key, so the same problem can be reported again', async () => {
    await service.act(employee(), 'issue-1', { status: 'resolved', resolution: 'تم' });

    expect(db.rows[0]?.openKey).toBeNull();
  });

  it('stamps acknowledgedAt on a report closed in one step', async () => {
    // Leaving it null would make a report answered immediately look like one
    // nobody read, which is the opposite of what happened.
    await service.act(employee(), 'issue-1', { status: 'resolved', resolution: 'تم' });

    expect(db.rows[0]?.acknowledgedAt).not.toBeNull();
  });

  it('refuses the second employee rather than overwriting the first', async () => {
    // The first employee's words are the record. A second write would replace
    // them with no trace that they existed.
    await service.act(employee(), 'issue-1', { status: 'resolved', resolution: 'أول رد' });

    await expect(
      service.act(employee(), 'issue-1', { status: 'resolved', resolution: 'ثاني رد' }),
    ).rejects.toThrow(/answered this report/i);

    expect(db.rows[0]?.resolution).toBe('أول رد');
  });

  it('refuses a second acknowledge', async () => {
    await service.act(employee(), 'issue-1', { status: 'acknowledged' });

    await expect(service.act(employee(), 'issue-1', { status: 'acknowledged' })).rejects.toThrow(
      /already been picked up/i,
    );
  });

  it('refuses an employee from another branch', async () => {
    await expect(
      service.act(employee(OTHER_BRANCH), 'issue-1', { status: 'acknowledged' }),
    ).rejects.toThrow();

    expect(db.rows[0]?.status).toBe('open');
  });

  it('answers 404 for a report that does not exist', async () => {
    await expect(service.act(employee(), 'issue-404', { status: 'acknowledged' })).rejects.toThrow(
      /not found/i,
    );
  });

  it('leaves the order where it was', async () => {
    // An employee who decides the delivery cannot happen cancels the order
    // through its own route, with that route's reason and audit trail.
    await service.act(employee(), 'issue-1', {
      status: 'resolved',
      resolution: 'العميل سيستلم من الفرع',
    });

    expect(db.prisma.order).not.toHaveProperty('update');
    expect(db.prisma.order).not.toHaveProperty('updateMany');
  });

  it('still answers when the reporter has no account to notify', async () => {
    // An external courier reported it by phone to the employee who is now
    // closing it. There is nobody to buzz, and that is not an error.
    const external = fakePrisma([{}]);
    (external.prisma.courier.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue({
      userId: null,
    });
    const quiet = fakeNotifications();
    const detached = new DeliveryIssuesService(external.prisma, quiet.service);

    const issue = await detached.act(employee(), 'issue-1', { status: 'acknowledged' });

    expect(issue.status).toBe('acknowledged');
    expect(quiet.notify).not.toHaveBeenCalled();
  });
});
