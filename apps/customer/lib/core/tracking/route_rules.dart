/// The server's routing rules, transcribed.
///
/// Mirrors `routing-rules.ts` in `@jack/contracts`, and inherits its one
/// governing idea: an arrival time is the easiest thing in this system to fake
/// convincingly, so every function here exists to make the honest answer the easy
/// one to render. A customer told ten minutes who waits forty is worse off than a
/// customer told nothing.
///
/// Copied rather than fetched, for the same reason the staleness rule already is:
/// the moment this matters most is the moment nothing is arriving from the server,
/// and a rule the phone has to ask for is a rule it cannot apply then.
///
/// None of it grants anything. The server validated the destination before it
/// sent one, priced the route itself, and refuses to route from a fix it
/// considers too old. These are the same decisions arriving at the widget so the
/// screen can explain itself without a round trip.
library;

import 'dart:math' as math;

import '../../models/common.dart';
import '../../models/delivery_route.dart';
import '../../models/tracking.dart';

/* ------------------------------- coordinates ------------------------------- */

/// The bounding box of the Kingdom, generously drawn.
///
/// Not a coverage check - coverage is a per-branch radius the business sets, and
/// the server owns it. This box answers a blunter question: is this coordinate a
/// real place in the country we operate in, or is it a bug?
const double kMinServiceLatitude = 15.5;
const double kMaxServiceLatitude = 32.5;
const double kMinServiceLongitude = 34.0;
const double kMaxServiceLongitude = 56.5;

/// How close to (0, 0) still counts as "nobody filled this in".
///
/// A kilometre, because a float that lost precision rather than its whole value
/// lands near the origin rather than exactly on it, and there is no real address
/// within a thousand kilometres of that point to protect.
const double kPlaceholderToleranceMeters = 1000;

/// Whether a coordinate pair is a place, or a bug that looks like one.
///
/// The customer is never shown which of the four failures happened - the sentence
/// they get comes from the route's own reason, and "your address has no location
/// saved" is a thing for the branch to fix rather than for them to read on a
/// tracking screen. The check runs anyway, because the server and this app
/// disagreeing about what is drawable should end with nothing drawn, not with a
/// pin in the Atlantic.
bool isServiceableCoordinate(Coordinates point) {
  final double latitude = point.latitude;
  final double longitude = point.longitude;

  if (!latitude.isFinite || !longitude.isFinite) return false;

  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    return false;
  }

  // Null island: an unset column, a failed parse and a zero-initialised struct
  // all produce it, and it sits inside the valid range, which is exactly why the
  // range check above does not catch it.
  if (_metersApart(0, 0, latitude, longitude) <= kPlaceholderToleranceMeters) {
    return false;
  }

  return latitude >= kMinServiceLatitude &&
      latitude <= kMaxServiceLatitude &&
      longitude >= kMinServiceLongitude &&
      longitude <= kMaxServiceLongitude;
}

/// Great-circle metres. Only ever used against (0, 0) above - never to measure a
/// journey, which is the provider's job and is measured along roads.
int _metersApart(
  double fromLatitude,
  double fromLongitude,
  double toLatitude,
  double toLongitude,
) {
  const double earthRadiusMeters = 6371000;
  double toRadians(double degrees) => degrees * math.pi / 180;

  final double dLat = toRadians(toLatitude - fromLatitude);
  final double dLon = toRadians(toLongitude - fromLongitude);
  final double lat1 = toRadians(fromLatitude);
  final double lat2 = toRadians(toLatitude);

  final double a =
      math.pow(math.sin(dLat / 2), 2) +
      math.pow(math.sin(dLon / 2), 2) * math.cos(lat1) * math.cos(lat2);

  return (2 * earthRadiusMeters * math.asin(math.sqrt(a))).round();
}

/* -------------------------------- freshness -------------------------------- */

/// How long a computed route may be presented as current.
///
/// Sixty seconds, deliberately close to the driver's heartbeat: a route is only
/// as current as the position it started from, so there is no point treating it
/// as fresher than the fixes feeding it.
const Duration kRouteFreshFor = Duration(seconds: 60);

/// Below this, stop counting minutes and say the driver is arriving.
///
/// Ninety seconds of a provider's estimate is inside its own error bar, and a
/// countdown that precise invites a customer to watch it rather than believe it.
const Duration kArrivingWithin = Duration(seconds: 90);

bool isRouteFresh({
  required DateTime computedAt,
  required DateTime now,
  Duration freshFor = kRouteFreshFor,
}) {
  final Duration age = now.toUtc().difference(computedAt.toUtc());
  return !age.isNegative && age <= freshFor;
}

/// Seconds still to go, or null when the route is too old to count down from.
///
/// Plain subtraction against the route's own clock. A route priced 40 seconds ago
/// with a ten-minute duration has 9m20s left, because 40 seconds have in fact
/// passed - arithmetic, not estimation, and the only derivation permitted here.
///
/// Floors at zero rather than going negative: a route whose time is used up means
/// the driver should be arriving, and a negative countdown would be a clock bug
/// on display.
///
/// The null is the important case. Counting down from a four-minute-old route
/// produces a number that looks live, moves like it is live, and is wrong.
int? remainingSeconds({
  required DeliveryRoute route,
  required DateTime now,
  Duration freshFor = kRouteFreshFor,
}) {
  if (!isRouteFresh(
    computedAt: route.computedAt,
    now: now,
    freshFor: freshFor,
  )) {
    return null;
  }

  final int elapsed = now
      .toUtc()
      .difference(route.computedAt.toUtc())
      .inSeconds;
  final int remaining = route.durationSeconds - elapsed;
  return remaining < 0 ? 0 : remaining;
}

bool isArriving(int? remaining) =>
    remaining != null && remaining <= kArrivingWithin.inSeconds;

/* --------------------------------- reading --------------------------------- */

/// The arrival time to show, or the reason there is none.
///
/// One function, because the two halves must never disagree: there is no path
/// through this that returns both a countdown and a failure, and none that
/// returns neither. A screen that rendered "no arrival time" as an empty space
/// would read as "still loading" and leave a customer waiting for a number that
/// is not coming.
sealed class EtaView {
  const EtaView();

  factory EtaView.of(RouteOutcome outcome, DateTime now) {
    switch (outcome) {
      case RouteUnavailable(:final RouteUnavailableReason reason):
        return EtaMissing(reason);
      case RouteAvailable(:final DeliveryRoute route):
        final int? remaining = remainingSeconds(route: route, now: now);
        if (remaining == null) {
          return const EtaMissing(RouteUnavailableReason.routeStale);
        }
        return EtaKnown(
          remainingSeconds: remaining,
          distanceMeters: route.distanceMeters,
        );
    }
  }
}

final class EtaKnown extends EtaView {
  const EtaKnown({
    required this.remainingSeconds,
    required this.distanceMeters,
  });

  final int remainingSeconds;

  /// Metres along the road, as the provider measured them.
  final int distanceMeters;

  bool get arriving => isArriving(remainingSeconds);
}

final class EtaMissing extends EtaView {
  const EtaMissing(this.reason);

  final RouteUnavailableReason reason;
}

/* ---------------------------------- the map --------------------------------- */

/// Everything the tracking card draws, with every decision already made.
///
/// A plain value with no plugin types in it, so every rule below is checkable in
/// a unit test with no map surface, no Google key and no device: a delivered
/// order, a cancelled one, a driver reassigned mid-journey, a destination at
/// (0, 0), a provider that refused to answer.
///
/// Three rules live here rather than in the widget, because all three are ways a
/// map lies:
///
/// 1. Nothing is drawn unless the server says the window is open. A delivered
///    order keeps its last position in the database, and a marker left on screen
///    after the handover is both a customer waiting for somebody who has gone and
///    a courier's whereabouts shown to a stranger.
/// 2. A coordinate that fails validation is dropped, not pinned. There is no
///    substitute - not the branch, not the city centre, not a zero - because a
///    pin is read as a fact about where somebody is.
/// 3. The line is the provider's shape or it is nothing. Joining the two pins
///    with a straight stroke would look like a measurement, and it would be one
///    this app invented.
class TrackingMapView {
  const TrackingMapView._({
    required this.driver,
    required this.destination,
    required this.line,
    required this.eta,
  });

  /// Nothing to draw at all: no window, or no fix inside one.
  static const TrackingMapView hidden = TrackingMapView._(
    driver: null,
    destination: null,
    line: <Coordinates>[],
    eta: EtaMissing(RouteUnavailableReason.noOrigin),
  );

  /// Decides what is safe to draw from one snapshot and the clock.
  ///
  /// [tracking] is null before the first read lands, which is not an error and
  /// not an empty map - it is a card that has not appeared yet.
  factory TrackingMapView.of({
    required OrderTracking? tracking,
    required DateTime now,
  }) {
    if (tracking == null || !tracking.isTracking) return hidden;

    final DriverLocation? at = tracking.location;
    final Coordinates? driver = at == null
        ? null
        : Coordinates(latitude: at.latitude, longitude: at.longitude);

    // The driver is the subject of this map. Without a believable fix for them
    // there is nothing worth showing, and a lone destination pin would be a map
    // of the customer's own front door.
    if (driver == null || !isServiceableCoordinate(driver)) return hidden;

    final Coordinates? destination = tracking.destination;
    final RouteOutcome route = tracking.route;

    return TrackingMapView._(
      driver: driver,
      destination: destination != null && isServiceableCoordinate(destination)
          ? destination
          : null,
      line: switch (route) {
        RouteAvailable(route: final DeliveryRoute priced)
            when priced.points.length >= 2 =>
          priced.points,
        _ => const <Coordinates>[],
      },
      eta: EtaView.of(route, now),
    );
  }

  /// Where the driver is, or null when there is nothing to draw.
  final Coordinates? driver;

  /// Where the order is going, or null when the server sent no usable
  /// coordinates for it. The driver is still shown; the other end is not faked.
  final Coordinates? destination;

  /// The provider's road line. Empty rather than invented.
  final List<Coordinates> line;

  final EtaView eta;

  /// Every point the camera must keep in frame.
  ///
  /// Empty when there is nothing to look at, and the widget draws no map at all
  /// in that case. An empty map centred on a default is a picture of somewhere
  /// the order is not.
  List<Coordinates> get framed => <Coordinates>[?driver, ?destination, ...line];

  /// Whether there is a map worth putting on screen.
  bool get isVisible => driver != null;
}
