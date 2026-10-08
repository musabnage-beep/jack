import { Injectable, Logger } from '@nestjs/common';
import type { Coordinates, RouteDto } from '@jack/contracts';

import { AppConfig } from '../../config/config.module';
import type { ProviderRouteResult, RouteProvider, RouteRequest } from '../route-provider';

/**
 * Google Directions, and the only file in this codebase that knows the vendor.
 *
 * Nothing here throws to signal failure. A timeout, a quota rejection, a 500 and
 * a malformed body all come back as `provider_unavailable`, and `ZERO_RESULTS` -
 * Google saying there is genuinely no road between these two points - comes back
 * as `no_route_found`. The distinction survives all the way to a dispatcher's
 * screen, because "Google is down" and "this address is not reachable by road"
 * lead to different phone calls.
 *
 * The response is read defensively field by field rather than cast. A truncated
 * body that happened to parse as JSON would otherwise become a route with
 * `undefined` metres in it, and `undefined` metres renders as an ETA.
 */
@Injectable()
export class GoogleRouteProvider implements RouteProvider {
  readonly name = 'google';
  private readonly logger = new Logger(GoogleRouteProvider.name);

  constructor(private readonly config: AppConfig) {}

  async route(request: RouteRequest): Promise<ProviderRouteResult> {
    const key = this.config.get('GOOGLE_MAPS_SERVER_KEY');
    if (key === undefined) {
      // Unreachable in a correctly configured deployment - env.ts refuses to boot
      // google-without-a-key - but reported rather than thrown, because a missing
      // ETA must never be the thing that fails a delivery.
      this.logger.error('ROUTE_PROVIDER=google with no GOOGLE_MAPS_SERVER_KEY');
      return { available: false, reason: 'not_configured' };
    }

    const url = new URL(this.config.get('GOOGLE_DIRECTIONS_URL'));
    url.searchParams.set('origin', pair(request.origin));
    url.searchParams.set('destination', pair(request.destination));
    // Driving, with live traffic. `departure_time=now` is what makes the duration
    // a prediction for the road as it is rather than a timetable average; without
    // it the ETA is systematically optimistic in city traffic.
    url.searchParams.set('mode', 'driving');
    url.searchParams.set('departure_time', 'now');
    url.searchParams.set('language', 'ar');
    url.searchParams.set('region', 'sa');
    url.searchParams.set('key', key);

    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort();
    }, this.config.get('ROUTE_TIMEOUT_MS'));

    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) {
        this.logger.warn(`Directions HTTP ${String(response.status)}`);
        return { available: false, reason: 'provider_unavailable' };
      }

      const parsed: unknown = await response.json();
      return this.read(parsed, request);
    } catch (error) {
      // Includes the abort. A slow Directions call must not hold up a tracking
      // read, so the timeout is treated as the provider being unavailable.
      this.logger.warn('Directions request failed', error);
      return { available: false, reason: 'provider_unavailable' };
    } finally {
      clearTimeout(timeout);
    }
  }

  /** Reads a Directions body into a `RouteDto`, or decides it is unusable. */
  private read(parsed: unknown, request: RouteRequest): ProviderRouteResult {
    if (!isRecord(parsed)) return { available: false, reason: 'provider_unavailable' };

    const status = parsed['status'];
    if (status === 'ZERO_RESULTS') {
      // Google was reached and answered. There is no road route between these
      // points - an island, or a coordinate in the sea.
      return { available: false, reason: 'no_route_found' };
    }
    if (status !== 'OK') {
      // OVER_QUERY_LIMIT, REQUEST_DENIED, INVALID_REQUEST. All ours to fix, and
      // all of them mean no ETA until we do.
      this.logger.warn(`Directions status ${String(status)}`);
      return { available: false, reason: 'provider_unavailable' };
    }

    const routes = parsed['routes'];
    if (!Array.isArray(routes) || routes.length === 0) {
      return { available: false, reason: 'no_route_found' };
    }

    const first: unknown = routes[0];
    if (!isRecord(first)) return { available: false, reason: 'provider_unavailable' };

    const legs = first['legs'];
    if (!Array.isArray(legs) || legs.length === 0) {
      return { available: false, reason: 'provider_unavailable' };
    }

    // One origin and one destination means one leg; summing is still correct and
    // costs nothing, and it keeps this honest if a waypoint is ever added.
    let distanceMeters = 0;
    let durationSeconds = 0;

    for (const leg of legs) {
      if (!isRecord(leg)) return { available: false, reason: 'provider_unavailable' };

      const distance = numberIn(leg['distance'], 'value');
      // `duration_in_traffic` is present because `departure_time` was sent, and
      // it is the one to prefer: it is the same journey priced against the road
      // as it is now rather than as it usually is.
      const duration =
        numberIn(leg['duration_in_traffic'], 'value') ?? numberIn(leg['duration'], 'value');

      if (distance === null || duration === null) {
        return { available: false, reason: 'provider_unavailable' };
      }

      distanceMeters += distance;
      durationSeconds += duration;
    }

    const points = this.lineFor(first, request);
    if (points.length < 2) return { available: false, reason: 'provider_unavailable' };

    const route: RouteDto = {
      distanceMeters: Math.round(distanceMeters),
      durationSeconds: Math.round(durationSeconds),
      points,
      // Our clock, not Google's. Every freshness rule in `routing-rules` compares
      // this against our own `now`, so a skewed provider clock cannot make a
      // route look newer than it is.
      computedAt: new Date().toISOString(),
      originRecordedAt: request.originRecordedAt.toISOString(),
    };

    return { available: true, route };
  }

  /**
   * The line to draw, decoded.
   *
   * Falls back to the two endpoints when the overview polyline is missing or
   * unreadable. That is a straight line on the map, which is wrong about the
   * roads - but the distance and duration beside it came from Google and are
   * still right, and a journey with a correct ETA and a crude line is more useful
   * than no journey at all. It is never the other way round: a missing distance
   * or duration voids the whole route, because those are the numbers people act
   * on.
   */
  private lineFor(route: Record<string, unknown>, request: RouteRequest): Coordinates[] {
    const overview = route['overview_polyline'];
    const encoded = isRecord(overview) ? overview['points'] : undefined;

    if (typeof encoded === 'string') {
      const decoded = decodePolyline(encoded);
      if (decoded.length >= 2) return decoded;
      this.logger.warn('Directions overview_polyline decoded to fewer than two points');
    }

    return [request.origin, request.destination];
  }
}

function pair(point: Coordinates): string {
  return `${String(point.latitude)},${String(point.longitude)}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Reads `holder[field]` when it is a finite number, else null. */
function numberIn(holder: unknown, field: string): number | null {
  if (!isRecord(holder)) return null;
  const value = holder[field];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Google's encoded polyline algorithm, decoded to plain coordinates.
 *
 * Implemented here rather than taken as a dependency because it is twenty lines
 * of documented integer arithmetic, and because decoding on the server means no
 * client needs a decoder - the three apps receive coordinates and cannot
 * disagree with each other about how to read a string.
 *
 * Values are stored as successive deltas in units of 1e-5 degrees, each
 * zig-zag-encoded into five-bit groups with a continuation bit. A malformed
 * string yields fewer points rather than throwing; the caller treats a line of
 * under two points as absent.
 */
export function decodePolyline(encoded: string): Coordinates[] {
  const points: Coordinates[] = [];
  let index = 0;
  let latitude = 0;
  let longitude = 0;

  while (index < encoded.length) {
    const latitudeDelta = nextDelta();
    if (latitudeDelta === null) break;
    const longitudeDelta = nextDelta();
    if (longitudeDelta === null) break;

    latitude += latitudeDelta;
    longitude += longitudeDelta;
    points.push({ latitude: latitude / 1e5, longitude: longitude / 1e5 });
  }

  return points;

  /** One zig-zag-encoded delta, or null if the string ran out mid-value. */
  function nextDelta(): number | null {
    let result = 0;
    let shift = 0;
    let byte: number;

    do {
      if (index >= encoded.length) return null;
      byte = encoded.charCodeAt(index) - 63;
      index += 1;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);

    // The low bit is the sign, and a negative value was stored inverted.
    return (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
  }
}
