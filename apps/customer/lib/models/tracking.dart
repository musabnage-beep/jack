import 'common.dart';
import 'delivery_route.dart';
import 'json.dart';

/// Where the driver was, and when.
///
/// Mirrors `DriverLocationDto`. Note what a customer is not sent: no courier id,
/// no phone number, no vehicle, no accuracy figure. A map needs a point and a
/// time, and the rest would be handing out an employee's whereabouts to whoever
/// happened to order a bag of rice.
///
/// [recordedAt] is when the driver's GPS chip took the reading. It is not when
/// the server wrote it and not when this app received it, and the gap between
/// those instants is precisely the staleness the customer is owed. Nothing in
/// this app may substitute one for another.
class DriverLocation {
  const DriverLocation({
    required this.latitude,
    required this.longitude,
    required this.recordedAt,
    this.heading,
    this.speed,
  });

  final double latitude;
  final double longitude;

  /// Degrees clockwise from true north, for rotating the marker. Null when the
  /// driver's phone could not tell - a stationary handset reports no heading,
  /// and 0 would point it due north, which is a different claim.
  final double? heading;

  /// Metres per second. Null if the platform did not report it.
  final double? speed;

  final DateTime recordedAt;

  factory DriverLocation.fromJson(Map<String, Object?> json) => DriverLocation(
    latitude: json.decimal('latitude'),
    longitude: json.decimal('longitude'),
    heading: (json['heading'] as num?)?.toDouble(),
    speed: (json['speed'] as num?)?.toDouble(),
    recordedAt: json.dateTime('recordedAt'),
  );

  /// How long ago the reading was taken, against [now].
  ///
  /// Clamped at zero. A phone whose clock runs a minute fast would otherwise
  /// produce a negative age and, with it, a screen claiming a fix from the
  /// future - so a reading that appears not to have happened yet is shown as
  /// having just happened, which is the closest true statement available.
  Duration ageAt(DateTime now) {
    final Duration elapsed = now.toUtc().difference(recordedAt.toUtc());
    return elapsed.isNegative ? Duration.zero : elapsed;
  }

  /// Whether [other] is a later reading than this one.
  ///
  /// The comparison is on the instant the fix was *taken*, never on the order
  /// the packets arrived in. A driver's phone flushing a queue after a dead spot
  /// delivers older fixes behind newer ones as a matter of course, and a screen
  /// that trusted arrival order would jump the marker backwards down the street.
  bool isOlderThan(DriverLocation other) =>
      recordedAt.toUtc().isBefore(other.recordedAt.toUtc());
}

/// Everything the tracking view needs, including the answer "not right now".
///
/// Mirrors `OrderTrackingDto`. One shape for the REST read a screen does when it
/// opens and for the socket events that follow, so a customer whose connection
/// drops mid-delivery sees the map redraw rather than disappear.
///
/// [isTracking] is the server's word, and it is deliberately not derived from
/// [location] being present. A delivered order keeps its last position in the
/// database; the flag is what stops the customer's map, and this app obeys it
/// rather than guessing from what it can see.
class OrderTracking {
  const OrderTracking({
    required this.orderId,
    required this.isTracking,
    required this.staleAfter,
    this.driverName,
    this.location,
    this.destination,
    this.route = const RouteUnavailable(RouteUnavailableReason.unknown),
  });

  final String orderId;
  final bool isTracking;

  /// The driver's own first name, for "محمد في الطريق إليك". Null when the
  /// window is shut.
  final String? driverName;

  final DriverLocation? location;

  /// Where the order is going, so the map can draw the other end of the journey.
  ///
  /// Null for a pickup order, and null for a delivery whose saved coordinates
  /// failed the server's own validation - it would rather send nothing than a
  /// point this app would pin in the Atlantic. Null means the driver is drawn
  /// without a destination; it never means substitute the branch or a zero.
  final Coordinates? destination;

  /// The road route from [location] to [destination], or the reason there is
  /// none.
  ///
  /// Always a value and never merely absent, so "we could not price this
  /// journey" is distinguishable from "nobody has tried" - and so this app is
  /// never left with a gap it might fill with an estimate of its own.
  ///
  /// It arrives only on the REST read. The socket carries positions, so a route
  /// held here goes out of date between reads and `remainingSeconds` is what
  /// notices; see `kRoutePollInterval` in the controller.
  final RouteOutcome route;

  /// How old a fix may be before it must be presented as a last-known position
  /// rather than a live one. Sent by the server so the rule lives in one place.
  final Duration staleAfter;

  /// The shut window, for a screen that has nothing to show yet.
  static OrderTracking idle(String orderId) => OrderTracking(
    orderId: orderId,
    isTracking: false,
    staleAfter: defaultStaleAfter,
  );

  /// The fallback when the server does not say. Matches `LOCATION_STALE_AFTER_MS`
  /// in `@jack/contracts`, which is one and a half times the driver's heartbeat -
  /// long enough that a single missed report is not called a fault.
  static const Duration defaultStaleAfter = Duration(seconds: 90);

  factory OrderTracking.fromJson(Map<String, Object?> json) {
    final Map<String, Object?>? location = json.objOrNull('location');
    final bool isTracking = json.boolean('isTracking');

    return OrderTracking(
      orderId: json.str('orderId'),
      isTracking: isTracking,
      driverName: json.strOrNull('driverName'),
      // Belt and braces with the server, which already nulls the position when
      // the window is shut. Drawing a marker for an order that is no longer
      // being delivered is the one mistake this screen must not make, so it is
      // refused in both places rather than trusted in one.
      location: (isTracking && location != null)
          ? DriverLocation.fromJson(location)
          : null,
      destination: json.objOrNull('destination') == null
          ? null
          : Coordinates.fromJson(json.obj('destination')),
      route: RouteOutcome.fromJson(json.objOrNull('route')),
      staleAfter: Duration(
        milliseconds: json.integerOr(
          'staleAfterMs',
          defaultStaleAfter.inMilliseconds,
        ),
      ),
    );
  }

  /// Whether the newest fix is old enough that the screen must say so.
  ///
  /// True when there is no fix at all: tracking has started and nothing has
  /// arrived, which is exactly the case where implying the driver is at some
  /// particular place would be an invention.
  bool isStaleAt(DateTime now) {
    final DriverLocation? fix = location;
    return fix == null || fix.ageAt(now) >= staleAfter;
  }

  /// [clearLocation] drops the drawn route with the fix, and not as a
  /// convenience. The line's first point *is* where the driver was, so keeping it
  /// would put back on screen exactly what clearing the position was meant to
  /// remove - and would do it in the one case, the window shutting, where that
  /// matters most.
  OrderTracking copyWith({
    bool? isTracking,
    String? driverName,
    DriverLocation? location,
    Coordinates? destination,
    RouteOutcome? route,
    bool clearLocation = false,
  }) => OrderTracking(
    orderId: orderId,
    isTracking: isTracking ?? this.isTracking,
    driverName: driverName ?? this.driverName,
    location: clearLocation ? null : (location ?? this.location),
    destination: destination ?? this.destination,
    route: clearLocation
        ? const RouteUnavailable(RouteUnavailableReason.noOrigin)
        : (route ?? this.route),
    staleAfter: staleAfter,
  );
}
