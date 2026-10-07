import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:jack_driver/core/tracking/location_queue.dart';
import 'package:jack_driver/models/location_fix.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../support/tracking_fixtures.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() => SharedPreferences.setMockInitialValues(<String, Object>{}));

  Future<LocationQueue> opened(String orderId, {int maximum = 600}) async {
    final LocationQueue queue = LocationQueue(maximum: maximum);
    await queue.open(orderId);
    return queue;
  }

  group('the queue is where every fix goes first', () {
    test('hands its contents over oldest first', () async {
      final LocationQueue queue = await opened('ord_1');

      await queue.add(fixture(atSecond: 0));
      await queue.add(fixture(atSecond: 60));
      await queue.add(fixture(atSecond: 120));

      expect(
        queue.peekBatch().map((LocationFix f) => f.recordedAt).toList(),
        <DateTime>[
          trackingAnchor,
          trackingAnchor.add(const Duration(seconds: 60)),
          trackingAnchor.add(const Duration(seconds: 120)),
        ],
      );
    });

    test('peeking does not remove, because the upload may not land', () async {
      final LocationQueue queue = await opened('ord_1');
      await queue.add(fixture());

      queue.peekBatch();
      queue.peekBatch();

      // A fix deleted on the optimistic assumption it would arrive is a hole in
      // the trail that nothing afterwards can fill.
      expect(queue.length, 1);
    });

    test(
      'a batch is capped so the server can accept or refuse it whole',
      () async {
        final LocationQueue queue = await opened('ord_1');
        for (int second = 0; second < 150; second++) {
          await queue.add(fixture(atSecond: second));
        }

        expect(queue.peekBatch(), hasLength(100));
        expect(queue.length, 150);
      },
    );

    test(
      'committing drops the front and keeps what arrived behind it',
      () async {
        final LocationQueue queue = await opened('ord_1');
        await queue.add(fixture(atSecond: 0));
        await queue.add(fixture(atSecond: 60));

        final List<LocationFix> batch = queue.peekBatch(1);
        // The chip keeps working while the request is in flight, and this is the
        // fix that arrived during it.
        await queue.add(fixture(atSecond: 120));
        await queue.commit(batch.length);

        expect(
          queue.peekBatch().map((LocationFix f) => f.recordedAt).toList(),
          <DateTime>[
            trackingAnchor.add(const Duration(seconds: 60)),
            trackingAnchor.add(const Duration(seconds: 120)),
          ],
        );
        expect(queue.length, 2);
      },
    );

    test(
      'committing more than it holds empties it rather than throwing',
      () async {
        final LocationQueue queue = await opened('ord_1');
        await queue.add(fixture());

        await queue.commit(50);

        expect(queue.isEmpty, isTrue);
        expect(queue.newest, isNull);
      },
    );
  });

  group('the queue is bounded', () {
    test(
      'a phone in a long dead spot drops its oldest, not its newest',
      () async {
        // The newest fixes are what a waiting customer needs. A driver's route
        // through a tunnel three hours ago is of interest to nobody, and an
        // unbounded queue is a slow memory leak on the cheapest handset in the
        // fleet.
        final LocationQueue queue = await opened('ord_1', maximum: 3);

        for (int second = 0; second < 5; second++) {
          await queue.add(fixture(atSecond: second));
        }

        expect(queue.length, 3);
        expect(
          queue
              .peekBatch()
              .map((LocationFix f) => f.recordedAt.second)
              .toList(),
          <int>[2, 3, 4],
        );
      },
    );

    test('a bound is applied to what was restored from disk too', () async {
      final LocationQueue writer = await opened('ord_1');
      for (int second = 0; second < 5; second++) {
        await writer.add(fixture(atSecond: second));
      }

      final LocationQueue reader = await opened('ord_1', maximum: 2);

      expect(reader.length, 2);
      expect(
        reader.peekBatch().map((LocationFix f) => f.recordedAt.second).toList(),
        <int>[3, 4],
      );
    });
  });

  group('the queue survives the process', () {
    test('a trail parked before an app kill is still owed on relaunch', () async {
      // Android stops processes mid-delivery to reclaim memory. Ten minutes of
      // riding through a dead spot must not be lost because the launcher needed
      // the RAM.
      final LocationQueue before = await opened('ord_1');
      await before.add(fixture(atSecond: 0, metresNorth: 0, accuracy: 9));
      await before.add(fixture(atSecond: 60, metresNorth: 300, speed: 7.5));

      final LocationQueue after = await opened('ord_1');

      expect(after.length, 2);
      expect(after.peekBatch().first.recordedAt, trackingAnchor);
      expect(after.peekBatch().first.accuracy, 9);
      expect(after.newest!.speed, 7.5);
      expect(after.newest!.latitude, closeTo(north(300), 0.000001));
    });

    test(
      'and is restored with its own instants, not with the launch time',
      () async {
        final LocationQueue before = await opened('ord_1');
        await before.add(fixture(atSecond: 0));

        final LocationQueue after = await opened('ord_1');

        expect(after.peekBatch().single.recordedAt, trackingAnchor);
        expect(
          after.peekBatch().single.recordedAt.isBefore(DateTime.now().toUtc()),
          isTrue,
        );
      },
    );

    test('a committed fix is gone from disk as well as from memory', () async {
      final LocationQueue before = await opened('ord_1');
      await before.add(fixture(atSecond: 0));
      await before.add(fixture(atSecond: 60));
      await before.commit(1);

      final LocationQueue after = await opened('ord_1');

      expect(after.length, 1);
      expect(
        after.peekBatch().single.recordedAt,
        trackingAnchor.add(const Duration(seconds: 60)),
      );
    });

    test('an unreadable entry costs one breadcrumb and no more', () async {
      final SharedPreferences store = await SharedPreferences.getInstance();
      await store.setString(
        'tracking.queue.ord_1',
        jsonEncode(<Object?>[
          fixture(atSecond: 0).toJson(),
          <String, Object?>{'latitude': 'somewhere'},
          fixture(atSecond: 60).toJson(),
        ]),
      );

      final LocationQueue queue = await opened('ord_1');

      expect(queue.length, 2);
    });

    test('a corrupt file is an empty queue, not a crash on launch', () async {
      final SharedPreferences store = await SharedPreferences.getInstance();
      await store.setString('tracking.queue.ord_1', '{ this is not json');

      final LocationQueue queue = await opened('ord_1');

      expect(queue.isEmpty, isTrue);
    });
  });

  group('one queue per order', () {
    test('a trail cannot be posted against the next customer', () async {
      // The order is in the request path on the server. Posting one customer's
      // route to another's map is exactly the accident this key prevents.
      final LocationQueue first = await opened('ord_1');
      await first.add(fixture());

      final LocationQueue second = await opened('ord_2');

      expect(second.isEmpty, isTrue);
      expect((await opened('ord_1')).length, 1);
    });

    test('opening an order twice does not double its trail', () async {
      final LocationQueue queue = await opened('ord_1');
      await queue.add(fixture());

      await queue.open('ord_1');

      expect(queue.length, 1);
    });

    test('a delivered order leaves nothing behind on the handset', () async {
      // Otherwise the phone quietly keeps a record of where its owner was last
      // Tuesday, for no one's benefit.
      final LocationQueue queue = await opened('ord_1');
      await queue.add(fixture());

      await queue.clear();

      expect(queue.isEmpty, isTrue);
      final SharedPreferences store = await SharedPreferences.getInstance();
      expect(store.getString('tracking.queue.ord_1'), isNull);
      expect((await opened('ord_1')).isEmpty, isTrue);
    });
  });
}
