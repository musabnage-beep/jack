import 'dart:convert';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:jack_driver/core/api/api_client.dart';
import 'package:jack_driver/core/api/api_exception.dart';
import 'package:jack_driver/core/auth/token_store.dart';
import 'package:jack_driver/data/auth_repository.dart';
import 'package:jack_driver/data/driver_repository.dart';
import 'package:jack_driver/data/orders_repository.dart';
import 'package:jack_driver/models/auth_user.dart';
import 'package:jack_driver/models/driver_profile.dart';
import 'package:jack_driver/models/earnings.dart';
import 'package:jack_driver/models/enums.dart';
import 'package:jack_driver/models/order.dart';
import 'package:jack_driver/models/paginated.dart';

import '../support/fixtures.dart';

/// Every request the app can make, recorded.
class _Recorder {
  final List<http.Request> requests = <http.Request>[];

  http.Client client(Object? Function(http.Request request) respond) =>
      MockClient((http.Request request) async {
        requests.add(request);
        final Object? body = respond(request);
        if (body is http.Response) return body;
        return http.Response.bytes(utf8.encode(jsonEncode(body)), 200);
      });

  http.Request get last => requests.last;

  Map<String, Object?> bodyOf(http.Request request) =>
      jsonDecode(request.body) as Map<String, Object?>;
}

/// Three windows, the debt, and the rate - exactly as `/driver/earnings/summary`
/// answers. Only `today` carries non-zero figures; the rest are here so the
/// parser is exercised on all three periods.
const Map<String, Object?> _summaryJson = <String, Object?>{
  'windows': <Map<String, Object?>>[
    <String, Object?>{
      'period': 'today',
      'from': '2026-03-13T21:00:00.000Z',
      'to': '2026-03-14T21:00:00.000Z',
      'deliveredOrders': 4,
      'earnings': 5000,
      'deliveryFees': 3000,
      'orderValue': 48000,
      'cashCollected': 12500,
      'cashOutstanding': 12500,
    },
    <String, Object?>{
      'period': 'week',
      'from': '2026-03-06T21:00:00.000Z',
      'to': '2026-03-13T21:00:00.000Z',
      'deliveredOrders': 0,
      'earnings': 0,
      'deliveryFees': 0,
      'orderValue': 0,
      'cashCollected': 0,
      'cashOutstanding': 0,
    },
    <String, Object?>{
      'period': 'month',
      'from': '2026-02-28T21:00:00.000Z',
      'to': '2026-03-31T21:00:00.000Z',
      'deliveredOrders': 0,
      'earnings': 0,
      'deliveryFees': 0,
      'orderValue': 0,
      'cashCollected': 0,
      'cashOutstanding': 0,
    },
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

  late _Recorder recorder;

  setUp(() {
    FlutterSecureStorage.setMockInitialValues(<String, String>{});
    recorder = _Recorder();
  });

  ApiClient clientFor(Object? Function(http.Request) respond) =>
      ApiClient(tokens: TokenStore(), httpClient: recorder.client(respond));

  /// The rule the whole driver surface is built on.
  ///
  /// PART 2: "Do not trust driverId from the mobile application. Derive driver
  /// identity from authentication." This test is the client half of that: if no
  /// request the app can construct ever names a driver, a courier, or a branch,
  /// then there is no parameter for a tampered client to lie in.
  group('no request identifies a driver, a courier or a branch', () {
    const List<String> forbidden = <String>[
      'driverid',
      'courierid',
      'branchid',
      'customerid',
      'userid',
    ];

    void assertAnonymous(http.Request request) {
      final String url = request.url.toString().toLowerCase();
      final String body = request.body.toLowerCase();
      for (final String parameter in forbidden) {
        expect(url, isNot(contains(parameter)), reason: '$parameter in URL');
        expect(body, isNot(contains(parameter)), reason: '$parameter in body');
      }
    }

    test('across every driver endpoint the app knows how to call', () async {
      final ApiClient api = clientFor((http.Request request) {
        final String path = request.url.path;
        if (path.endsWith('/driver/orders')) {
          return pageJson(<Map<String, Object?>>[orderJson()]);
        }
        if (path.contains('/driver/orders/')) return orderJson();
        if (path.endsWith('/driver/earnings/summary')) {
          return _summaryJson;
        }
        return driverProfileJson();
      });
      await api.adopt(
        StoredSession(
          accessToken: 'a',
          refreshToken: 'r',
          expiresAt: DateTime.now().toUtc().add(const Duration(minutes: 15)),
        ),
      );

      final DriverRepository drivers = DriverRepository(api);
      final OrdersRepository orders = OrdersRepository(api);

      await drivers.profile();
      await drivers.changeShift(DriverShiftAction.goOnline);
      await drivers.heartbeat();
      await drivers.earningsSummary();
      await orders.list();
      await orders.find('ord_1');
      await orders.act(
        'ord_1',
        DriverOrderAction.markPickedUp,
        idempotencyKey: 'key-1',
      );

      expect(recorder.requests, hasLength(7));
      recorder.requests.forEach(assertAnonymous);
    });
  });

  group('DriverRepository', () {
    late ApiClient api;

    setUp(() async {
      api = clientFor((http.Request request) => driverProfileJson());
      await api.adopt(
        StoredSession(
          accessToken: 'a',
          refreshToken: 'r',
          expiresAt: DateTime.now().toUtc().add(const Duration(minutes: 15)),
        ),
      );
    });

    test('profile reads /driver/me', () async {
      final DriverProfile profile = await DriverRepository(api).profile();

      expect(recorder.last.url.path, '/api/v1/driver/me');
      expect(recorder.last.method, 'GET');
      expect(profile.id, 'courier_1');
      expect(profile.branchId, 'branch_riyadh');
      expect(profile.availability, DriverAvailability.online);
      expect(profile.vehicleType, VehicleType.motorcycle);
    });

    test('a shift change sends an action, never a state', () async {
      await DriverRepository(api).changeShift(DriverShiftAction.goOffline);

      final http.Request request = recorder.last;
      expect(request.method, 'PATCH');
      expect(request.url.path, '/api/v1/driver/me/availability');
      expect(recorder.bodyOf(request), <String, Object?>{
        'action': 'go_offline',
      });
      // The app is not allowed to assert a state, only to ask for a change.
      expect(recorder.bodyOf(request).containsKey('availability'), isFalse);
    });

    test('the heartbeat carries no payload at all', () async {
      await DriverRepository(api).heartbeat();

      final http.Request request = recorder.last;
      expect(request.method, 'POST');
      expect(request.url.path, '/api/v1/driver/me/heartbeat');
      expect(request.body, isEmpty);
    });

    test('the earnings summary sends no window of its own', () async {
      // The app used to compute "since Riyadh midnight" and send it. It no
      // longer can: the branch's week starts on a Saturday and a handset left
      // on another country's clock would name a different Saturday, then show
      // the driver a total the branch could not reproduce.
      final ApiClient summaryApi = clientFor(
        (http.Request request) => _summaryJson,
      );

      final DriverEarningsSummary summary = await DriverRepository(
        summaryApi,
      ).earningsSummary();

      expect(recorder.last.url.path, '/api/v1/driver/earnings/summary');
      expect(recorder.last.url.queryParameters, isEmpty);

      // Pay and cash held are separate figures and nothing in the app adds
      // them: one is the driver's money, the other is the branch's.
      expect(summary.window(EarningsPeriod.today)?.earnings, 5000);
      expect(summary.window(EarningsPeriod.today)?.cashCollected, 12500);
      // And cash in hand belongs to no window at all - it is what is owed
      // tonight, including notes taken on an earlier day.
      expect(summary.cashInHand, 18500);
      expect(summary.compensation.perDeliveryFee, 500);
    });
  });

  group('OrdersRepository', () {
    late ApiClient api;

    setUp(() {
      api = clientFor((http.Request request) {
        if (request.method == 'POST') return orderJson(status: 'picked_up');
        if (request.url.path.endsWith('/driver/orders')) {
          return pageJson(<Map<String, Object?>>[orderJson()]);
        }
        return orderJson();
      });
    });

    test('the list is scoped by the server, and paged by the app', () async {
      final Paginated<Order> page = await OrdersRepository(
        api,
      ).list(page: 2, limit: 10);

      expect(recorder.last.url.path, '/api/v1/driver/orders');
      expect(recorder.last.url.queryParameters, <String, String>{
        'scope': 'active',
        'page': '2',
        'limit': '10',
      });
      expect(page.items, hasLength(1));
      expect(page.hasNext, isFalse);
    });

    test('history is a scope, not a different endpoint', () async {
      await OrdersRepository(api).list(scope: DriverOrderScope.history);
      expect(recorder.last.url.queryParameters['scope'], 'history');
    });

    test('an action sends an action and never a status', () async {
      final Order updated = await OrdersRepository(
        api,
      ).act('ord_1', DriverOrderAction.markPickedUp, idempotencyKey: 'key-1');

      final http.Request request = recorder.last;
      expect(request.url.path, '/api/v1/driver/orders/ord_1/actions');
      expect(recorder.bodyOf(request), <String, Object?>{
        'action': 'mark_picked_up',
      });
      expect(recorder.bodyOf(request).containsKey('status'), isFalse);
      expect(updated.status, OrderStatus.pickedUp);
    });

    test('every step carries the key of the tap that asked for it', () async {
      await OrdersRepository(
        api,
      ).act('ord_1', DriverOrderAction.markPickedUp, idempotencyKey: 'key-1');

      // Lower-cased by `http.Request`, which is why this is not 'Idempotency-Key'.
      expect(recorder.last.headers['idempotency-key'], 'key-1');
    });

    test('a failure reason rides along when there is one', () async {
      await OrdersRepository(api).act(
        'ord_1',
        DriverOrderAction.markDeliveryFailed,
        idempotencyKey: 'key-1',
        reason: 'العميل لا يرد',
      );

      expect(recorder.bodyOf(recorder.last), <String, Object?>{
        'action': 'mark_delivery_failed',
        'reason': 'العميل لا يرد',
      });
    });

    test('and the keys are absent, not null, when there is not', () async {
      await OrdersRepository(
        api,
      ).act('ord_1', DriverOrderAction.markDelivered, idempotencyKey: 'key-1');
      expect(recorder.bodyOf(recorder.last).keys, <String>['action']);
    });
  });

  group('AuthRepository', () {
    test(
      'requesting a code asks for a login and gets back an expiry',
      () async {
        final ApiClient api = clientFor(
          (http.Request request) => <String, Object?>{
            'expiresAt': '2026-03-14T09:35:00.000Z',
          },
        );

        final DateTime expiresAt = await AuthRepository(
          api,
        ).requestOtp('+966512345678');

        final http.Request request = recorder.last;
        expect(request.url.path, '/api/v1/auth/otp/request');
        expect(request.headers.containsKey('authorization'), isFalse);
        expect(recorder.bodyOf(request), <String, Object?>{
          'phone': '+966512345678',
          'purpose': 'login',
        });
        expect(expiresAt, DateTime.utc(2026, 3, 14, 9, 35));
      },
    );

    test('verifying a code adopts the session it returns', () async {
      final ApiClient api = clientFor(
        (http.Request request) => <String, Object?>{
          'user': <String, Object?>{
            'id': 'user_1',
            'role': 'driver',
            'status': 'active',
            'fullName': 'فهد العتيبي',
            'phone': '+966512345678',
          },
          'tokens': <String, Object?>{
            'accessToken': 'access_1',
            'refreshToken': 'refresh_1',
            'expiresIn': 900,
            'tokenType': 'Bearer',
          },
          'isNewAccount': false,
        },
      );

      final AuthUser user = await AuthRepository(
        api,
      ).verifyOtp('+966512345678', '123456');

      expect(user.isDriver, isTrue);
      expect(api.isAuthenticated, isTrue);
      expect(api.session?.refreshToken, 'refresh_1');
      // Persisted, so the driver is still signed in after a restart.
      expect(await TokenStore().read(), isNotNull);
    });

    test(
      'a customer signing in is refused, and their token is given back',
      () async {
        final ApiClient api = clientFor(
          (http.Request request) => request.url.path.endsWith('/auth/logout')
              ? http.Response('', 204)
              : <String, Object?>{
                  'user': <String, Object?>{
                    'id': 'user_2',
                    'role': 'customer',
                    'status': 'active',
                    'fullName': 'سارة الدوسري',
                    'phone': '+966511111111',
                  },
                  'tokens': <String, Object?>{
                    'accessToken': 'access_2',
                    'refreshToken': 'refresh_2',
                    'expiresIn': 900,
                    'tokenType': 'Bearer',
                  },
                  'isNewAccount': false,
                },
        );

        await expectLater(
          AuthRepository(api).verifyOtp('+966511111111', '123456'),
          throwsA(
            isA<ApiException>()
                .having((ApiException e) => e.statusCode, 'statusCode', 403)
                .having(
                  (ApiException e) => e.code,
                  'code',
                  ErrorCodes.forbidden,
                ),
          ),
        );

        expect(api.isAuthenticated, isFalse);
        expect(await TokenStore().read(), isNull);
        // The credential was real and is not this app's to keep.
        expect(
          recorder.requests.map((http.Request r) => r.url.path),
          contains('/api/v1/auth/logout'),
        );
      },
    );

    test(
      'a session with no refresh token is rejected rather than half-kept',
      () async {
        final ApiClient api = clientFor(
          (http.Request request) => <String, Object?>{
            'user': <String, Object?>{
              'id': 'user_1',
              'role': 'driver',
              'status': 'active',
              'fullName': 'فهد العتيبي',
              'phone': '+966512345678',
            },
            'tokens': <String, Object?>{
              'accessToken': 'access_1',
              'expiresIn': 900,
              'tokenType': 'Bearer',
            },
            'isNewAccount': false,
          },
        );

        await expectLater(
          AuthRepository(api).verifyOtp('+966512345678', '123456'),
          throwsA(
            isA<ApiException>().having(
              (ApiException e) => e.code,
              'code',
              ErrorCodes.malformedResponse,
            ),
          ),
        );
        expect(api.isAuthenticated, isFalse);
      },
    );

    test(
      'signing out clears the handset even when the server cannot be reached',
      () async {
        final ApiClient api = clientFor(
          (http.Request request) => http.Response('', 503),
        );
        await api.adopt(
          StoredSession(
            accessToken: 'a',
            refreshToken: 'r',
            expiresAt: DateTime.now().toUtc().add(const Duration(minutes: 15)),
          ),
        );

        await AuthRepository(api).logout();

        expect(api.isAuthenticated, isFalse);
        expect(await TokenStore().read(), isNull);
      },
    );
  });
}
