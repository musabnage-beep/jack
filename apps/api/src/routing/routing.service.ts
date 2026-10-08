import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  type Coordinates,
  type RouteDto,
  type RouteResult,
  isUsableRouteOrigin,
  shouldRecomputeRoute,
  validateCoordinate,
} from '@jack/contracts';

import { ROUTE_PROVIDER, type RouteProvider } from './route-provider';

/**
 * Routes for live deliveries: when to ask for one, and when to refuse to.
 *
 * Everything above the provider seam lives here, and all of it is about *not*
 * calling Google. Three filters sit in front of the adapter, in this order:
 *
 *   1. Both coordinates must survive `validateCoordinate`. A destination of
 *      (0, 0) is a bug in an address, not a journey, and sending it to Directions
 *      would spend money to be told there is no road to the Atlantic.
 *   2. The origin fix must be recent enough to still describe where the driver
 *      is. Routing from a twenty-minute-old position prices a journey they are
 *      not on.
 *   3. The answer must not already be cached. Directions bills per call, fixes
 *      arrive every fifteen seconds, and `shouldRecomputeRoute` is what turns
 *      eighty calls per delivery into forty.
 *
 * The cache is per-process and deliberately so. It holds at most one entry per
 * live order, each a few hundred bytes, for as long as a delivery lasts - that
 * is a few megabytes for a busy branch, which is not worth a Redis round trip.
 * Two API instances will each pay for their own first call on an order and then
 * serve it locally, which costs one extra Directions call per instance per
 * thirty seconds and saves a shared-state dependency on the hot path of a
 * customer's map.
 */
@Injectable()
export class RoutingService {
  private readonly logger = new Logger(RoutingService.name);

  /**
   * Last route per order, with the origin it was priced from.
   *
   * Keyed by order rather than by coordinate pair: the question is always "what
   * is the latest route for this delivery", and an order-keyed map is also what
   * makes eviction on completion a single delete.
   */
  private readonly cache = new Map<string, CachedRoute>();

  constructor(@Inject(ROUTE_PROVIDER) private readonly provider: RouteProvider) {}

  /**
   * The route for one live delivery, or the reason there isn't one.
   *
   * Never throws and never returns a guess. Every path out of this method is
   * either a priced journey or a named reason, because the callers are a REST
   * read and a socket broadcast, and neither may fail a delivery over a missing
   * ETA.
   */
  async forDelivery(params: {
    orderId: string;
    /** The driver's latest fix. Null when the phone has not reported yet. */
    origin: Coordinates | null;
    originRecordedAt: Date | null;
    /** The order's delivery coordinates. Null for pickup, or if unvalidated. */
    destination: Coordinates | null;
    now?: Date;
  }): Promise<RouteResult> {
    const { orderId, origin, originRecordedAt, destination, now = new Date() } = params;

    if (destination === null || !validateCoordinate(destination).valid) {
      return { available: false, reason: 'no_destination' };
    }
    if (origin === null || originRecordedAt === null) {
      return { available: false, reason: 'no_origin' };
    }
    if (!validateCoordinate(origin).valid) {
      // A fix that passed the ingest schema but is not a place in this country.
      // Worth a log line: it means a handset is reporting nonsense.
      this.logger.warn(`Order ${orderId} has an unusable driver position`);
      return { available: false, reason: 'no_origin' };
    }
    if (!isUsableRouteOrigin({ recordedAt: originRecordedAt, now })) {
      return { available: false, reason: 'origin_stale' };
    }

    const cached = this.cache.get(orderId) ?? null;
    const recompute = shouldRecomputeRoute({
      cached: cached === null ? null : { computedAt: cached.computedAt, origin: cached.origin },
      origin,
      now,
    });

    if (!recompute && cached !== null) {
      return { available: true, route: cached.route };
    }

    const result = await this.provider.route({ origin, destination, originRecordedAt });

    if (!result.available) {
      // The previous route is dropped rather than served past its window. It was
      // priced from a position the driver has since left, and presenting it as
      // current is the exact failure the freshness rules exist to prevent -
      // better to show no ETA than yesterday's.
      this.cache.delete(orderId);
      return result;
    }

    this.cache.set(orderId, {
      route: result.route,
      origin,
      computedAt: new Date(result.route.computedAt),
    });

    return result;
  }

  /**
   * Forgets an order's route.
   *
   * Called when a delivery ends for any reason - delivered, cancelled, failed, or
   * handed to a different driver. Without it the map would hold one entry per
   * order ever delivered by this process, and a reassigned order would be able to
   * serve the previous driver's journey to the new one.
   */
  forget(orderId: string): void {
    this.cache.delete(orderId);
  }

  /** Entries held, for tests and for a health probe. */
  get cached(): number {
    return this.cache.size;
  }
}

type CachedRoute = {
  route: RouteDto;
  /** The position this route was priced from, for the distance check. */
  origin: Coordinates;
  computedAt: Date;
};
