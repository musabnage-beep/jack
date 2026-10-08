import 'package:flutter_test/flutter_test.dart';
import 'package:jack_customer/core/tracking/route_rules.dart';
import 'package:jack_customer/models/common.dart';
import 'package:jack_customer/models/delivery_route.dart';
import 'package:jack_customer/models/tracking.dart';

import '../../support/tracking_fixtures.dart';

/// One snapshot, decided at one instant.
///
/// Everything a test wants to vary - the window, whether a fix exists, where it
/// is, whether a door was sent, whether the provider answered, and what time it
/// is - is a named argument here, so each test below is a single line of setup
/// and one claim.
TrackingMapView viewOf({
  bool isTracking = true,
  int? fixAtSecond = 0,
  Map<String, Object?>? location,
  Map<String, Object?>? destination,
  Map<String, Object?>? route,
  int nowSecond = 0,
}) {
  final Map<String, Object?> json = trackingJson(
    isTracking: isTracking,
    fixAtSecond: fixAtSecond,
    destination: destination,
    route: route,
  );
  if (location != null) json['location'] = location;

  return TrackingMapView.of(
    tracking: OrderTracking.fromJson(json),
    now: at(nowSecond),
  );
}

/// A priced route, unwrapped from the union, for the arithmetic tests.
DeliveryRoute pricedRoute({
  int distanceMeters = 4000,
  int durationSeconds = 600,
  int computedAtSecond = 0,
}) {
  final RouteOutcome outcome = RouteOutcome.fromJson(
    routeJson(
      distanceMeters: distanceMeters,
      durationSeconds: durationSeconds,
      computedAtSecond: computedAtSecond,
    ),
  );
  return (outcome as RouteAvailable).route;
}

const Coordinates nullIsland = Coordinates(latitude: 0, longitude: 0);

void main() {
  group('whether a coordinate is a place', () {
    test('a real point inside the Kingdom is drawable', () {
      expect(
        isServiceableCoordinate(
          const Coordinates(latitude: baseLatitude, longitude: baseLongitude),
        ),
        isTrue,
      );
    });

    test('null island is refused, though it is inside every valid range', () {
      // An unset column, a failed parse and a zero-initialised struct all land
      // here, which is why the latitude/longitude bounds cannot catch it.
      expect(isServiceableCoordinate(nullIsland), isFalse);
    });

    test('a float that lost precision near the origin is refused too', () {
      // A kilometre of tolerance, because a mangled coordinate lands near (0, 0)
      // rather than exactly on it - and there is no address within a thousand
      // kilometres of that point to protect.
      expect(
        isServiceableCoordinate(
          const Coordinates(latitude: 0.001, longitude: 0.001),
        ),
        isFalse,
      );
      expect(kPlaceholderToleranceMeters, 1000);
    });

    test('a real place in another country is refused', () {
      // Paris is a valid coordinate and a bug. The Kingdom's bounding box is the
      // only thing that can tell those apart.
      expect(
        isServiceableCoordinate(
          const Coordinates(latitude: 48.8566, longitude: 2.3522),
        ),
        isFalse,
      );
    });

    test('the service area includes its own edges', () {
      // Inclusive on purpose: a branch sited on the border should not have its
      // deliveries become undrawable.
      expect(
        isServiceableCoordinate(
          const Coordinates(
            latitude: kMinServiceLatitude,
            longitude: kMinServiceLongitude,
          ),
        ),
        isTrue,
      );
      expect(
        isServiceableCoordinate(
          const Coordinates(
            latitude: kMaxServiceLatitude,
            longitude: kMaxServiceLongitude,
          ),
        ),
        isTrue,
      );
      expect(
        isServiceableCoordinate(
          const Coordinates(
            latitude: kMinServiceLatitude - 0.1,
            longitude: kMinServiceLongitude,
          ),
        ),
        isFalse,
      );
    });

    test('an impossible number is refused rather than wrapped', () {
      expect(
        isServiceableCoordinate(
          const Coordinates(latitude: 91, longitude: 46.6753),
        ),
        isFalse,
      );
      expect(
        isServiceableCoordinate(
          const Coordinates(latitude: 24.7136, longitude: 181),
        ),
        isFalse,
      );
    });

    test('a non-finite number is refused before anything is measured', () {
      // double.nan compares false against every bound, so the range check alone
      // would let it through and the map plugin would be handed it.
      expect(
        isServiceableCoordinate(
          Coordinates(latitude: double.nan, longitude: baseLongitude),
        ),
        isFalse,
      );
      expect(
        isServiceableCoordinate(
          Coordinates(latitude: baseLatitude, longitude: double.infinity),
        ),
        isFalse,
      );
    });
  });

  group('route freshness', () {
    test('a route stays current for the minute after it was priced', () {
      expect(
        isRouteFresh(computedAt: at(0), now: at(59), freshFor: kRouteFreshFor),
        isTrue,
      );
      expect(isRouteFresh(computedAt: at(0), now: at(60)), isTrue);
      expect(isRouteFresh(computedAt: at(0), now: at(61)), isFalse);
      expect(kRouteFreshFor, const Duration(seconds: 60));
    });

    test('a route stamped in the future is not treated as extra fresh', () {
      // A server clock a minute ahead would otherwise buy its routes two
      // minutes of apparent currency instead of one.
      expect(isRouteFresh(computedAt: at(60), now: at(0)), isFalse);
    });
  });

  group('how long is left', () {
    test('is the duration minus the time since it was measured', () {
      // Arithmetic, not estimation: 40 seconds have in fact passed.
      expect(remainingSeconds(route: pricedRoute(), now: at(40)), 600 - 40);
    });

    test('is null once the route is too old to count down from', () {
      // The important case. Counting on from a four-minute-old route produces a
      // number that looks live, moves like it is live, and is wrong.
      expect(remainingSeconds(route: pricedRoute(), now: at(240)), isNull);
    });

    test('floors at zero rather than counting past the arrival', () {
      expect(
        remainingSeconds(
          route: pricedRoute(durationSeconds: 30, computedAtSecond: 0),
          now: at(45),
        ),
        0,
      );
    });

    test('"arriving" starts a minute and a half out, and not before', () {
      expect(isArriving(kArrivingWithin.inSeconds), isTrue);
      expect(isArriving(kArrivingWithin.inSeconds + 1), isFalse);
      expect(kArrivingWithin, const Duration(seconds: 90));
    });

    test('a wait nobody could compute is not "arriving"', () {
      // The one null that must not read as good news.
      expect(isArriving(null), isFalse);
    });
  });

  group('the arrival time the customer is shown', () {
    test('is a countdown and a road distance when the route is fresh', () {
      final EtaView eta = EtaView.of(
        RouteOutcome.fromJson(routeJson()),
        at(40),
      );

      expect(eta, isA<EtaKnown>());
      final EtaKnown known = eta as EtaKnown;
      expect(known.remainingSeconds, 560);
      expect(known.distanceMeters, 4000);
      expect(known.arriving, isFalse);
    });

    test('says "arriving" instead of a number inside the last 90 seconds', () {
      final EtaKnown known =
          EtaView.of(
                RouteOutcome.fromJson(routeJson(durationSeconds: 60)),
                at(0),
              )
              as EtaKnown;

      expect(known.arriving, isTrue);
    });

    test('becomes a stale route rather than a frozen countdown', () {
      final EtaView eta = EtaView.of(
        RouteOutcome.fromJson(routeJson()),
        at(300),
      );

      expect(
        eta,
        isA<EtaMissing>().having(
          (EtaMissing missing) => missing.reason,
          'reason',
          RouteUnavailableReason.routeStale,
        ),
      );
    });

    test('carries the server\'s own reason when there is no route', () {
      // Each of these has its own sentence on screen, and none of them is an
      // empty space - which would read as "still loading" and leave a customer
      // waiting for a number that is not coming.
      for (final RouteUnavailableReason reason in <RouteUnavailableReason>[
        RouteUnavailableReason.noDestination,
        RouteUnavailableReason.noOrigin,
        RouteUnavailableReason.originStale,
        RouteUnavailableReason.providerUnavailable,
        RouteUnavailableReason.noRouteFound,
        RouteUnavailableReason.notConfigured,
      ]) {
        final EtaView eta = EtaView.of(
          RouteOutcome.fromJson(routeUnavailableJson(reason.wire)),
          at(0),
        );

        expect(eta, isA<EtaMissing>());
        expect((eta as EtaMissing).reason, reason);
        expect(reason.label, isNotEmpty);
      }
    });

    test('a reason this build has never heard of still says something', () {
      // A server that gains a seventh code must not produce a blank line on an
      // app that has not been updated.
      final EtaMissing eta =
          EtaView.of(
                RouteOutcome.fromJson(routeUnavailableJson('quantum_traffic')),
                at(0),
              )
              as EtaMissing;

      expect(eta.reason, RouteUnavailableReason.unknown);
      expect(eta.reason.label, isNotEmpty);
    });
  });

  group('what the map draws', () {
    test(
      'the driver, the door and the provider\'s line, when all are real',
      () {
        final TrackingMapView view = viewOf(
          destination: coordinatesJson(),
          route: routeJson(),
        );

        expect(view.isVisible, isTrue);
        expect(
          view.driver,
          const Coordinates(latitude: baseLatitude, longitude: baseLongitude),
        );
        expect(
          view.destination,
          const Coordinates(latitude: doorLatitude, longitude: doorLongitude),
        );
        expect(view.line, hasLength(2));
        expect(view.eta, isA<EtaKnown>());
      },
    );

    test('nothing at all before the first read lands', () {
      // Not an empty map centred on a default - a card that has not appeared.
      final TrackingMapView view = TrackingMapView.of(
        tracking: null,
        now: at(0),
      );

      expect(view.isVisible, isFalse);
      expect(view.framed, isEmpty);
    });

    test('nothing once the server says the window is shut', () {
      // Delivered, cancelled, or reassigned to another driver: the database
      // keeps the last position, and the flag is what stops the map. A marker
      // left on screen is a customer waiting for somebody who has gone.
      final TrackingMapView view = viewOf(
        isTracking: false,
        destination: coordinatesJson(),
        route: routeJson(),
      );

      expect(view.isVisible, isFalse);
      expect(view.destination, isNull);
      expect(view.line, isEmpty);
      expect(view.framed, isEmpty);
    });

    test('nothing in the seconds before the first fix arrives', () {
      // A real state, not a missing one: the order has left the branch and the
      // driver's phone has not reported yet.
      final TrackingMapView view = viewOf(
        fixAtSecond: null,
        destination: coordinatesJson(),
      );

      expect(view.isVisible, isFalse);
      expect(
        view.eta,
        isA<EtaMissing>().having(
          (EtaMissing missing) => missing.reason,
          'reason',
          RouteUnavailableReason.noOrigin,
        ),
      );
    });

    test('nothing when the driver\'s own fix is a placeholder', () {
      // The driver is the subject of this map. A lone destination pin would be a
      // map of the customer's own front door.
      final TrackingMapView view = viewOf(
        location: <String, Object?>{
          ...locationJson(),
          'latitude': 0.0,
          'longitude': 0.0,
        },
        destination: coordinatesJson(),
        route: routeJson(),
      );

      expect(view.isVisible, isFalse);
      expect(view.framed, isEmpty);
    });

    test('nothing when the driver\'s fix is outside the country', () {
      final TrackingMapView view = viewOf(
        location: <String, Object?>{
          ...locationJson(),
          'latitude': 48.8566,
          'longitude': 2.3522,
        },
        destination: coordinatesJson(),
      );

      expect(view.isVisible, isFalse);
    });

    test('the driver alone when the order has no door to drive to', () {
      // A pickup order. The map is still worth showing; the other end is not
      // invented.
      final TrackingMapView view = viewOf();

      expect(view.isVisible, isTrue);
      expect(view.destination, isNull);
      expect(view.framed, hasLength(1));
    });

    test('the driver alone when the saved door is a placeholder', () {
      // Not the branch, not the city centre, not a zero. A pin is read as a fact
      // about where somebody is.
      final TrackingMapView view = viewOf(
        destination: coordinatesJson(latitude: 0, longitude: 0),
      );

      expect(view.isVisible, isTrue);
      expect(view.destination, isNull);
    });

    test('the driver alone when the saved door is in another country', () {
      final TrackingMapView view = viewOf(
        destination: coordinatesJson(latitude: 48.8566, longitude: 2.3522),
      );

      expect(view.isVisible, isTrue);
      expect(view.destination, isNull);
    });

    test('no line at all when the provider refused to answer', () {
      // Joining the two pins with a straight stroke would look like a
      // measurement, and it would be one this app invented.
      final TrackingMapView view = viewOf(
        destination: coordinatesJson(),
        route: routeUnavailableJson('provider_unavailable'),
      );

      expect(view.isVisible, isTrue);
      expect(view.destination, isNotNull);
      expect(view.line, isEmpty);
      expect(
        view.eta,
        isA<EtaMissing>().having(
          (EtaMissing missing) => missing.reason,
          'reason',
          RouteUnavailableReason.providerUnavailable,
        ),
      );
    });

    test('no line from a single point, which is not a shape', () {
      final TrackingMapView view = viewOf(
        destination: coordinatesJson(),
        route: routeJson(points: <Map<String, Object?>>[coordinatesJson()]),
      );

      expect(view.line, isEmpty);
      // The route is still priced, so the arrival time survives the unusable
      // shape: the two are separate claims from the provider.
      expect(view.eta, isA<EtaKnown>());
    });

    test('a stale route still draws its line, and says the time is unknown', () {
      // The shape of the road has not changed in four minutes. The arrival time
      // has.
      final TrackingMapView view = viewOf(
        destination: coordinatesJson(),
        route: routeJson(),
        nowSecond: 300,
      );

      expect(view.line, hasLength(2));
      expect(view.eta, isA<EtaMissing>());
    });

    test('the pin follows the driver from one fix to the next', () {
      final TrackingMapView first = viewOf(destination: coordinatesJson());
      final TrackingMapView second = viewOf(
        fixAtSecond: 30,
        destination: coordinatesJson(),
        nowSecond: 30,
      );

      expect(second.driver, isNot(first.driver));
      expect(second.driver!.latitude, greaterThan(first.driver!.latitude));
    });

    test('the camera frames the driver, the door and the whole line', () {
      final TrackingMapView view = viewOf(
        destination: coordinatesJson(),
        route: routeJson(),
      );

      expect(view.framed, hasLength(4));
      expect(view.framed.first, view.driver);
      expect(view.framed, contains(view.destination));
    });

    test('the hidden view is hidden in every respect', () {
      // One constant, so "nothing to show" cannot be half-built somewhere.
      expect(TrackingMapView.hidden.isVisible, isFalse);
      expect(TrackingMapView.hidden.driver, isNull);
      expect(TrackingMapView.hidden.destination, isNull);
      expect(TrackingMapView.hidden.line, isEmpty);
      expect(TrackingMapView.hidden.framed, isEmpty);
      expect(TrackingMapView.hidden.eta, isA<EtaMissing>());
    });
  });
}
