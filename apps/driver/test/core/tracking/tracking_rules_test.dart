import 'package:flutter_test/flutter_test.dart';
import 'package:jack_driver/core/tracking/tracking_rules.dart';
import 'package:jack_driver/models/enums.dart';
import 'package:jack_driver/models/location_fix.dart';

import '../../support/tracking_fixtures.dart';

void main() {
  group('the tracking window', () {
    test('is exactly the two statuses a driver is on the road in', () {
      expect(
        OrderStatus.values.where((OrderStatus s) => s.isTracked).toSet(),
        <OrderStatus>{OrderStatus.outForDelivery, OrderStatus.arrived},
      );
    });

    test('is closed before the order leaves the branch', () {
      // Picked up is the last status before the ride, and the customer has no
      // business watching a driver walk around a stockroom.
      for (final OrderStatus status in <OrderStatus>[
        OrderStatus.ready,
        OrderStatus.courierAssigned,
        OrderStatus.driverAccepted,
        OrderStatus.driverAtStore,
        OrderStatus.pickedUp,
      ]) {
        expect(status.isTracked, isFalse, reason: status.wire);
      }
    });

    test('is closed by a failed delivery, which is not a terminal status', () {
      // The distinction is the whole privacy guarantee: `delivery_failed` can be
      // retried by the branch, so "not terminal" would leave the customer
      // watching a driver who is no longer coming to them.
      expect(OrderStatus.deliveryFailed.isTerminal, isFalse);
      expect(OrderStatus.deliveryFailed.isTracked, isFalse);
    });

    test('is closed once the order is delivered or cancelled', () {
      expect(OrderStatus.delivered.isTracked, isFalse);
      expect(OrderStatus.cancelled.isTracked, isFalse);
    });
  });

  group('the numbers are the server\'s', () {
    test('and are transcribed, not guessed', () {
      // Copied from `tracking-rules.ts` rather than fetched, because a phone in
      // a basement still has to decide whether this fix is worth a radio. If the
      // two copies ever part, this is where it shows.
      expect(kLocationSampleInterval, const Duration(seconds: 15));
      expect(kLocationDistanceThresholdMeters, 50);
      expect(kLocationHeartbeatInterval, const Duration(seconds: 60));
      expect(kLocationStaleAfter, const Duration(seconds: 90));
      expect(kLocationQueueMax, 600);
      expect(kLocationBatchMax, 100);
    });

    test('the heartbeat is slower than the sampling that feeds it', () {
      // The other way round, a beat would fall due on a fix that had not been
      // taken yet, and a stationary driver would go silent between them.
      expect(kLocationSampleInterval, lessThan(kLocationHeartbeatInterval));
    });

    test(
      'a fix goes stale later than the beat that should have replaced it',
      () {
        // Otherwise every reading would be drawn as stale for the half-minute
        // before the next one was due, and a screen that cries wolf is a screen
        // nobody reads.
        expect(kLocationStaleAfter, greaterThan(kLocationHeartbeatInterval));
      },
    );
  });

  group('distance on the ground', () {
    test('measures a short hop the way a map would', () {
      // Roughly sixty metres due north, which is the scale this rule works at -
      // a threshold that was out by a factor of two would either spam the
      // server or lose a whole side street.
      expect(
        distanceMeters(baseLatitude, baseLongitude, north(60), baseLongitude),
        closeTo(60, 1),
      );
    });

    test('is zero for a phone that has not moved', () {
      expect(
        distanceMeters(
          baseLatitude,
          baseLongitude,
          baseLatitude,
          baseLongitude,
        ),
        0,
      );
    });

    test(
      'is symmetric, so the order of two points cannot change the answer',
      () {
        expect(
          distanceMeters(
            baseLatitude,
            baseLongitude,
            north(240),
            baseLongitude,
          ),
          distanceMeters(
            north(240),
            baseLongitude,
            baseLatitude,
            baseLongitude,
          ),
        );
      },
    );
  });

  group('deciding a fix is worth a radio', () {
    test('the first fix of a delivery always goes', () {
      // Nothing has been reported yet, so there is no distance to have moved and
      // the customer has an empty map. Silence here is the worst case there is.
      expect(shouldReportFix(last: null, next: fixture()), isTrue);
    });

    test('a metre down the road is not news', () {
      expect(
        shouldReportFix(
          last: fixture(),
          next: fixture(atSecond: 15, metresNorth: 3),
        ),
        isFalse,
      );
    });

    test('a block down the road is', () {
      expect(
        shouldReportFix(
          last: fixture(),
          next: fixture(atSecond: 15, metresNorth: 60),
        ),
        isTrue,
      );
    });

    test(
      'a driver stopped at a level crossing still reports on the heartbeat',
      () {
        // Without this branch, "parked at a red light" and "phone in a canal" look
        // identical on a dispatcher's screen for as long as the driver waits.
        expect(
          shouldReportFix(
            last: fixture(),
            next: fixture(atSecond: kLocationHeartbeatInterval.inSeconds),
          ),
          isTrue,
        );
      },
    );

    test('and not a second before it', () {
      expect(
        shouldReportFix(
          last: fixture(),
          next: fixture(atSecond: kLocationHeartbeatInterval.inSeconds - 1),
        ),
        isFalse,
      );
    });

    test('a fix that arrives out of order is judged on distance, not on age', () {
      // A queue flushing behind a fresh fix hands over older instants. They are
      // still real readings, and it is the server that decides whether one is
      // too old to overwrite what it holds.
      expect(
        shouldReportFix(
          last: fixture(atSecond: 120),
          next: fixture(metresNorth: 300),
        ),
        isTrue,
      );
    });
  });

  group('a fix on the wire', () {
    test('carries no driver and no order, because it cannot be trusted to', () {
      // Which driver this is comes from the session and which order from the
      // path. A fix that could name either would be a fix that could forge one.
      expect(
        fixture().toJson().keys,
        containsAll(<String>['latitude', 'longitude', 'recordedAt']),
      );
      expect(fixture().toJson().containsKey('driverId'), isFalse);
      expect(fixture().toJson().containsKey('orderId'), isFalse);
    });

    test('is sent in UTC with an offset, as the schema requires', () {
      final LocationFix local = LocationFix(
        latitude: baseLatitude,
        longitude: baseLongitude,
        recordedAt: DateTime(2026, 3, 14, 12, 30),
      );

      expect(local.toJson()['recordedAt'], endsWith('Z'));
    });

    test('survives a round trip through the queue with its instant intact', () {
      // The single thing this feature must not do is restamp a parked fix as
      // current, so the instant is checked to the millisecond rather than
      // "roughly".
      final LocationFix original = fixture(
        atSecond: 42,
        metresNorth: 17,
        accuracy: 8.5,
        speed: 6.25,
        heading: 183.5,
      );
      final LocationFix? restored = LocationFix.tryFromJson(original.toJson());

      expect(restored, isNotNull);
      expect(restored!.recordedAt, original.recordedAt);
      expect(restored.latitude, original.latitude);
      expect(restored.longitude, original.longitude);
      expect(restored.accuracy, 8.5);
      expect(restored.speed, 6.25);
      expect(restored.heading, 183.5);
    });

    test('keeps "unknown" distinct from zero for speed and heading', () {
      // A heading of 0 is due north and a speed of 0 is stationary. Defaulting
      // either to a number would turn a measurement nobody took into one
      // somebody did.
      final LocationFix sparse = fixture();

      expect(sparse.toJson()['speed'], isNull);
      expect(sparse.toJson()['heading'], isNull);
      expect(LocationFix.tryFromJson(sparse.toJson())!.heading, isNull);
    });

    test('a corrupt entry is one lost breadcrumb, not a crash on launch', () {
      expect(LocationFix.tryFromJson(null), isNull);
      expect(LocationFix.tryFromJson('not a fix'), isNull);
      expect(LocationFix.tryFromJson(<String, Object?>{}), isNull);
      expect(
        LocationFix.tryFromJson(<String, Object?>{
          'latitude': baseLatitude,
          'longitude': baseLongitude,
          'recordedAt': 'half a timestamp',
        }),
        isNull,
      );
      expect(
        LocationFix.tryFromJson(<String, Object?>{
          'latitude': 'north a bit',
          'longitude': baseLongitude,
          'recordedAt': '2026-03-14T09:30:00.000Z',
        }),
        isNull,
      );
    });
  });
}
