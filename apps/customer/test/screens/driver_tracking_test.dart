import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:jack_customer/data/tracking_repository.dart';
import 'package:jack_customer/models/order.dart';
import 'package:jack_customer/screens/orders/driver_tracking.dart';
import 'package:jack_customer/state/tracking_controller.dart';
import 'package:jack_customer/theme/app_theme.dart';
import 'package:provider/provider.dart';

import '../support/fake_api.dart';
import '../support/tracking_fixtures.dart';

/// The smallest order the widget will accept. Nothing but the status is read
/// here - everything else on the screen belongs to other widgets.
Map<String, Object?> orderJson({String status = 'out_for_delivery'}) =>
    <String, Object?>{
      'id': 'ord_1',
      'orderNumber': 'JM-260314-0007',
      'status': status,
      'paymentStatus': 'paid',
      'paymentMethod': 'card',
      'fulfillmentType': 'delivery',
      'branchId': 'abha-central',
      'customerId': 'cus_1',
      'items': <Object?>[],
      'totals': <String, Object?>{
        'subtotal': 5648,
        'discount': 0,
        'taxableAmount': 4911,
        'vatAmount': 737,
        'deliveryFee': 0,
        'total': 5648,
      },
      'couponCode': null,
      'notes': null,
      'placedAt': '2026-03-14T09:00:00.000Z',
      'estimatedReadyAt': null,
      'deliveredAt': null,
      'cancelledAt': null,
      'cancellationReason': null,
    };

/// A snapshot whose fix was taken [age] ago, against the real clock.
///
/// The card's wording runs through `formatRelative`, which reads the wall clock
/// directly, so these fixtures are anchored to it rather than to a fixed date.
Map<String, Object?> trackedJson({
  Duration age = Duration.zero,
  String? driverName = 'محمد',
  Map<String, Object?>? destination,
  Map<String, Object?>? route,
}) => <String, Object?>{
  'orderId': 'ord_1',
  'isTracking': true,
  'driverName': driverName,
  'location': <String, Object?>{
    'latitude': baseLatitude,
    'longitude': baseLongitude,
    'heading': null,
    'speed': null,
    'recordedAt': DateTime.now().toUtc().subtract(age).toIso8601String(),
  },
  'destination': destination,
  'route': route,
  'staleAfterMs': 90000,
};

/// A priced route, aged against the same wall clock the card reads.
///
/// [age] is the lever: a route is only presentable while it is fresh, and the
/// card's wording between a countdown and "جارٍ تحديث وقت الوصول" turns on
/// nothing else.
Map<String, Object?> livePricedRouteJson({
  Duration age = Duration.zero,
  int durationSeconds = 600,
  int distanceMeters = 4000,
}) {
  final String computedAt = DateTime.now()
      .toUtc()
      .subtract(age)
      .toIso8601String();

  return <String, Object?>{
    'available': true,
    'route': <String, Object?>{
      'distanceMeters': distanceMeters,
      'durationSeconds': durationSeconds,
      'points': <Map<String, Object?>>[
        coordinatesJson(latitude: baseLatitude, longitude: baseLongitude),
        coordinatesJson(),
      ],
      'computedAt': computedAt,
      'originRecordedAt': computedAt,
    },
  };
}

void main() {
  late FakeApi api;
  late FakeRealtimeClient channel;
  late TrackingController controller;

  setUp(() {
    api = FakeApi();
    channel = FakeRealtimeClient();
    controller = TrackingController(
      repository: TrackingRepository(api.client),
      realtime: channel,
    );
  });

  tearDown(() async {
    controller.dispose();
    await channel.close();
  });

  /// Lets work the screen started but did not await actually finish.
  ///
  /// `pump` is not enough on its own. It drains the fake zone's microtasks, and
  /// two of the things being waited on here - cancelling a stream subscription,
  /// and the mock HTTP client answering - complete on futures that belong to
  /// the real one, so the tail of `stop()` is invisible to a test that only
  /// pumps. `runAsync` hands control back to the real event loop for long
  /// enough to drain those, and the pump afterwards draws the result.
  ///
  /// Not `pumpAndSettle`: a card with a position on it runs a timer so that the
  /// age in its text keeps climbing, and a tree with a periodic timer in it
  /// never settles.
  Future<void> drain(WidgetTester tester) async {
    await tester.runAsync(settle);
    await tester.pump(Duration.zero);
  }

  Future<void> show(WidgetTester tester, {required Order order}) async {
    await tester.pumpWidget(
      ChangeNotifierProvider<TrackingController>.value(
        value: controller,
        child: MaterialApp(
          theme: AppTheme.light(),
          home: Scaffold(body: DriverTracking(order: order)),
        ),
      ),
    );
    await drain(tester);
  }

  /// Tears the tree down inside the test, so the card's own timer is cancelled
  /// where the framework can see it happen.
  Future<void> leave(WidgetTester tester) async {
    await tester.pumpWidget(const SizedBox.shrink());
    await drain(tester);
  }

  testWidgets('nothing is shown, or even asked for, before the order leaves '
      'the branch', (WidgetTester tester) async {
    // The privacy rule as the customer would see it failing. An app that merely
    // hid the card while still subscribing to the room would pass a test that
    // only looked at the screen, so the room and the request are checked too.
    await show(tester, order: Order.fromJson(orderJson(status: 'picked_up')));

    expect(find.byIcon(Icons.delivery_dining_rounded), findsNothing);
    expect(find.textContaining('في الطريق إليك'), findsNothing);
    expect(api.requests, isEmpty);
    expect(channel.watched, isEmpty);

    await leave(tester);
  });

  testWidgets('nor while the window is open and no fix has arrived', (
    WidgetTester tester,
  ) async {
    // The seconds between the order leaving the branch and the driver's phone
    // producing its first reading. There is nothing to draw, and a marker on
    // the branch would be an invention.
    api.reply(<String, Object?>{
      'orderId': 'ord_1',
      'isTracking': true,
      'driverName': 'محمد',
      'location': null,
      'staleAfterMs': 90000,
    });
    await show(tester, order: Order.fromJson(orderJson()));

    expect(find.textContaining('في الطريق إليك'), findsNothing);
    expect(channel.watched, <String>['ord_1']);

    await leave(tester);
  });

  testWidgets('a fresh fix names the driver and says it is live', (
    WidgetTester tester,
  ) async {
    api.reply(trackedJson(age: const Duration(seconds: 10)));
    await show(tester, order: Order.fromJson(orderJson()));

    expect(find.text('محمد في الطريق إليك'), findsOneWidget);
    expect(find.text('يتم تحديث الموقع مباشرة'), findsOneWidget);
    expect(find.textContaining('آخر تحديث'), findsNothing);

    await leave(tester);
  });

  testWidgets('with no name, the sentence still works', (
    WidgetTester tester,
  ) async {
    api.reply(trackedJson(driverName: null));
    await show(tester, order: Order.fromJson(orderJson()));

    expect(find.text('السائق في الطريق إليك'), findsOneWidget);

    await leave(tester);
  });

  testWidgets('a stale fix is dated, not presented as live', (
    WidgetTester tester,
  ) async {
    // The requirement in one assertion. A customer who reads "live" and sees a
    // marker two streets away goes downstairs; if that fix is four minutes old
    // they stand in the rain.
    api.reply(trackedJson(age: const Duration(minutes: 4)));
    await show(tester, order: Order.fromJson(orderJson()));

    expect(find.textContaining('آخر تحديث'), findsOneWidget);
    expect(find.text('يتم تحديث الموقع مباشرة'), findsNothing);
    // Still on screen: a last known position is the most useful thing the
    // customer has, and hiding it would leave them with less than nothing.
    expect(find.text('محمد في الطريق إليك'), findsOneWidget);

    await leave(tester);
  });

  testWidgets('and offers no map pin to stand on', (WidgetTester tester) async {
    api.reply(trackedJson(age: const Duration(minutes: 4)));
    await show(tester, order: Order.fromJson(orderJson()));

    expect(find.text('عرض على الخريطة'), findsNothing);

    await leave(tester);
  });

  testWidgets('a current one does', (WidgetTester tester) async {
    api.reply(trackedJson());
    await show(tester, order: Order.fromJson(orderJson()));

    expect(find.text('عرض على الخريطة'), findsOneWidget);

    await leave(tester);
  });

  testWidgets('a priced route puts a wait and a road distance on the card', (
    WidgetTester tester,
  ) async {
    api.reply(
      trackedJson(destination: coordinatesJson(), route: livePricedRouteJson()),
    );
    await show(tester, order: Order.fromJson(orderJson()));

    expect(find.textContaining('الوصول بعد'), findsOneWidget);
    expect(find.textContaining('على الطريق'), findsOneWidget);

    await leave(tester);
  });

  testWidgets('the last ninety seconds are a sentence, not a countdown', (
    WidgetTester tester,
  ) async {
    // A customer watching "٠٠:٤٧" tick down holds the provider to a precision it
    // never offered. "يوشك على الوصول" is the same fact without the stopwatch.
    api.reply(
      trackedJson(
        destination: coordinatesJson(),
        route: livePricedRouteJson(durationSeconds: 60),
      ),
    );
    await show(tester, order: Order.fromJson(orderJson()));

    expect(find.text('يوشك على الوصول'), findsOneWidget);
    expect(find.textContaining('الوصول بعد'), findsNothing);

    await leave(tester);
  });

  testWidgets('a route the server could not price says so in words', (
    WidgetTester tester,
  ) async {
    // The requirement that cannot be met by leaving a gap. An empty space where
    // the arrival time goes reads as "still loading", and a customer waits for a
    // number that is not coming.
    api.reply(
      trackedJson(
        destination: coordinatesJson(),
        route: routeUnavailableJson('provider_unavailable'),
      ),
    );
    await show(tester, order: Order.fromJson(orderJson()));

    expect(find.text('تعذر حساب وقت الوصول الآن'), findsOneWidget);
    expect(find.textContaining('الوصول بعد'), findsNothing);
    // The map and the driver's name are untouched: a provider that would not
    // answer costs the arrival time and nothing else.
    expect(find.text('محمد في الطريق إليك'), findsOneWidget);

    await leave(tester);
  });

  testWidgets('a route that has aged out stops counting down from it', (
    WidgetTester tester,
  ) async {
    // Four minutes on from a ten-minute estimate the arithmetic still produces a
    // number. It is the most convincing kind of wrong this screen can be.
    api.reply(
      trackedJson(
        destination: coordinatesJson(),
        route: livePricedRouteJson(age: const Duration(minutes: 4)),
      ),
    );
    await show(tester, order: Order.fromJson(orderJson()));

    expect(find.text('جارٍ تحديث وقت الوصول'), findsOneWidget);
    expect(find.textContaining('الوصول بعد'), findsNothing);

    await leave(tester);
  });

  testWidgets('an order with no door to drive to still says something', (
    WidgetTester tester,
  ) async {
    api.reply(trackedJson());
    await show(tester, order: Order.fromJson(orderJson()));

    expect(find.text('وقت الوصول غير معروف الآن'), findsOneWidget);

    await leave(tester);
  });

  testWidgets('a dropped socket is this app\'s fault, and says so', (
    WidgetTester tester,
  ) async {
    // "The driver has not moved" and "this phone stopped listening" look
    // identical on screen unless the app distinguishes them, and only one of
    // them is a reason to ring the store.
    api.reply(trackedJson());
    await show(tester, order: Order.fromJson(orderJson()));

    await channel.drop();
    await drain(tester);

    expect(find.textContaining('لا يوجد اتصال'), findsOneWidget);
    expect(find.text('يتم تحديث الموقع مباشرة'), findsNothing);

    await leave(tester);
  });

  testWidgets('the order leaving its window takes the map with it', (
    WidgetTester tester,
  ) async {
    // The fifteen-second poll returns `delivered` and the card goes, without
    // waiting for a socket event that may already have been missed.
    api.reply(trackedJson());
    await show(tester, order: Order.fromJson(orderJson()));
    expect(find.text('محمد في الطريق إليك'), findsOneWidget);

    await show(tester, order: Order.fromJson(orderJson(status: 'delivered')));

    expect(find.textContaining('في الطريق إليك'), findsNothing);
    expect(channel.unwatched, <String>['ord_1']);

    await leave(tester);
  });

  testWidgets('closing the screen leaves the room', (
    WidgetTester tester,
  ) async {
    api.reply(trackedJson());
    await show(tester, order: Order.fromJson(orderJson()));

    await leave(tester);

    expect(channel.unwatched, <String>['ord_1']);
  });
}
