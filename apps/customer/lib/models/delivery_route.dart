/// The road route from the driver to the door, as the server sends it.
///
/// Mirrors `RouteDto` and `RouteResult` in `@jack/contracts`. Everything here is
/// the provider's measurement, forwarded: the metres are along roads, the seconds
/// are the whole journey as priced at [DeliveryRoute.computedAt], and the points
/// are the shape of the drive.
///
/// There is deliberately no straight-line fallback. A phone can trivially measure
/// the crow-flies distance between two coordinates, and putting that number on
/// screen beside a clock would be a promise the customer plans their evening
/// around. When the server could not price the journey this app says so and shows
/// nothing, which is the whole purpose of [RouteUnavailable] carrying a reason.
library;

import 'common.dart';
import 'json.dart';

/// Why there is no route, and so no arrival time.
///
/// Every value maps to one sentence the customer can read. They exist so that a
/// missing arrival time is never a silent gap - a gap reads as "still loading"
/// and invites someone to keep waiting for a number that is not coming.
enum RouteUnavailableReason {
  /// The order has no delivery coordinates, or they failed validation.
  noDestination('no_destination'),

  /// No fix has arrived from the driver's phone yet.
  noOrigin('no_origin'),

  /// The newest fix is too old to price a journey from.
  originStale('origin_stale'),

  /// The routing provider was asked and could not answer.
  providerUnavailable('provider_unavailable'),

  /// The provider answered, and its answer was that there is no road route.
  noRouteFound('no_route_found'),

  /// Routing is switched off for this deployment.
  notConfigured('not_configured'),

  /// The route arrived, and has since aged past [kRouteFreshFor].
  ///
  /// Client-side only; the server never sends this code. It exists because a
  /// route going out of date on screen is a different thing from one that never
  /// arrived, and the sentence for it is "جارٍ التحديث" rather than an apology.
  routeStale('route_stale'),

  /// A reason this build of the app has never heard of.
  ///
  /// A newer server may grow a code this one does not know, and an unparsed enum
  /// is not grounds to break a screen whose whole job is to reassure somebody
  /// waiting at their door.
  unknown('unknown');

  const RouteUnavailableReason(this.wire);

  /// The value the server sends, snake_case as it appears on the wire.
  final String wire;

  static RouteUnavailableReason parse(String? value) {
    for (final RouteUnavailableReason reason in values) {
      if (reason.wire == value) return reason;
    }
    return unknown;
  }

  /// What the customer is told, in place of a time.
  ///
  /// None of these mentions a provider by name or a configuration flag. A
  /// customer cannot act on either; what they can act on is knowing whether the
  /// wait is nearly over, and when the honest answer is "we don't know", these
  /// say so without inventing a cause the customer would blame the driver for.
  String get label => switch (this) {
    noDestination => 'لا يمكن حساب وقت الوصول لعنوان هذا الطلب',
    noOrigin => 'لم يصل موقع السائق بعد',
    originStale => 'آخر موقع للسائق قديم، لذلك لا يمكن حساب وقت الوصول',
    providerUnavailable => 'تعذر حساب وقت الوصول الآن',
    noRouteFound => 'لا يوجد طريق بري بين السائق وعنوانك',
    notConfigured => 'حساب وقت الوصول غير متاح',
    routeStale => 'جارٍ تحديث وقت الوصول',
    unknown => 'وقت الوصول غير معروف الآن',
  };
}

/// One priced journey, with the instant it was priced at.
///
/// [durationSeconds] is the whole drive as the provider estimated it at
/// [computedAt], and not a remaining time. Remaining time is a function of the
/// clock and is derived by `remainingSeconds` in `route_rules.dart`, so this
/// screen and the dispatcher's both count down from the same figure rather than
/// both showing the same stale one.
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

  /// The line to draw, already decoded by the server. No client carries a
  /// polyline decoder, so no two clients can disagree about how to read one.
  final List<Coordinates> points;

  final DateTime computedAt;

  /// When the fix this route started from was taken on the driver's device.
  final DateTime originRecordedAt;
}

/// The route, or the reason there is none. Never a guess.
///
/// A sealed pair rather than a nullable route beside an error string, because
/// this way the dishonest state cannot be built: there is no value here carrying
/// both an arrival time and a failure, and none carrying neither.
sealed class RouteOutcome {
  const RouteOutcome();

  /// A body that cannot be read becomes [RouteUnavailableReason.unknown] rather
  /// than an exception. The route is the part of this screen that is nice to
  /// have; the order's status and the driver's last position beside it are what
  /// the customer actually opened the screen for, and neither should fall over
  /// because a routing provider changed a field name.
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
