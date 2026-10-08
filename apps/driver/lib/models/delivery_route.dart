/// The road route to the door, as the server sends it.
///
/// Mirrors `RouteDto` and `RouteResult` in `@jack/contracts`. Nothing in this
/// file computes a route: the shape of the line, the metres and the seconds all
/// come from the provider the server talked to, and this app's whole job is to
/// draw them or to say honestly that there is nothing to draw.
///
/// There is deliberately no straight-line fallback here. A phone could trivially
/// measure the crow-flies distance between two coordinates - `distanceMeters` in
/// `tracking_rules.dart` already does - and putting that number on screen beside
/// the word "المسافة" would be a lie a driver would plan around. When the server
/// could not price the journey, the reason is shown instead.
library;

import 'json.dart';

/// A point on the earth. Mirrors `coordinatesSchema`.
class Coordinates {
  const Coordinates({required this.latitude, required this.longitude});

  factory Coordinates.fromJson(Map<String, Object?> json) => Coordinates(
    latitude: json.decimal('latitude'),
    longitude: json.decimal('longitude'),
  );

  final double latitude;
  final double longitude;

  @override
  bool operator ==(Object other) =>
      other is Coordinates &&
      other.latitude == latitude &&
      other.longitude == longitude;

  @override
  int get hashCode => Object.hash(latitude, longitude);

  @override
  String toString() => 'Coordinates($latitude, $longitude)';
}

/// Why there is no route to show. Mirrors `RouteUnavailableReason`.
///
/// Each of these is a different sentence on screen, because each is a different
/// thing for the driver to do about it: a destination with no coordinates is the
/// branch's record to fix, a quiet handset is the driver's own GPS to check, and
/// an unreachable provider is something to ignore and drive anyway.
enum RouteUnavailableReason {
  /// The order has no delivery coordinates, or they failed validation.
  noDestination('no_destination'),

  /// No fix has reached the server for this driver yet.
  noOrigin('no_origin'),

  /// The newest fix the server holds is too old to route from.
  originStale('origin_stale'),

  /// The provider was asked and could not answer: network, quota, 5xx.
  providerUnavailable('provider_unavailable'),

  /// The provider answered, and its answer was that there is no road route.
  noRouteFound('no_route_found'),

  /// Routing is switched off for this deployment, or has no API key.
  notConfigured('not_configured'),

  /// The route arrived, and has since aged past `kRouteFreshFor`.
  ///
  /// Client-side only; the server never sends this code. It is in the same enum
  /// as the server's reasons because it means the same thing to the screen -
  /// there is no arrival time to show - and a separate type for it would let a
  /// caller handle the six and forget the seventh.
  routeStale('route_stale'),

  /// A reason this build of the app has never heard of.
  ///
  /// A newer server may name a failure this app does not know. That must cost
  /// the explanatory sentence and nothing else: an unparsed enum is not grounds
  /// to fail the order screen a driver is standing in a stairwell reading.
  unknown('unknown');

  const RouteUnavailableReason(this.wire);

  final String wire;

  static RouteUnavailableReason parse(String? value) {
    for (final RouteUnavailableReason reason in values) {
      if (reason.wire == value) return reason;
    }
    return unknown;
  }

  /// What to put on screen in place of an arrival time.
  String get label => switch (this) {
    noDestination => 'لا توجد إحداثيات لعنوان التوصيل، لذلك لا يمكن رسم المسار',
    noOrigin => 'لم يصل موقعك إلى الخادم بعد',
    originStale => 'آخر موقع وصل منك قديم جدًا لحساب مسار منه',
    providerUnavailable => 'خدمة المسارات غير متاحة حاليًا',
    noRouteFound => 'لا يوجد طريق بري بين موقعك والعنوان',
    notConfigured => 'حساب المسارات غير مُفعّل',
    routeStale => 'جارٍ تحديث المسار',
    unknown => 'لا يمكن حساب المسار الآن',
  };
}

/// A road route from the driver's last fix to the door.
///
/// [durationSeconds] is the whole journey as priced at [computedAt], not a
/// remaining time. Remaining time is a function of the clock and is derived by
/// `remainingSeconds` in `route_rules.dart`, so the countdown on this screen
/// moves between reads instead of sitting on a number that was true once.
class DeliveryRoute {
  const DeliveryRoute({
    required this.distanceMeters,
    required this.durationSeconds,
    required this.points,
    required this.computedAt,
    required this.originRecordedAt,
  });

  factory DeliveryRoute.fromJson(Map<String, Object?> json) => DeliveryRoute(
    distanceMeters: json.integer('distanceMeters'),
    durationSeconds: json.integer('durationSeconds'),
    points: json.list('points', Coordinates.fromJson),
    computedAt: json.dateTime('computedAt'),
    originRecordedAt: json.dateTime('originRecordedAt'),
  );

  /// Metres along the road, not as the crow flies.
  final int distanceMeters;

  /// Seconds for the whole journey, as estimated at [computedAt].
  final int durationSeconds;

  /// The line to draw, already decoded by the server.
  final List<Coordinates> points;

  final DateTime computedAt;

  /// When the fix this route started from was taken on the phone.
  final DateTime originRecordedAt;
}

/// The route, or the reason there isn't one. Never a guess.
///
/// Sealed rather than a nullable [DeliveryRoute] beside a nullable reason,
/// because the sealed pair makes the dishonest states unrepresentable: no value
/// of this type carries both a route and a failure, and none carries neither.
sealed class RouteOutcome {
  const RouteOutcome();

  /// Reads the server's discriminated result.
  ///
  /// A body that cannot be read becomes [RouteUnavailableReason.unknown] rather
  /// than an exception. The route is the one part of this screen that is purely
  /// nice to have; the address and the phone number beside it are not, and a
  /// malformed `route` must not take them down with it.
  factory RouteOutcome.fromJson(Map<String, Object?>? json) {
    if (json == null) {
      return const RouteUnavailable(RouteUnavailableReason.unknown);
    }
    if (json.boolean('available')) {
      try {
        return RouteAvailable(DeliveryRoute.fromJson(json.obj('route')));
      } on Object catch (_) {
        return const RouteUnavailable(RouteUnavailableReason.unknown);
      }
    }
    return RouteUnavailable(
      RouteUnavailableReason.parse(json.strOrNull('reason')),
    );
  }
}

final class RouteAvailable extends RouteOutcome {
  const RouteAvailable(this.route);

  final DeliveryRoute route;
}

final class RouteUnavailable extends RouteOutcome {
  const RouteUnavailable(this.reason);

  final RouteUnavailableReason reason;
}

/// The routing half of `GET /orders/:id/tracking`, read from the whole reply.
///
/// Only the `route` field is taken, and that is the whole point of this function
/// existing instead of a full transcription of `OrderTrackingDto`. The reply also
/// carries `destination`, `location` and `isTracking`, and the driver app has a
/// better source for all three: the address snapshot it is already displaying,
/// the fix its own chip just produced, and the order's own status. Parsing them
/// here would create a second answer to each question that could disagree with
/// the first. The server is asked only for the one thing the phone cannot know -
/// what a routing provider said this drive is.
RouteOutcome readRoute(Map<String, Object?> json) =>
    RouteOutcome.fromJson(json.objOrNull('route'));
