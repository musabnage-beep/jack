import { Injectable, Logger } from '@nestjs/common';
import {
  DEFAULT_TRACKING_STALE_AFTER_MS,
  WS_EVENTS,
  acceptFixTimestamp,
  isNewerFix,
  isTrackingActive,
  validateCoordinate,
} from '@jack/contracts';
import type {
  Coordinates,
  DriverLocationDto,
  LocationFixInput,
  LocationReportInput,
  LocationReportResult,
  OrderStatus,
  OrderTrackingDto,
} from '@jack/contracts';

import { AppException } from '../common/errors/app.exception';
import { OrderAudienceService } from '../realtime/order-audience.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { RoutingService } from '../routing/routing.service';
import type { RequestDriver, RequestUser } from '../auth/auth.types';

/**
 * The five columns cleared together when a courier comes off a live delivery.
 *
 * Exported because `OrdersService` applies it inside the very transaction that
 * takes the order away from a driver - a decline, a reassignment, a retry after
 * a failure - and that has to be one atomic act. There must be no instant in
 * which the delivery names one driver and holds another's whereabouts.
 *
 * The trail in `delivery_locations` is deliberately untouched. That is the
 * record of what happened, kept on its own retention window, and a reassignment
 * does not unhappen the first driver's ride to the branch.
 */
export const NO_LAST_KNOWN_LOCATION = {
  lastLatitude: null,
  lastLongitude: null,
  lastHeading: null,
  lastSpeed: null,
  lastLocationAt: null,
} as const;

/**
 * Live driver location: writing it, reading it, and knowing when to stop.
 *
 * Three guarantees hold this together, and every method below serves one.
 *
 * *A position is only ever the driver's own.* The ingest takes no courier id
 * from anywhere but the session, and refuses an order whose delivery is not this
 * driver's with the same 404 an order that does not exist gets.
 *
 * *A position is only ever visible inside the tracking window.* `isTrackingActive`
 * is consulted on the way in and on the way out, so a delivered order neither
 * accepts new fixes nor answers with the last one it has. The stored columns are
 * not deleted on delivery - the trail is evidence and the branch may need it -
 * but nothing reads them once the window closes.
 *
 * *A position is evidence with a time on it.* Nothing here interpolates, and
 * nothing substitutes the server's clock for a fix's own. A reading that cannot
 * be placed in time is dropped rather than stamped with "now".
 */
@Injectable()
export class TrackingService {
  private readonly logger = new Logger(TrackingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly audience: OrderAudienceService,
    private readonly routing: RoutingService,
  ) {}

  /* --------------------------------- ingest -------------------------------- */

  /**
   * Records what a driver's phone saw, and publishes it if it is the newest
   * thing the server knows.
   *
   * An upload out of the tracking window is answered rather than refused. The
   * status could have changed a second ago - a branch cancelled the order while
   * the batch was in the air - and a 409 would be a transport error, which the
   * app is built to retry. `trackingActive: false` is an instruction the app can
   * act on: stop the GPS. That is the only signal that reliably turns a phone's
   * radio off, so it must not be dressed up as a failure.
   */
  async report(
    driver: RequestDriver,
    orderId: string,
    input: LocationReportInput,
  ): Promise<LocationReportResult> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: {
        status: true,
        delivery: { select: { id: true, courierId: true, lastLocationAt: true } },
      },
    });

    // One answer for "no such order", "not a delivery" and "not yours". A driver
    // who could tell them apart could probe for other people's work.
    const delivery = order?.delivery;
    if (order === undefined || order === null || delivery == null) {
      throw AppException.notFound('Order');
    }
    if (delivery.courierId !== driver.id) throw AppException.notFound('Order');

    if (!isTrackingActive(order.status)) {
      return { accepted: 0, discarded: input.fixes.length, trackingActive: false };
    }

    const now = new Date();
    const usable = newestFirstByInstant(input.fixes, now);
    const discardedOnTime = input.fixes.length - usable.length;

    if (usable.length === 0) {
      return { accepted: 0, discarded: discardedOnTime, trackingActive: true };
    }

    // The whole batch goes in and the unique index on (delivery_id, recorded_at)
    // discards what is already there. That is what makes a retried upload write
    // the same trail as the first attempt, so an app that lost a response may
    // simply send the batch again rather than reasoning about what landed.
    const written = await this.prisma.deliveryLocation.createMany({
      data: usable.map((fix) => ({
        deliveryId: delivery.id,
        courierId: driver.id,
        latitude: fix.latitude,
        longitude: fix.longitude,
        accuracy: fix.accuracy ?? null,
        speed: fix.speed ?? null,
        heading: fix.heading ?? null,
        recordedAt: fix.at,
      })),
      skipDuplicates: true,
    });

    const newest = usable[usable.length - 1]!;
    const advanced = await this.advanceLastKnown(delivery.id, delivery.lastLocationAt, newest);

    if (advanced) {
      this.realtime.toOrderWatchers(orderId, WS_EVENTS.DRIVER_LOCATION_UPDATED, {
        orderId,
        location: toLocationDto(newest),
      });
    }

    return {
      accepted: written.count,
      discarded: input.fixes.length - written.count,
      trackingActive: true,
    };
  }

  /**
   * Moves the delivery's last-known position forward, and says whether it moved.
   *
   * Two guards, because they fail differently. `isNewerFix` settles the ordinary
   * case in memory without touching the database - a queue flushing behind a
   * fresher fix, which is most of what a reconnecting phone sends. The `lt` in
   * the `where` settles the race the first one cannot see: two batches from the
   * same driver arriving at two API instances at once, both reading the same old
   * `lastLocationAt`, both believing they are newer. The database decides, and
   * the loser's update matches no rows.
   *
   * It follows that a position never goes backwards, which is the point. A
   * naive overwrite would teleport a driver to where they were four minutes ago
   * every time a tunnel emptied its queue.
   */
  private async advanceLastKnown(
    deliveryId: string,
    storedAt: Date | null,
    fix: TimedFix,
  ): Promise<boolean> {
    if (!isNewerFix({ incomingAt: fix.at, storedAt })) return false;

    const moved = await this.prisma.delivery.updateMany({
      where: {
        id: deliveryId,
        OR: [{ lastLocationAt: null }, { lastLocationAt: { lt: fix.at } }],
      },
      data: {
        lastLatitude: fix.latitude,
        lastLongitude: fix.longitude,
        lastHeading: fix.heading ?? null,
        lastSpeed: fix.speed ?? null,
        lastLocationAt: fix.at,
      },
    });

    return moved.count > 0;
  }

  /* ---------------------------------- read --------------------------------- */

  /**
   * Where the driver is, for whoever is entitled to ask.
   *
   * The same `OrderAudienceService` the socket uses, so the two doors cannot
   * drift apart. An order the caller may not see and an order that does not
   * exist both raise a 404 here, because a customer who could tell them apart
   * could count the shop's orders by walking the id space.
   *
   * Note that `isTracking` is computed from the order's status and not from
   * whether a position happens to be stored. A delivered order still has its
   * last fix in the table; this returns `isTracking: false` and `location: null`
   * for it, so the client is never handed a final position and trusted to hide
   * it.
   */
  async forOrder(user: RequestUser, orderId: string): Promise<OrderTrackingDto> {
    if (!(await this.audience.mayWatch(user, orderId))) throw AppException.notFound('Order');

    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: {
        status: true,
        shipLatitude: true,
        shipLongitude: true,
        delivery: {
          select: {
            lastLatitude: true,
            lastLongitude: true,
            lastHeading: true,
            lastSpeed: true,
            lastLocationAt: true,
            courier: { select: { name: true } },
          },
        },
      },
    });
    if (order === null) throw AppException.notFound('Order');

    const untracked: OrderTrackingDto = {
      orderId,
      isTracking: false,
      driverName: null,
      location: null,
      // No destination and no route outside the window either. A delivered order
      // that still answered with the customer's coordinates would let a finished
      // map keep drawing the half of the journey it still had.
      destination: null,
      route: { available: false, reason: 'no_destination' },
      staleAfterMs: DEFAULT_TRACKING_STALE_AFTER_MS,
    };

    const delivery = order.delivery;
    if (!isTrackingActive(order.status) || delivery == null) return untracked;

    const { lastLatitude, lastLongitude, lastLocationAt } = delivery;

    // Validated here rather than trusted. These columns are a snapshot taken at
    // checkout, and a snapshot of a bad address is still a bad address; sending
    // (0, 0) to a client would put a destination pin in the Atlantic.
    const destination = validatedDestination(order.shipLatitude, order.shipLongitude);

    const origin =
      lastLatitude === null || lastLongitude === null
        ? null
        : { latitude: lastLatitude, longitude: lastLongitude };

    const route = await this.routing.forDelivery({
      orderId,
      origin,
      originRecordedAt: lastLocationAt,
      destination,
    });

    return {
      orderId,
      isTracking: true,
      driverName: delivery.courier?.name ?? null,
      // Null until the first fix arrives, and honestly so. A map that opened on
      // the branch's own coordinates would be inventing a position for a driver
      // whose phone has not yet said anything.
      location:
        lastLatitude === null || lastLongitude === null || lastLocationAt === null
          ? null
          : {
              latitude: lastLatitude,
              longitude: lastLongitude,
              heading: delivery.lastHeading,
              speed: delivery.lastSpeed,
              recordedAt: lastLocationAt.toISOString(),
            },
      destination,
      route,
      staleAfterMs: DEFAULT_TRACKING_STALE_AFTER_MS,
    };
  }

  /* -------------------------------- lifecycle ------------------------------- */

  /**
   * Opens and closes the tracking window as an order moves.
   *
   * Called by `OrdersService` after the transition has committed, never from
   * inside the transaction. A "your driver is on the way" that a later statement
   * rolled back cannot be taken back off a customer's screen.
   *
   * The window is read off the two statuses rather than off the action, so there
   * is one definition of when tracking runs and it is the same one the ingest
   * and the read consult. Adding a status to `TRACKING_STATUSES` is enough to
   * make all three agree.
   */
  async onOrderStatusChanged(params: {
    orderId: string;
    from: OrderStatus;
    to: OrderStatus;
  }): Promise<void> {
    const was = isTrackingActive(params.from);
    const is = isTrackingActive(params.to);
    if (was === is) return;

    try {
      if (is) await this.start(params.orderId);
      else this.stop(params.orderId, params.to);
    } catch (error) {
      // A realtime announcement is a nicety on top of state that is already
      // committed and already readable over REST. Letting this throw would mean
      // a dropped socket could fail a delivery that has, in every sense that
      // matters, happened.
      this.logger.warn(`Tracking lifecycle for order ${params.orderId}: ${describe(error)}`);
    }
  }

  private async start(orderId: string): Promise<void> {
    const delivery = await this.prisma.delivery.findUnique({
      where: { orderId },
      select: { courier: { select: { name: true } } },
    });

    this.realtime.toOrderWatchers(orderId, WS_EVENTS.DELIVERY_TRACKING_STARTED, {
      orderId,
      driverName: delivery?.courier?.name ?? '',
      startedAt: new Date().toISOString(),
    });
  }

  /**
   * Closes the window, tells everyone why, and then empties the room.
   *
   * The order of those two matters. Clients are told first so a well-behaved one
   * hides its map and explains itself; the room is emptied second so a client
   * that ignored the message - an old build, a paused tab, a screen left open -
   * still receives nothing further. The guarantee "no live location after
   * delivery" therefore does not rest on every client honouring it.
   */
  private stop(orderId: string, to: OrderStatus): void {
    this.realtime.toOrderWatchers(orderId, WS_EVENTS.DELIVERY_TRACKING_STOPPED, {
      orderId,
      reason: to === 'delivered' ? 'delivered' : to === 'cancelled' ? 'cancelled' : 'failed',
      stoppedAt: new Date().toISOString(),
    });

    this.realtime.closeOrderRoom(orderId);

    // The cached route goes with the room. It was priced from the old driver's
    // position, so leaving it behind would let a reassigned order serve the
    // previous driver's journey to the next one - and on a completed order it
    // would be an ETA to a door that has already been knocked on.
    this.routing.forget(orderId);
  }

  /* -------------------------------- retention ------------------------------- */

  /**
   * Deletes breadcrumbs older than the retention window.
   *
   * Scans by `recorded_at` across every delivery, which is what the third index
   * on the table exists for - without it this is a full scan of the largest
   * table in the schema, run on a timer.
   */
  async sweepHistory(before: Date): Promise<number> {
    const { count } = await this.prisma.deliveryLocation.deleteMany({
      where: { recordedAt: { lt: before } },
    });
    return count;
  }
}

/**
 * The order's delivery coordinates, if they are a real place.
 *
 * Two columns rather than a pair, because that is how the snapshot is stored and
 * either one can be null on a pickup order. A pair that fails validation comes
 * back as null and is reported to the client as "no destination", which is the
 * truthful answer: the business has an address for this order but not a location,
 * and someone needs to fix the address rather than watch a pin in the sea.
 */
function validatedDestination(
  latitude: number | null,
  longitude: number | null,
): Coordinates | null {
  if (latitude === null || longitude === null) return null;
  const point = { latitude, longitude };
  return validateCoordinate(point).valid ? point : null;
}

/** A fix with its timestamp already parsed, so nothing downstream re-parses it. */
type TimedFix = {
  at: Date;
  latitude: number;
  longitude: number;
  accuracy?: number | null;
  speed?: number | null;
  heading?: number | null;
};

/**
 * The fixes worth storing, oldest first, one per instant.
 *
 * Three things happen here and each is a rule from `tracking-rules`.
 * `acceptFixTimestamp` drops readings whose own clock is unusable - days old, or
 * from the future - and drops them rather than clamping them to now, because
 * stamping a made-up time on a real measurement is the one invention this
 * feature must not commit. The de-duplication keeps the last fix claiming a
 * given instant, so a batch that repeats itself resolves the same way every
 * time. The sort puts them in the order they were taken, which is not
 * necessarily the order they were sent.
 */
function newestFirstByInstant(fixes: readonly LocationFixInput[], now: Date): TimedFix[] {
  const byInstant = new Map<number, TimedFix>();

  for (const fix of fixes) {
    const at = new Date(fix.recordedAt);
    if (Number.isNaN(at.getTime())) continue;
    if (!acceptFixTimestamp({ recordedAt: at, now }).accepted) continue;

    byInstant.set(at.getTime(), { ...fix, at });
  }

  return [...byInstant.values()].sort((a, b) => a.at.getTime() - b.at.getTime());
}

function toLocationDto(fix: TimedFix): DriverLocationDto {
  return {
    latitude: fix.latitude,
    longitude: fix.longitude,
    heading: fix.heading ?? null,
    speed: fix.speed ?? null,
    recordedAt: fix.at.toISOString(),
  };
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
