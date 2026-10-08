import 'package:flutter_test/flutter_test.dart';
import 'package:jack_customer/core/api/api_exception.dart';
import 'package:jack_customer/models/delivery_route.dart';
import 'package:jack_customer/models/tracking.dart';

import '../support/tracking_fixtures.dart';

void main() {
  group('a fix off the wire', () {
    test('keeps the instant the chip took it, to the millisecond', () {
      // The one thing this feature must not do is restamp an old reading as
      // current, so this is checked exactly rather than "roughly".
      final DriverLocation fix = DriverLocation.fromJson(
        locationJson(atSecond: 42),
      );

      expect(fix.recordedAt.toUtc(), at(42));
      expect(fix.latitude, closeTo(baseLatitude + 0.0042, 1e-9));
    });

    test('keeps "unknown" distinct from zero for speed and heading', () {
      // A heading of 0 is due north and a speed of 0 is stationary. Reading
      // either as a number would turn a measurement nobody took into one
      // somebody did, and point the marker up the street.
      final DriverLocation silent = DriverLocation.fromJson(locationJson());
      final DriverLocation north = DriverLocation.fromJson(
        locationJson(heading: 0, speed: 0),
      );

      expect(silent.heading, isNull);
      expect(silent.speed, isNull);
      expect(north.heading, 0);
      expect(north.speed, 0);
    });

    test('a coordinate that is not a number is a malformed reply', () {
      expect(
        () => DriverLocation.fromJson(<String, Object?>{
          'latitude': 'north a bit',
          'longitude': baseLongitude,
          'recordedAt': at(0).toIso8601String(),
        }),
        throwsA(isA<ApiException>()),
      );
    });

    test('an unreadable instant is refused rather than defaulted to now', () {
      // Substituting the wall clock here would present a fix of unknown age as
      // one taken this second, which is the exact lie the feature exists to
      // avoid.
      expect(
        () => DriverLocation.fromJson(<String, Object?>{
          'latitude': baseLatitude,
          'longitude': baseLongitude,
          'recordedAt': 'half a timestamp',
        }),
        throwsA(isA<ApiException>()),
      );
    });
  });

  group('how old a fix is', () {
    test('is measured from when it was taken, not when it arrived', () {
      final DriverLocation fix = DriverLocation.fromJson(
        locationJson(atSecond: 30),
      );

      expect(fix.ageAt(at(150)), const Duration(seconds: 120));
    });

    test('is never negative, whatever the driver\'s clock says', () {
      final DriverLocation ahead = DriverLocation.fromJson(
        locationJson(atSecond: 60),
      );

      expect(ahead.ageAt(at(0)), Duration.zero);
    });

    test('is an instant apart, not a wall clock apart', () {
      // The API sends UTC and a phone in Riyadh does not run on it. Subtracting
      // the two readings as written would report every fresh fix as three hours
      // old and every map as dead.
      final DriverLocation fix = DriverLocation.fromJson(locationJson());

      expect(fix.recordedAt.isUtc, isTrue);
      expect(fix.ageAt(at(0).toLocal()), Duration.zero);
    });
  });

  group('which of two fixes is newer', () {
    test('is decided on the instant, never on the arrival order', () {
      final DriverLocation early = DriverLocation.fromJson(
        locationJson(atSecond: 30),
      );
      final DriverLocation late = DriverLocation.fromJson(
        locationJson(atSecond: 90),
      );

      expect(early.isOlderThan(late), isTrue);
      expect(late.isOlderThan(early), isFalse);
    });

    test('two readings from the same instant do not displace each other', () {
      final DriverLocation one = DriverLocation.fromJson(locationJson());
      final DriverLocation two = DriverLocation.fromJson(locationJson());

      expect(one.isOlderThan(two), isFalse);
      expect(two.isOlderThan(one), isFalse);
    });
  });

  group('the snapshot', () {
    test('carries the window, the driver and the server\'s own limit', () {
      final OrderTracking state = OrderTracking.fromJson(trackingJson());

      expect(state.orderId, 'ord_1');
      expect(state.isTracking, isTrue);
      expect(state.driverName, 'محمد');
      expect(state.staleAfter, const Duration(seconds: 90));
      expect(state.location, isNotNull);
    });

    test('falls back to the contract\'s limit when none is sent', () {
      final Map<String, Object?> json = trackingJson()..remove('staleAfterMs');

      expect(
        OrderTracking.fromJson(json).staleAfter,
        OrderTracking.defaultStaleAfter,
      );
      expect(OrderTracking.defaultStaleAfter, const Duration(seconds: 90));
    });

    test('drops a position that arrives with the window shut', () {
      // The server already nulls it. Refusing it here as well means a change at
      // the other end cannot put a van on a customer's map an hour after their
      // food arrived.
      final OrderTracking state = OrderTracking.fromJson(<String, Object?>{
        ...trackingJson(isTracking: false),
        'location': locationJson(atSecond: 30),
      });

      expect(state.location, isNull);
    });

    test(
      'carries the door and the priced route when the server sends them',
      () {
        final OrderTracking state = OrderTracking.fromJson(
          trackingJson(destination: coordinatesJson(), route: routeJson()),
        );

        expect(state.destination?.latitude, doorLatitude);
        expect(state.destination?.longitude, doorLongitude);
        expect(state.route, isA<RouteAvailable>());
        expect((state.route as RouteAvailable).route.durationSeconds, 600);
      },
    );

    test('an absent route is a reason, never a gap to fill in', () {
      // A pickup order, an older server, a reply this app could not read: all
      // three must arrive as a value, so no code below is left with a hole it
      // might fill with an estimate of its own.
      final OrderTracking state = OrderTracking.fromJson(trackingJson());

      expect(state.destination, isNull);
      expect(state.route, isA<RouteUnavailable>());
    });

    test('a route the server could not price keeps its own reason', () {
      final OrderTracking state = OrderTracking.fromJson(
        trackingJson(route: routeUnavailableJson('origin_stale')),
      );

      expect(
        (state.route as RouteUnavailable).reason,
        RouteUnavailableReason.originStale,
      );
    });

    test('an unreadable route is a missing one, not a thrown read', () {
      // The route is the one part of this reply the screen can do without. A
      // malformed one must cost the customer their arrival time and nothing
      // else - certainly not the order screen.
      final OrderTracking state = OrderTracking.fromJson(
        trackingJson(
          destination: coordinatesJson(),
          route: <String, Object?>{
            'available': true,
            'route': <String, Object?>{'distanceMeters': 'four kilometres'},
          },
        ),
      );

      expect(state.location, isNotNull);
      expect(state.destination, isNotNull);
      expect(
        (state.route as RouteUnavailable).reason,
        RouteUnavailableReason.unknown,
      );
    });

    test('an absent tracking flag is read as not tracking', () {
      // The safe direction. A reply this app cannot fully read must not open a
      // map; it is the open window that has to be asserted, never assumed.
      final Map<String, Object?> json = trackingJson()..remove('isTracking');

      expect(OrderTracking.fromJson(json).isTracking, isFalse);
      expect(OrderTracking.fromJson(json).location, isNull);
    });
  });

  group('staleness', () {
    test('turns over at the server\'s limit, not before it', () {
      final OrderTracking state = OrderTracking.fromJson(trackingJson());

      expect(state.isStaleAt(at(89)), isFalse);
      expect(state.isStaleAt(at(90)), isTrue);
    });

    test('a window with no fix in it is stale from the start', () {
      final OrderTracking state = OrderTracking.fromJson(
        trackingJson(fixAtSecond: null),
      );

      expect(state.isTracking, isTrue);
      expect(state.isStaleAt(at(0)), isTrue);
    });
  });

  group('copyWith', () {
    test('drops the position and the flag together, on request', () {
      // The privacy rule is one operation rather than two calls a future
      // refactor could separate and then forget one half of.
      final OrderTracking stopped = OrderTracking.fromJson(
        trackingJson(),
      ).copyWith(isTracking: false, clearLocation: true);

      expect(stopped.isTracking, isFalse);
      expect(stopped.location, isNull);
    });

    test('drops the drawn route with the position, not merely the pin', () {
      // The line's first point *is* where the driver was. Keeping it would put
      // back on screen exactly what clearing the position was meant to remove,
      // and would do it in the one case - the window shutting - where that
      // matters most.
      final OrderTracking stopped = OrderTracking.fromJson(
        trackingJson(destination: coordinatesJson(), route: routeJson()),
      ).copyWith(isTracking: false, clearLocation: true);

      expect(
        (stopped.route as RouteUnavailable).reason,
        RouteUnavailableReason.noOrigin,
      );
    });

    test('a new position leaves the door where it was', () {
      // Positions arrive on the socket and carry no destination with them. A
      // move that blanked the door would redraw half the journey every few
      // seconds.
      final OrderTracking moved = OrderTracking.fromJson(
        trackingJson(destination: coordinatesJson(), route: routeJson()),
      ).copyWith(location: DriverLocation.fromJson(locationJson(atSecond: 30)));

      expect(moved.destination?.latitude, doorLatitude);
      expect(moved.location?.recordedAt.toUtc(), at(30));
    });

    test('keeps the server\'s stale limit across every change', () {
      final OrderTracking state = OrderTracking.fromJson(
        trackingJson(staleAfterMs: 45000),
      ).copyWith(driverName: 'سعيد');

      expect(state.staleAfter, const Duration(seconds: 45));
    });

    test('idle is a shut window on a known order', () {
      final OrderTracking idle = OrderTracking.idle('ord_9');

      expect(idle.orderId, 'ord_9');
      expect(idle.isTracking, isFalse);
      expect(idle.location, isNull);
      expect(idle.isStaleAt(at(0)), isTrue);
    });
  });
}
