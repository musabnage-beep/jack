/// The server's routing rules, transcribed.
///
/// Mirrors `routing-rules.ts` in `@jack/contracts`, and inherits its one
/// governing idea: an arrival time is the easiest thing in this system to fake
/// convincingly, so every function here exists to make the honest answer the
/// easy one to render.
///
/// Copied rather than fetched for the same reason the numbers in
/// `tracking_rules.dart` are. A driver in a basement car park still has to be
/// told whether the route on their screen is current, and a rule the phone has
/// to ask permission for is a rule it cannot apply at the moment it matters.
///
/// None of this grants anything. The server validated the destination before it
/// sent one, priced the route itself, and will not route from a fix it considers
/// too old. These are the same decisions arriving at the widget so that the
/// screen can explain itself without a round trip.
library;

import '../../models/delivery_route.dart';
import 'tracking_rules.dart' show distanceMeters;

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

/// What is wrong with a coordinate pair, when something is.
///
/// Four reasons rather than a boolean, because the four want four different
/// sentences. "This address has no location saved" sends a driver to the branch;
/// "this address is outside the area we deliver to" is a different call
/// entirely. Collapsing them into `false` would force every caller to say
/// "موقع غير صالح", which tells the person reading it nothing they can act on.
enum CoordinateProblem {
  /// NaN or infinity, which is a bug rather than a place.
  notFinite,

  /// Outside the valid range for a latitude or a longitude at all.
  outOfRange,

  /// Null island, or close enough. An unset column, not a location.
  placeholder,

  /// A real point on the earth, but not in the country this business delivers in.
  outsideServiceArea;

  String get label => switch (this) {
    notFinite => 'إحداثيات العنوان غير صحيحة.',
    outOfRange => 'إحداثيات العنوان غير صحيحة.',
    placeholder => 'لم يُحفظ موقع لهذا العنوان على الخريطة.',
    outsideServiceArea => 'موقع العنوان خارج نطاق التوصيل.',
  };
}

/// What is wrong with [point], or null when nothing is.
///
/// Null is the good answer, which reads oddly until you notice that every caller
/// wants the problem and not the absence of one.
CoordinateProblem? coordinateProblem(Coordinates point) {
  final double latitude = point.latitude;
  final double longitude = point.longitude;

  if (!latitude.isFinite || !longitude.isFinite) {
    return CoordinateProblem.notFinite;
  }

  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    return CoordinateProblem.outOfRange;
  }

  // Checked before the service area, because a placeholder is a different
  // problem from a real address in the wrong country and deserves its own
  // sentence. (0, 0) would fail both; the driver should hear the useful one.
  if (distanceMeters(0, 0, latitude, longitude) <=
      kPlaceholderToleranceMeters) {
    return CoordinateProblem.placeholder;
  }

  if (latitude < kMinServiceLatitude ||
      latitude > kMaxServiceLatitude ||
      longitude < kMinServiceLongitude ||
      longitude > kMaxServiceLongitude) {
    return CoordinateProblem.outsideServiceArea;
  }

  return null;
}

/// The common case, when the caller has already decided what to say on failure.
bool isServiceableCoordinate(Coordinates point) =>
    coordinateProblem(point) == null;

/* -------------------------------- freshness -------------------------------- */

/// How long a computed route may be presented as current.
///
/// Sixty seconds, deliberately close to this phone's own heartbeat: a route is
/// only as current as the position it started from, so there is no point
/// treating it as fresher than the fixes feeding it.
const Duration kRouteFreshFor = Duration(seconds: 60);

/// Below this, stop counting minutes and say the driver is arriving.
///
/// Ninety seconds of a provider's estimate is inside its own error bar, and a
/// countdown that precise invites someone to watch it rather than believe it.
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
/// Plain subtraction against the route's own clock. A route priced 40 seconds
/// ago with a ten-minute duration has 9m20s left, because 40 seconds have in
/// fact passed - arithmetic, not estimation, and the only derivation permitted
/// here.
///
/// Floors at zero rather than going negative: a route whose time is used up
/// means the driver should be arriving, and a negative countdown would be a
/// clock bug on display.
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
/// One function because the two halves must never disagree: there is no path
/// through this that returns both a countdown and a failure, and none that
/// returns neither. A screen that rendered "no ETA" as an empty space would read
/// as "still loading" and invite a driver to wait for a number that is not
/// coming.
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

/// Everything the order screen's map draws, with every decision already made.
///
/// A plain value with no plugin types in it. The map widget that consumes this has
/// no branches left to get wrong, and - more to the point - every rule below is
/// checkable in a unit test without a map surface, a Google key or a device: a
/// destination at (0, 0), a driver fix the chip has not produced yet, a provider
/// that refused to answer.
///
/// Two rules live here rather than in the widget, because both are ways a map
/// lies:
///
/// 1. A coordinate that fails validation is dropped, not pinned. There is no
///    substitute - not the branch, not the city centre, not a zero - because a pin
///    on a map is read as a fact about where the order is going.
/// 2. If the destination is unusable then the line and the arrival time go with
///    it, whatever the server sent. A route to a door this app will not draw is
///    not a route a driver can act on, and an ETA beside a missing destination
///    invites them to trust the number and ignore the warning.
class DeliveryMapView {
  const DeliveryMapView._({
    required this.driver,
    required this.destination,
    required this.destinationProblem,
    required this.line,
    required this.eta,
  });

  /// Decides what is safe to draw from the three sources that feed the map.
  ///
  /// [driver] is the fix this phone's own chip produced. It is null before the
  /// first one arrives and stays null while location is denied or switched off -
  /// a legitimate state with its own sentence on screen, not an error.
  factory DeliveryMapView.of({
    required Coordinates destination,
    required Coordinates? driver,
    required RouteOutcome route,
    required DateTime now,
  }) {
    final CoordinateProblem? problem = coordinateProblem(destination);
    if (problem != null) {
      return DeliveryMapView._(
        driver: null,
        destination: null,
        destinationProblem: problem,
        line: const <Coordinates>[],
        eta: const EtaMissing(RouteUnavailableReason.noDestination),
      );
    }

    // A line of one point is not a line, and two endpoints joined by this app
    // would be a straight stroke across the city that reads as a measurement.
    // Either the provider's shape is drawn or nothing is.
    final List<Coordinates> line = switch (route) {
      RouteAvailable(route: final DeliveryRoute priced)
          when priced.points.length >= 2 =>
        priced.points,
      _ => const <Coordinates>[],
    };

    return DeliveryMapView._(
      driver: driver != null && isServiceableCoordinate(driver) ? driver : null,
      destination: destination,
      destinationProblem: null,
      line: line,
      eta: EtaView.of(route, now),
    );
  }

  /// Where the driver is, or null when there is no fix worth drawing.
  final Coordinates? driver;

  /// Where the order is going, or null when the saved coordinates are unusable.
  final Coordinates? destination;

  /// Why there is no destination pin, when there is none. Null when all is well.
  final CoordinateProblem? destinationProblem;

  /// The provider's road line. Empty rather than invented.
  final List<Coordinates> line;

  final EtaView eta;

  /// Every point the camera must keep in frame.
  ///
  /// Empty when there is nothing to look at, and the widget draws no map at all in
  /// that case. An empty map centred on a default is a picture of somewhere the
  /// order is not.
  List<Coordinates> get framed => <Coordinates>[?driver, ?destination, ...line];
}
