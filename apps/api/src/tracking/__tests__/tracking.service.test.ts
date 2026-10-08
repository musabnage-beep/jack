import { WS_EVENTS } from '@jack/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocationFixInput } from '@jack/contracts';

import { RoutingService } from '../../routing/routing.service';
import { TrackingService } from '../tracking.service';
import type { OrderAudienceService } from '../../realtime/order-audience.service';
import type { PrismaService } from '../../common/prisma/prisma.service';
import type { ProviderRouteResult } from '../../routing/route-provider';
import type { RealtimeService } from '../../realtime/realtime.service';
import type { RequestDriver, RequestUser } from '../../auth/auth.types';

const ORDER_ID = '11111111-1111-4111-8111-111111111111';
const DELIVERY_ID = '22222222-2222-4222-8222-222222222222';

const driver = { id: 'courier-1', branchId: 'branch-1' } as RequestDriver;
const customer = { id: 'user-1', role: 'customer', branchId: null } as RequestUser;

/** Riyadh, near enough. The numbers only have to be real and distinguishable. */
function fix(overrides: Partial<LocationFixInput> & { recordedAt: string }): LocationFixInput {
  return { latitude: 24.7136, longitude: 46.6753, ...overrides };
}

/**
 * Fixed instants would drift out of the freshness window as the calendar moves,
 * and a suite that starts failing on a date nobody chose teaches the team to
 * ignore it. Everything here is anchored a few minutes back from the run's own
 * clock instead: comfortably inside the window, comfortably out of the future.
 */
const ANCHOR = Date.now() - 5 * 60_000;

/** An instant `secondsAfterAnchor` past the anchor, as the wire would carry it. */
function at(secondsAfterAnchor: number): string {
  return new Date(ANCHOR + secondsAfterAnchor * 1_000).toISOString();
}

function build(options?: {
  status?: string;
  courierId?: string | null;
  lastLocationAt?: Date | null;
  /** How many rows `createMany` claims to have written. */
  written?: number;
  /** Whether the conditional last-known update matched a row. */
  advanced?: boolean;
  order?: unknown;
  /** What the route provider answers. Defaults to a priced journey. */
  route?: ProviderRouteResult;
}) {
  const {
    status = 'out_for_delivery',
    courierId = driver.id,
    lastLocationAt = null,
    written = 1,
    advanced = true,
  } = options ?? {};

  const prisma = {
    order: {
      findUnique: vi
        .fn()
        .mockResolvedValue(
          options && 'order' in options
            ? options.order
            : { status, delivery: { id: DELIVERY_ID, courierId, lastLocationAt } },
        ),
    },
    delivery: {
      findUnique: vi.fn().mockResolvedValue({ courier: { name: 'محمد' } }),
      updateMany: vi.fn().mockResolvedValue({ count: advanced ? 1 : 0 }),
    },
    deliveryLocation: {
      createMany: vi.fn().mockResolvedValue({ count: written }),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
  };

  const realtime = {
    toOrderWatchers: vi.fn(),
    closeOrderRoom: vi.fn(),
  };

  const audience = { mayWatch: vi.fn().mockResolvedValue(true) };

  // The real RoutingService over a fake provider, rather than a mock of the
  // service. Its validation, throttling and cache eviction are the parts of
  // routing that tracking's behaviour actually depends on, so stubbing them out
  // would leave the interesting half of this feature untested.
  const provider = {
    name: 'fake',
    route: vi.fn().mockResolvedValue(options?.route ?? pricedRoute()),
  };
  const routing = new RoutingService(provider);

  const service = new TrackingService(
    prisma as unknown as PrismaService,
    realtime as unknown as RealtimeService,
    audience as unknown as OrderAudienceService,
    routing,
  );

  return { service, prisma, realtime, audience, routing, provider };
}

/** A journey Google might have priced: ten minutes, four kilometres. */
function pricedRoute(): ProviderRouteResult {
  return {
    available: true,
    route: {
      distanceMeters: 4_000,
      durationSeconds: 600,
      points: [
        { latitude: 24.7136, longitude: 46.6753 },
        { latitude: 24.72, longitude: 46.68 },
      ],
      computedAt: new Date().toISOString(),
      originRecordedAt: new Date().toISOString(),
    },
  };
}

/**
 * The window is a whitelist, not "anything that is not finished". That
 * distinction is the whole privacy guarantee: a driver reports where they are
 * while they are carrying somebody's order to a door, and at no other time.
 */
describe('the tracking window', () => {
  it('takes fixes while the order is out for delivery', async () => {
    const { service, prisma } = build({ status: 'out_for_delivery' });

    const result = await service.report(driver, ORDER_ID, {
      fixes: [fix({ recordedAt: new Date().toISOString() })],
    });

    expect(result.trackingActive).toBe(true);
    expect(prisma.deliveryLocation.createMany).toHaveBeenCalledOnce();
  });

  it('still takes them once the driver has arrived at the door', async () => {
    // Dropping the map at `arrived` would blank it exactly when someone waiting
    // at a door most wants it.
    const { service } = build({ status: 'arrived' });

    const result = await service.report(driver, ORDER_ID, {
      fixes: [fix({ recordedAt: new Date().toISOString() })],
    });

    expect(result.trackingActive).toBe(true);
  });

  it.each(['delivered', 'cancelled', 'delivery_failed', 'picked_up', 'courier_assigned'])(
    'writes nothing once the order is %s',
    async (status) => {
      const { service, prisma, realtime } = build({ status });

      const result = await service.report(driver, ORDER_ID, {
        fixes: [fix({ recordedAt: new Date().toISOString() })],
      });

      expect(result).toEqual({ accepted: 0, discarded: 1, trackingActive: false });
      expect(prisma.deliveryLocation.createMany).not.toHaveBeenCalled();
      expect(realtime.toOrderWatchers).not.toHaveBeenCalled();
    },
  );

  it('answers rather than refusing, so the app knows to switch the GPS off', async () => {
    // A 409 here would be a transport error, and the app is built to retry
    // those. `trackingActive: false` is an instruction it can act on.
    const { service } = build({ status: 'delivered' });

    await expect(
      service.report(driver, ORDER_ID, {
        fixes: [fix({ recordedAt: new Date().toISOString() })],
      }),
    ).resolves.toMatchObject({ trackingActive: false });
  });
});

/**
 * Which driver is posting comes from the session and from nowhere else. These
 * cover the other half: which *order* they are allowed to post against.
 */
describe("a position is only ever the driver's own", () => {
  it('refuses an order carried by somebody else', async () => {
    const { service, prisma } = build({ courierId: 'courier-2' });

    await expect(
      service.report(driver, ORDER_ID, {
        fixes: [fix({ recordedAt: new Date().toISOString() })],
      }),
    ).rejects.toMatchObject({ status: 404 });

    expect(prisma.deliveryLocation.createMany).not.toHaveBeenCalled();
  });

  it('refuses an order with no driver on it at all', async () => {
    const { service } = build({ courierId: null });

    await expect(
      service.report(driver, ORDER_ID, {
        fixes: [fix({ recordedAt: new Date().toISOString() })],
      }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('gives an order that does not exist the same answer as one that is not theirs', async () => {
    // Telling them apart would let a driver walk the id space and count the
    // shop's trade.
    const notFound = build({ order: null });
    const notTheirs = build({ courierId: 'courier-2' });

    const one = await notFound.service
      .report(driver, ORDER_ID, { fixes: [fix({ recordedAt: new Date().toISOString() })] })
      .catch((error: unknown) => error);
    const other = await notTheirs.service
      .report(driver, ORDER_ID, { fixes: [fix({ recordedAt: new Date().toISOString() })] })
      .catch((error: unknown) => error);

    expect(JSON.stringify(one)).toBe(JSON.stringify(other));
  });

  it('never reads a courier id out of the request', async () => {
    const { service, prisma } = build();

    await service.report(driver, ORDER_ID, {
      fixes: [fix({ recordedAt: new Date().toISOString() })],
    });

    const [call] = prisma.deliveryLocation.createMany.mock.calls;
    const rows = (call![0] as { data: Array<{ courierId: string }> }).data;
    expect(rows.every((row) => row.courierId === driver.id)).toBe(true);
  });
});

/**
 * A fix is evidence with a time on it. The server orders by when the chip saw
 * it, never by when the packet landed, because a phone leaving a tunnel uploads
 * four minutes of genuine history behind a fix taken on the pavement outside.
 */
describe('an old packet may not undo a new one', () => {
  it('does not move the marker backwards for a stale fix', async () => {
    const stored = new Date(at(60));
    const { service, prisma, realtime } = build({ lastLocationAt: stored });

    const result = await service.report(driver, ORDER_ID, {
      fixes: [fix({ recordedAt: at(0) })],
    });

    // The trail still gets the row - it is real history - but the live position
    // is untouched and nothing is published.
    expect(prisma.deliveryLocation.createMany).toHaveBeenCalledOnce();
    expect(prisma.delivery.updateMany).not.toHaveBeenCalled();
    expect(realtime.toOrderWatchers).not.toHaveBeenCalled();
    expect(result.accepted).toBe(1);
  });

  it('treats an identical timestamp as not newer, so a replay changes nothing', async () => {
    const stored = new Date(at(60));
    const { service, prisma } = build({ lastLocationAt: stored });

    await service.report(driver, ORDER_ID, {
      fixes: [fix({ recordedAt: at(60) })],
    });

    expect(prisma.delivery.updateMany).not.toHaveBeenCalled();
  });

  it('publishes only the newest fix of a batch that arrived out of order', async () => {
    const { service, realtime } = build({ lastLocationAt: null });

    await service.report(driver, ORDER_ID, {
      fixes: [
        fix({ recordedAt: at(120), latitude: 24.72 }),
        fix({ recordedAt: at(0), latitude: 24.7 }),
        fix({ recordedAt: at(60), latitude: 24.71 }),
      ],
    });

    expect(realtime.toOrderWatchers).toHaveBeenCalledOnce();
    const [, event, payload] = realtime.toOrderWatchers.mock.calls[0]!;
    expect(event).toBe(WS_EVENTS.DRIVER_LOCATION_UPDATED);
    expect(payload).toMatchObject({
      orderId: ORDER_ID,
      location: { latitude: 24.72, recordedAt: at(120) },
    });
  });

  it('guards the write against a concurrent batch as well as against itself', async () => {
    // Two instances may both read the same old `lastLocationAt` and both
    // believe they are newer. The `lt` in the where clause lets the database
    // settle it, and the loser matches no rows.
    const { service, prisma } = build({ lastLocationAt: null });

    await service.report(driver, ORDER_ID, {
      fixes: [fix({ recordedAt: at(0) })],
    });

    const [call] = prisma.delivery.updateMany.mock.calls;
    expect(call![0]).toMatchObject({
      where: {
        id: DELIVERY_ID,
        OR: [{ lastLocationAt: null }, { lastLocationAt: { lt: new Date(at(0)) } }],
      },
    });
  });

  it('stays quiet when the database says another writer got there first', async () => {
    const { service, realtime } = build({ advanced: false });

    await service.report(driver, ORDER_ID, {
      fixes: [fix({ recordedAt: new Date().toISOString() })],
    });

    expect(realtime.toOrderWatchers).not.toHaveBeenCalled();
  });
});

/**
 * A timestamp the server cannot place in time is worthless for ordering, which
 * is the one job it has. Such a fix is dropped and never clamped to "now" -
 * stamping a made-up time on a real measurement is the invention this feature
 * exists to avoid.
 */
describe('timestamps the server will not use', () => {
  it('drops a fix older than the accepted window', async () => {
    const { service, prisma } = build();

    const result = await service.report(driver, ORDER_ID, {
      fixes: [fix({ recordedAt: new Date(Date.now() - 7 * 60 * 60_000).toISOString() })],
    });

    expect(result).toEqual({ accepted: 0, discarded: 1, trackingActive: true });
    expect(prisma.deliveryLocation.createMany).not.toHaveBeenCalled();
  });

  it('drops a fix whose clock is set well into the future', async () => {
    const { service, prisma } = build();

    const result = await service.report(driver, ORDER_ID, {
      fixes: [fix({ recordedAt: new Date(Date.now() + 10 * 60_000).toISOString() })],
    });

    expect(result.accepted).toBe(0);
    expect(prisma.deliveryLocation.createMany).not.toHaveBeenCalled();
  });

  it('keeps the usable fixes of a batch and drops only the rest', async () => {
    const { service, prisma } = build({ written: 1 });

    const result = await service.report(driver, ORDER_ID, {
      fixes: [
        fix({ recordedAt: new Date(Date.now() - 7 * 60 * 60_000).toISOString() }),
        fix({ recordedAt: new Date().toISOString() }),
      ],
    });

    const [call] = prisma.deliveryLocation.createMany.mock.calls;
    expect((call![0] as { data: unknown[] }).data).toHaveLength(1);
    expect(result.discarded).toBe(1);
  });

  it('keeps one row per instant, so a batch that repeats itself resolves the same way', async () => {
    const { service, prisma } = build();

    await service.report(driver, ORDER_ID, {
      fixes: [
        fix({ recordedAt: at(0), latitude: 24.7 }),
        fix({ recordedAt: at(0), latitude: 24.7 }),
      ],
    });

    const [call] = prisma.deliveryLocation.createMany.mock.calls;
    expect((call![0] as { data: unknown[] }).data).toHaveLength(1);
  });

  it('lets the unique index discard what it has already seen', async () => {
    // This is what makes a retried upload write the same trail as the first
    // attempt, so a client that lost a response may simply send the batch again.
    const { service, prisma } = build();

    await service.report(driver, ORDER_ID, {
      fixes: [fix({ recordedAt: new Date().toISOString() })],
    });

    expect(prisma.deliveryLocation.createMany).toHaveBeenCalledWith(
      expect.objectContaining({ skipDuplicates: true }),
    );
  });
});

/**
 * The read and the socket ask the same object who may watch, so one cannot
 * become a way around the other.
 */
describe("reading a driver's position", () => {
  it('refuses anyone the audience does not recognise', async () => {
    const { service, audience } = build();
    audience.mayWatch.mockResolvedValue(false);

    await expect(service.forOrder(customer, ORDER_ID)).rejects.toMatchObject({ status: 404 });
  });

  it('answers with the position, its age, and who is carrying it', async () => {
    const recordedAt = new Date('2026-09-23T10:00:00.000Z');
    const { service, prisma } = build();
    prisma.order.findUnique.mockResolvedValue({
      status: 'out_for_delivery',
      delivery: {
        lastLatitude: 24.7136,
        lastLongitude: 46.6753,
        lastHeading: 90,
        lastSpeed: 8.3,
        lastLocationAt: recordedAt,
        courier: { name: 'محمد' },
      },
    });

    const tracking = await service.forOrder(customer, ORDER_ID);

    expect(tracking).toMatchObject({
      orderId: ORDER_ID,
      isTracking: true,
      driverName: 'محمد',
      location: { latitude: 24.7136, heading: 90, recordedAt: recordedAt.toISOString() },
    });
    // The client needs the rule to decide when to say "آخر تحديث منذ ...".
    expect(tracking.staleAfterMs).toBeGreaterThan(0);
  });

  it("withholds a delivered order's last position rather than trusting the client to hide it", async () => {
    const { service, prisma } = build();
    prisma.order.findUnique.mockResolvedValue({
      status: 'delivered',
      delivery: {
        lastLatitude: 24.7136,
        lastLongitude: 46.6753,
        lastHeading: null,
        lastSpeed: null,
        lastLocationAt: new Date(),
        courier: { name: 'محمد' },
      },
    });

    const tracking = await service.forOrder(customer, ORDER_ID);

    expect(tracking.isTracking).toBe(false);
    expect(tracking.location).toBeNull();
    expect(tracking.driverName).toBeNull();
  });

  it('says "no position yet" rather than inventing one before the first fix', async () => {
    const { service, prisma } = build();
    prisma.order.findUnique.mockResolvedValue({
      status: 'out_for_delivery',
      delivery: {
        lastLatitude: null,
        lastLongitude: null,
        lastHeading: null,
        lastSpeed: null,
        lastLocationAt: null,
        courier: { name: 'محمد' },
      },
    });

    const tracking = await service.forOrder(customer, ORDER_ID);

    expect(tracking.isTracking).toBe(true);
    expect(tracking.location).toBeNull();
  });
});

/**
 * The window opens and closes with the order's status, from the one place the
 * status ever changes, and after the transition has committed.
 */
describe('opening and closing the window', () => {
  let harness: ReturnType<typeof build>;

  beforeEach(() => {
    harness = build();
  });

  it('announces the start when the goods leave the branch', async () => {
    await harness.service.onOrderStatusChanged({
      orderId: ORDER_ID,
      from: 'picked_up',
      to: 'out_for_delivery',
    });

    const [, event, payload] = harness.realtime.toOrderWatchers.mock.calls[0]!;
    expect(event).toBe(WS_EVENTS.DELIVERY_TRACKING_STARTED);
    expect(payload).toMatchObject({ orderId: ORDER_ID, driverName: 'محمد' });
  });

  it('carries no position with the start, so the map does not open on the branch', async () => {
    await harness.service.onOrderStatusChanged({
      orderId: ORDER_ID,
      from: 'picked_up',
      to: 'out_for_delivery',
    });

    const [, , payload] = harness.realtime.toOrderWatchers.mock.calls[0]!;
    expect(payload).not.toHaveProperty('location');
  });

  it('says nothing when the order moves within the window', async () => {
    await harness.service.onOrderStatusChanged({
      orderId: ORDER_ID,
      from: 'out_for_delivery',
      to: 'arrived',
    });

    expect(harness.realtime.toOrderWatchers).not.toHaveBeenCalled();
  });

  it.each([
    ['delivered', 'delivered'],
    ['cancelled', 'cancelled'],
    ['delivery_failed', 'failed'],
  ] as const)('closes the window on %s and says why', async (to, reason) => {
    await harness.service.onOrderStatusChanged({ orderId: ORDER_ID, from: 'out_for_delivery', to });

    const [, event, payload] = harness.realtime.toOrderWatchers.mock.calls[0]!;
    expect(event).toBe(WS_EVENTS.DELIVERY_TRACKING_STOPPED);
    expect(payload).toMatchObject({ reason });
  });

  it('empties the room as well as telling everyone, for the clients that ignore it', async () => {
    await harness.service.onOrderStatusChanged({
      orderId: ORDER_ID,
      from: 'arrived',
      to: 'delivered',
    });

    expect(harness.realtime.closeOrderRoom).toHaveBeenCalledWith(ORDER_ID);
  });

  it('tells the clients before it empties the room', async () => {
    // The other way round, a well-behaved client would be thrown out before it
    // learned why its map went blank.
    const order: string[] = [];
    harness.realtime.toOrderWatchers.mockImplementation(() => order.push('told'));
    harness.realtime.closeOrderRoom.mockImplementation(() => order.push('closed'));

    await harness.service.onOrderStatusChanged({
      orderId: ORDER_ID,
      from: 'arrived',
      to: 'delivered',
    });

    expect(order).toEqual(['told', 'closed']);
  });

  it('says nothing about statuses the window never covered', async () => {
    await harness.service.onOrderStatusChanged({
      orderId: ORDER_ID,
      from: 'confirmed',
      to: 'preparing',
    });

    expect(harness.realtime.toOrderWatchers).not.toHaveBeenCalled();
  });

  it('swallows a realtime failure rather than failing a committed delivery', async () => {
    harness.realtime.toOrderWatchers.mockImplementation(() => {
      throw new Error('socket gone');
    });

    await expect(
      harness.service.onOrderStatusChanged({
        orderId: ORDER_ID,
        from: 'arrived',
        to: 'delivered',
      }),
    ).resolves.toBeUndefined();
  });
});

describe('retention', () => {
  it('deletes only what is older than the window it is given', async () => {
    const { service, prisma } = build();
    const before = new Date('2026-09-16T00:00:00.000Z');

    await service.sweepHistory(before);

    expect(prisma.deliveryLocation.deleteMany).toHaveBeenCalledWith({
      where: { recordedAt: { lt: before } },
    });
  });
});
