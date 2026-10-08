import { isArriving, isLocationStale, remainingSeconds } from '@jack/contracts';
import type { Coordinates, OrderTrackingDto, RouteUnavailableReason } from '@jack/contracts';

/**
 * What a tracking panel is allowed to draw, decided once and tested.
 *
 * This exists so the map component has no decisions left in it. Whether an ETA
 * may be shown, whether a position counts as live, and whether there is a line
 * worth drawing are all judgements with a wrong answer that misleads someone, so
 * they are made here in plain functions rather than inside JSX nobody can test.
 *
 * The rule the whole file serves: every number on screen is one the server
 * actually produced. Nothing is interpolated, nothing is defaulted, and the
 * absence of an answer is a value - `eta.kind === 'none'` with a reason - rather
 * than a gap for a component to fill.
 */

/** Whether an arrival time may be put on screen, and if not, why not. */
export type EtaView =
  | {
      kind: 'eta';
      /** Seconds left, counted down from the route's own `computedAt`. */
      remainingSeconds: number;
      /** Metres of road, as Directions measured them. */
      distanceMeters: number;
      /** Close enough that "يقترب" is the useful thing to say. */
      arriving: boolean;
    }
  | {
      kind: 'none';
      /**
       * `route_stale` is ours, not the server's: the route arrived priced, but
       * enough time has passed that counting further down from it would be
       * inventing. Every other reason is the server's word, passed through.
       */
      reason: RouteUnavailableReason | 'route_stale';
    };

export type TrackingView = {
  /** Where to put the driver's marker, or null if no fix has arrived. */
  driver: Coordinates | null;
  /** When that fix was taken, for the age line. Null with no fix. */
  recordedAt: string | null;
  /** True once the fix is older than the server's own window. */
  stale: boolean;
  /** The other end of the journey, or null when the address has no coordinates. */
  destination: Coordinates | null;
  /**
   * The road to draw. Empty when no route was priced - and empty means draw
   * nothing, never a straight line of our own between the two markers, which
   * would look like a measurement and is not one.
   */
  line: Coordinates[];
  eta: EtaView;
};

/**
 * The view for a tracking read at a moment in time.
 *
 * `now` is a parameter rather than a call to the clock so that a server render
 * and the hydration after it cannot disagree about whether a fix is stale, and
 * so these rules are testable without faking time.
 */
export function trackingView(tracking: OrderTrackingDto, now: number): TrackingView {
  const at = tracking.location;
  const driver = at === null ? null : { latitude: at.latitude, longitude: at.longitude };

  const stale =
    at !== null &&
    isLocationStale({
      recordedAt: new Date(at.recordedAt),
      now: new Date(now),
      staleAfterMs: tracking.staleAfterMs,
    });

  return {
    driver,
    recordedAt: at?.recordedAt ?? null,
    stale,
    destination: tracking.destination,
    line: tracking.route.available ? tracking.route.route.points : [],
    eta: etaView(tracking, now),
  };
}

function etaView(tracking: OrderTrackingDto, now: number): EtaView {
  if (!tracking.route.available) return { kind: 'none', reason: tracking.route.reason };

  const remaining = remainingSeconds({ route: tracking.route.route, now: new Date(now) });
  // Null here is the contract refusing to extrapolate past the route's window.
  // Showing the original duration instead would present a number that was true
  // several minutes ago as the answer to "how long now".
  if (remaining === null) return { kind: 'none', reason: 'route_stale' };

  return {
    kind: 'eta',
    remainingSeconds: remaining,
    distanceMeters: tracking.route.route.distanceMeters,
    arriving: isArriving(remaining),
  };
}

/**
 * What to put where the ETA would have been.
 *
 * Worded for a member of staff, who can act on the difference. `no_destination`
 * sends someone to fix the customer's address; `provider_unavailable` means wait;
 * `origin_stale` means ring the driver. A single "غير متوفر" for all of them
 * would hide which of those three to do.
 */
export const ETA_UNAVAILABLE_LABELS: Record<RouteUnavailableReason | 'route_stale', string> = {
  no_destination: 'لا توجد إحداثيات لعنوان التوصيل، لذلك لا يمكن حساب المسار',
  no_origin: 'لم يصل موقع من تطبيق المندوب بعد',
  origin_stale: 'آخر موقع للمندوب قديم جدًا لحساب مسار منه',
  provider_unavailable: 'خدمة المسارات غير متاحة حاليًا',
  no_route_found: 'لا يوجد طريق بري بين موقع المندوب والعنوان',
  not_configured: 'حساب المسارات غير مُفعّل على الخادم',
  route_stale: 'جارٍ تحديث المسار',
};

/** "٨ دقائق" and the like. Minutes, because nobody acts on seconds. */
export function etaLabel(seconds: number, locale = 'ar-SA'): string {
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return 'أقل من دقيقة';
  return new Intl.RelativeTimeFormat(locale, { numeric: 'always' }).format(minutes, 'minute');
}

/**
 * "٤٢٠ م" under a kilometre, "٤٫٢ كم" over it.
 *
 * Switching units at a kilometre rather than always using one: "0.4 كم" reads as
 * a rounding of something larger, and "4200 م" is a number nobody converts in
 * their head while on the phone.
 */
export function distanceLabel(meters: number, locale = 'ar-SA'): string {
  if (meters < 1_000) {
    return `${new Intl.NumberFormat(locale).format(Math.round(meters))} م`;
  }
  const km = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(meters / 1_000);
  return `${km} كم`;
}

/**
 * The box the map should open at.
 *
 * Returns the points that must be visible rather than a centre and a zoom,
 * because the two ends of a delivery can be four hundred metres or fourteen
 * kilometres apart and any fixed zoom is wrong for one of those. Null when there
 * is nothing to show, which is the signal not to render a map at all - an empty
 * Google map centred on a default is a picture of somewhere the order is not.
 */
export function mapExtent(view: TrackingView): [Coordinates, ...Coordinates[]] | null {
  const [first, ...rest] = [
    ...(view.driver === null ? [] : [view.driver]),
    ...(view.destination === null ? [] : [view.destination]),
    ...view.line,
  ];
  // Typed as non-empty, so the caller reads a centre off it without indexing
  // into a possibly-empty array and asserting its way out.
  return first === undefined ? null : [first, ...rest];
}
