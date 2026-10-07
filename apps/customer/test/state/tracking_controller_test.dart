import 'package:flutter_test/flutter_test.dart';
import 'package:jack_customer/core/realtime/realtime_client.dart';
import 'package:jack_customer/data/tracking_repository.dart';
import 'package:jack_customer/state/tracking_controller.dart';

import '../support/fake_api.dart';
import '../support/tracking_fixtures.dart';

void main() {
  late FakeApi api;
  late FakeRealtimeClient channel;
  late TrackingController controller;

  /// Where the customer's clock is. Moved by a test that wants a fix to age,
  /// rather than by waiting, so "ninety seconds later" costs nothing to assert.
  late DateTime now;

  setUp(() {
    api = FakeApi();
    channel = FakeRealtimeClient();
    now = trackingAnchor;
    controller = TrackingController(
      repository: TrackingRepository(api.client),
      realtime: channel,
      clock: () => now,
    );
  });

  tearDown(() async {
    controller.dispose();
    await channel.close();
  });

  /// Opens the map on an order whose driver has just reported.
  Future<void> open({
    int? fixAtSecond = 0,
    bool isTracking = true,
    String orderId = 'ord_1',
  }) async {
    api.reply(
      trackingJson(
        orderId: orderId,
        isTracking: isTracking,
        fixAtSecond: fixAtSecond,
      ),
    );
    await controller.watch(orderId);
  }

  group('opening the map', () {
    test('reads the snapshot and joins the order\'s room', () async {
      await open();

      expect(api.requests.single.path, endsWith('/orders/ord_1/tracking'));
      expect(channel.watched, <String>['ord_1']);
      expect(controller.hasLivePosition, isTrue);
      expect(controller.tracking!.driverName, 'محمد');
    });

    test('draws nothing for an order that is not being delivered', () async {
      // The commonest case by far: a customer opens an order that is still
      // being packed. There is no failure here and no map, and the screen has
      // to be able to tell those apart from each other.
      await open(isTracking: false, fixAtSecond: null);

      expect(controller.error, isNull);
      expect(controller.hasLivePosition, isFalse);
      expect(controller.tracking!.isTracking, isFalse);
    });

    test('a delivered order keeps no marker, whatever it is sent', () async {
      // The server nulls the position when the window shuts. If it ever stops
      // doing so, the customer still must not be shown a van parked at their
      // own door an hour after the food arrived.
      api.reply(<String, Object?>{
        ...trackingJson(isTracking: false),
        'location': locationJson(atSecond: 30),
      });
      await controller.watch('ord_1');

      expect(controller.tracking!.location, isNull);
      expect(controller.hasLivePosition, isFalse);
    });

    test(
      'a read that fails leaves the order without a map, not an error',
      () async {
        // A live map that cannot be opened is an absent map. The order itself
        // is fine, and blanking its screen over the driver's whereabouts would
        // take away the receipt as well.
        api.replyNetworkFailure();
        await controller.watch('ord_1');

        expect(controller.error, isNotNull);
        expect(controller.hasLivePosition, isFalse);
        expect(controller.isLoading, isFalse);
      },
    );

    test('watching the same order twice does not join twice', () async {
      await open();
      await controller.watch('ord_1');

      expect(channel.watched, hasLength(1));
      expect(api.requests, hasLength(1));
    });

    test('moving to another order leaves the first room', () async {
      await open();
      api.reply(trackingJson(orderId: 'ord_2'));
      await controller.watch('ord_2');

      expect(channel.unwatched, <String>['ord_1']);
      expect(channel.watched, <String>['ord_1', 'ord_2']);
      expect(controller.orderId, 'ord_2');
    });
  });

  group('a position is never shown as more current than it is', () {
    test('a fix taken a moment ago is live', () async {
      await open();
      now = at(20);

      expect(controller.isStale, isFalse);
      expect(controller.age, const Duration(seconds: 20));
    });

    test('a fix older than the server\'s own window is stale', () async {
      await open();
      now = at(90);

      expect(controller.isStale, isTrue);
      expect(controller.age, const Duration(seconds: 90));
    });

    test('and the window is the server\'s number, not one of ours', () async {
      api.reply(trackingJson(staleAfterMs: 30000));
      await controller.watch('ord_1');
      now = at(31);

      expect(controller.isStale, isTrue);
    });

    test('going stale does not close the map', () async {
      // Staleness is a sentence on the screen, not a state change. The driver
      // is still out with the order; what has lapsed is this app's knowledge of
      // where, and hiding the last known position would throw away the most
      // useful thing the customer has.
      await open();
      now = at(600);

      expect(controller.isStale, isTrue);
      expect(controller.hasLivePosition, isTrue);
      expect(controller.tracking!.isTracking, isTrue);
    });

    test('a window with nothing reported in it yet is stale', () async {
      // Tracking has started and no fix has arrived. There is nothing to draw,
      // and "the driver is somewhere" is the only true thing available.
      await open(fixAtSecond: null);

      expect(controller.tracking!.isTracking, isTrue);
      expect(controller.hasLivePosition, isFalse);
      expect(controller.isStale, isTrue);
      expect(controller.age, isNull);
    });

    test('a fix from a phone running fast is not aged backwards', () async {
      // A driver's clock a minute ahead would otherwise produce a negative age
      // and, with it, a screen reporting a reading from the future.
      await open(fixAtSecond: 60);
      now = trackingAnchor;

      expect(controller.age, Duration.zero);
      expect(controller.isStale, isFalse);
    });
  });

  group('an older fix never replaces a newer one', () {
    test('a newer fix moves the marker', () async {
      await open();
      await channel.emit(
        RealtimeEvents.driverLocationUpdated,
        <String, Object?>{
          'orderId': 'ord_1',
          'location': locationJson(atSecond: 45),
        },
      );

      expect(controller.tracking!.location!.recordedAt, at(45));
    });

    test('a queue flushing after a dead spot does not walk it back', () async {
      // A driver's phone hands over four minutes of real readings the moment it
      // reconnects, and they arrive behind the fix taken on the pavement
      // outside. They are correctly timestamped and still not where the driver
      // is; a screen that trusted arrival order would send the van backwards
      // down the street.
      await open();
      await channel.emit(
        RealtimeEvents.driverLocationUpdated,
        <String, Object?>{
          'orderId': 'ord_1',
          'location': locationJson(atSecond: 120),
        },
      );
      await channel.emit(
        RealtimeEvents.driverLocationUpdated,
        <String, Object?>{
          'orderId': 'ord_1',
          'location': locationJson(atSecond: 90),
        },
      );

      expect(controller.tracking!.location!.recordedAt, at(120));
    });

    test('nor does a snapshot that was in flight while one arrived', () async {
      await open();
      await channel.emit(
        RealtimeEvents.driverLocationUpdated,
        <String, Object?>{
          'orderId': 'ord_1',
          'location': locationJson(atSecond: 120),
        },
      );

      api.reply(trackingJson(fixAtSecond: 60));
      await controller.refresh();

      expect(controller.tracking!.location!.recordedAt, at(120));
    });

    test('but the snapshot is still obeyed about the window', () async {
      // The position is the one thing a read may be behind on. Whether the
      // delivery is still happening is a fact only the server holds, and a
      // fresher marker is no argument against it.
      await open();
      await channel.emit(
        RealtimeEvents.driverLocationUpdated,
        <String, Object?>{
          'orderId': 'ord_1',
          'location': locationJson(atSecond: 120),
        },
      );

      api.reply(trackingJson(isTracking: false, fixAtSecond: null));
      await controller.refresh();

      expect(controller.hasLivePosition, isFalse);
      expect(controller.tracking!.location, isNull);
    });
  });

  group('the window closes on the server\'s word, never on a timeout', () {
    test('a stop event clears the flag and the position together', () async {
      // Both, in the controller rather than in the widget. Keeping the marker
      // and hiding it on screen would put the privacy rule somewhere a later
      // redesign could quietly drop.
      await open();
      await channel.emit(RealtimeEvents.trackingStopped, <String, Object?>{
        'orderId': 'ord_1',
        'reason': 'delivered',
        'stoppedAt': at(300).toIso8601String(),
      });

      expect(controller.tracking!.isTracking, isFalse);
      expect(controller.tracking!.location, isNull);
      expect(controller.hasLivePosition, isFalse);
    });

    test(
      'a failed delivery closes it exactly as a completed one does',
      () async {
        // `delivery_failed` is not terminal - the branch can send somebody out
        // again - and treating "not terminal" as "still watchable" would leave a
        // customer following a driver who is no longer coming to them.
        await open();
        await channel.emit(RealtimeEvents.trackingStopped, <String, Object?>{
          'orderId': 'ord_1',
          'reason': 'failed',
          'stoppedAt': at(300).toIso8601String(),
        });

        expect(controller.hasLivePosition, isFalse);
      },
    );

    test('a start event opens the map without inventing a position', () async {
      await open(isTracking: false, fixAtSecond: null);
      await channel.emit(RealtimeEvents.trackingStarted, <String, Object?>{
        'orderId': 'ord_1',
        'driverName': 'سعيد',
        'startedAt': at(0).toIso8601String(),
      });

      expect(controller.tracking!.isTracking, isTrue);
      expect(controller.tracking!.driverName, 'سعيد');
      expect(controller.tracking!.location, isNull);
      expect(controller.hasLivePosition, isFalse);
    });

    test('and it drops the position the last delivery left behind', () async {
      // A retry after a failed delivery. Opening on the old trail would park
      // the marker wherever the first attempt gave up.
      await open(fixAtSecond: 30);
      await channel.emit(RealtimeEvents.trackingStarted, <String, Object?>{
        'orderId': 'ord_1',
        'driverName': 'سعيد',
        'startedAt': at(300).toIso8601String(),
      });

      expect(controller.tracking!.location, isNull);
    });

    test('an event about another order is not written into this one', () async {
      await open();
      await channel.emit(
        RealtimeEvents.driverLocationUpdated,
        <String, Object?>{
          'orderId': 'ord_2',
          'location': locationJson(atSecond: 500),
        },
      );

      expect(controller.tracking!.location!.recordedAt, at(0));
    });

    test('a malformed event costs one fix, not the screen', () async {
      await open();
      await channel.emit(
        RealtimeEvents.driverLocationUpdated,
        <String, Object?>{
          'orderId': 'ord_1',
          'location': <String, Object?>{'latitude': 'north a bit'},
        },
      );

      expect(controller.tracking!.location!.recordedAt, at(0));
      expect(controller.error, isNull);
    });
  });

  group('the socket going away', () {
    test('a drop does not erase the last known position', () async {
      await open();
      await channel.drop();

      expect(controller.isConnected, isFalse);
      expect(controller.hasLivePosition, isTrue);
      expect(controller.tracking!.location!.recordedAt, at(0));
    });

    test(
      'coming back re-joins the room and re-reads what was missed',
      () async {
        // Everything published during the outage went to a room this client was
        // not in, and the server does not replay it. Without the re-read, a
        // customer who rode a lift watches a marker that never moves again.
        await open();
        await channel.drop();

        api.reply(trackingJson(fixAtSecond: 240));
        await channel.restore();

        expect(channel.watched, <String>['ord_1', 'ord_1']);
        expect(controller.tracking!.location!.recordedAt, at(240));
        expect(controller.isConnected, isTrue);
      },
    );

    test('and closes the map if the delivery finished meanwhile', () async {
      await open();
      await channel.drop();

      api.reply(trackingJson(isTracking: false, fixAtSecond: null));
      await channel.restore();

      expect(controller.hasLivePosition, isFalse);
    });

    test('a re-read that fails keeps the last known position', () async {
      // Replacing a real position with an error would throw away the most
      // useful thing on the screen, and the age beside it keeps climbing
      // honestly in the meantime.
      await open();
      api.replyNetworkFailure();
      await controller.refresh();

      expect(controller.error, isNull);
      expect(controller.tracking!.location!.recordedAt, at(0));
    });
  });

  group('closing the screen', () {
    test('leaves the room rather than merely ignoring it', () async {
      // The server stops publishing to a phone with nothing to show it on,
      // which is the difference between a quiet socket and a wasted one.
      await open();
      await controller.stop();

      expect(channel.unwatched, <String>['ord_1']);
      expect(controller.orderId, isNull);
      expect(controller.tracking, isNull);
      expect(controller.hasLivePosition, isFalse);
    });

    test('and stops listening to events after it', () async {
      await open();
      await controller.stop();
      await channel.emit(
        RealtimeEvents.driverLocationUpdated,
        <String, Object?>{
          'orderId': 'ord_1',
          'location': locationJson(atSecond: 60),
        },
      );

      expect(controller.tracking, isNull);
    });

    test('stopping twice asks the server once', () async {
      await open();
      await controller.stop();
      await controller.stop();

      expect(channel.unwatched, hasLength(1));
    });
  });
}
