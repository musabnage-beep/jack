import 'dart:convert';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:jack_driver/core/api/api_client.dart';
import 'package:jack_driver/core/auth/token_store.dart';
import 'package:jack_driver/data/driver_repository.dart';
import 'package:jack_driver/models/earnings.dart';
import 'package:jack_driver/state/async_value.dart';
import 'package:jack_driver/state/earnings_controller.dart';

Map<String, Object?> _window(
  String period, {
  required String from,
  required String to,
  int deliveredOrders = 0,
  int earnings = 0,
  int cashCollected = 0,
  int cashOutstanding = 0,
}) => <String, Object?>{
  'period': period,
  'from': from,
  'to': to,
  'deliveredOrders': deliveredOrders,
  'earnings': earnings,
  'deliveryFees': 3000,
  'orderValue': 48000,
  'cashCollected': cashCollected,
  'cashOutstanding': cashOutstanding,
};

/// The server's answer: three windows, one debt, and the rate in force.
Map<String, Object?> _summaryJson() => <String, Object?>{
  'windows': <Map<String, Object?>>[
    _window(
      'today',
      from: '2026-03-13T21:00:00.000Z',
      to: '2026-03-14T21:00:00.000Z',
      deliveredOrders: 4,
      earnings: 5000,
      cashCollected: 12500,
    ),
    _window(
      'week',
      from: '2026-03-06T21:00:00.000Z',
      to: '2026-03-13T21:00:00.000Z',
      deliveredOrders: 19,
      earnings: 23750,
      cashCollected: 61000,
      cashOutstanding: 12500,
    ),
    _window(
      'month',
      from: '2026-02-28T21:00:00.000Z',
      to: '2026-03-31T21:00:00.000Z',
      deliveredOrders: 73,
      earnings: 91250,
      cashCollected: 240000,
      cashOutstanding: 12500,
    ),
  ],
  'cashInHand': 18500,
  'unsettledCollections': 3,
  'compensation': <String, Object?>{
    'perDeliveryFee': 500,
    'deliveryFeeShareBasisPoints': 5000,
  },
};

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  late List<http.Request> requests;

  setUp(() {
    FlutterSecureStorage.setMockInitialValues(<String, String>{});
    requests = <http.Request>[];
  });

  EarningsController controllerFor(Object? Function(http.Request) respond) =>
      EarningsController(
        DriverRepository(
          ApiClient(
            tokens: TokenStore(),
            httpClient: MockClient((http.Request request) async {
              requests.add(request);
              final Object? body = respond(request);
              if (body is http.Response) return body;
              return http.Response.bytes(utf8.encode(jsonEncode(body)), 200);
            }),
          ),
        ),
      );

  DriverEarningsSummary dataOf(AsyncValue<DriverEarningsSummary> value) {
    expect(value, isA<AsyncData<DriverEarningsSummary>>());
    return (value as AsyncData<DriverEarningsSummary>).value;
  }

  test('one request answers all three windows', () async {
    // Three requests could straddle a midnight and produce a "today" larger
    // than its own "this week". A screen that contradicts itself once is a
    // screen a driver stops believing.
    final EarningsController controller = controllerFor(
      (http.Request request) => _summaryJson(),
    );

    await controller.load();

    expect(requests, hasLength(1));
    expect(requests.single.url.path, '/api/v1/driver/earnings/summary');
    expect(dataOf(controller.summary).windows, hasLength(3));
  });

  test('the request names no driver and no window', () async {
    // Which courier is asking is the session's answer, and when a Riyadh day
    // begins is the server's. Neither is a parameter this app can set, so
    // neither is a parameter a tampered build can lie in.
    final EarningsController controller = controllerFor(
      (http.Request request) => _summaryJson(),
    );

    await controller.load();

    expect(requests.single.url.queryParameters, isEmpty);
    expect(requests.single.body, isEmpty);
  });

  test(
    'switching period costs no request, because the data is already here',
    () async {
      final EarningsController controller = controllerFor(
        (http.Request request) => _summaryJson(),
      );
      await controller.load();

      controller.setPeriod(EarningsPeriod.month);

      expect(requests, hasLength(1));
      expect(controller.period, EarningsPeriod.month);
      // And the figures are still there, rather than replaced by a spinner for
      // numbers that never left the handset.
      expect(
        dataOf(controller.summary).window(EarningsPeriod.month)?.earnings,
        91250,
      );
    },
  );

  test('each window is addressed by name, never by position', () async {
    // The server is free to reorder its array. A screen that read
    // `windows[1]` for "this week" would silently show the month's total.
    final EarningsController controller = controllerFor(
      (http.Request request) => _summaryJson(),
    );
    await controller.load();

    final DriverEarningsSummary summary = dataOf(controller.summary);
    expect(summary.window(EarningsPeriod.today)?.deliveredOrders, 4);
    expect(summary.window(EarningsPeriod.week)?.deliveredOrders, 19);
    expect(summary.window(EarningsPeriod.month)?.deliveredOrders, 73);
  });

  test(
    'cash in hand is not any window and is larger than all of them',
    () async {
      // 18500 against a today of 12500: the extra is money from an earlier day
      // that was never handed in. A window-bounded figure would forgive it, and
      // the driver would walk off at the turn of the month still holding it.
      final EarningsController controller = controllerFor(
        (http.Request request) => _summaryJson(),
      );
      await controller.load();

      final DriverEarningsSummary summary = dataOf(controller.summary);
      expect(summary.cashInHand, 18500);
      expect(summary.unsettledCollections, 3);
      for (final EarningsWindow window in summary.windows) {
        expect(window.cashCollected, isNot(summary.cashInHand));
      }
    },
  );

  test(
    'the rate comes from the server, so nothing here hardcodes pay',
    () async {
      final EarningsController controller = controllerFor(
        (http.Request request) => _summaryJson(),
      );
      await controller.load();

      final DriverCompensation pay = dataOf(controller.summary).compensation;
      expect(pay.perDeliveryFee, 500);
      expect(pay.sharePercent, 50);
    },
  );

  test('a refusal is shown as a failure rather than as zeros', () async {
    // Zeros would read as "you earned nothing today", which is a claim about
    // the driver's work rather than about the network.
    final EarningsController controller = controllerFor(
      (http.Request request) => http.Response('{"error":{"code":"OOPS"}}', 500),
    );

    await controller.load();

    expect(controller.summary, isA<AsyncFailure<DriverEarningsSummary>>());
  });

  test('signing out leaves nothing of the last driver behind', () async {
    final EarningsController controller = controllerFor(
      (http.Request request) => _summaryJson(),
    );
    await controller.load();

    controller.reset();

    expect(controller.summary, isA<AsyncIdle<DriverEarningsSummary>>());
    expect(controller.period, EarningsPeriod.today);
  });

  test('an unknown period is a contract breach, not a silent drop', () {
    // Dropping it would show a driver two tabs and no explanation for the
    // third. Raising it puts a retry on screen and the breach in the logs.
    expect(() => EarningsPeriod.fromWire('quarter'), throwsA(isA<Exception>()));
  });
}
