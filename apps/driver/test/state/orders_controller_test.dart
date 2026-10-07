import 'dart:async';
import 'dart:convert';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:jack_driver/core/api/api_client.dart';
import 'package:jack_driver/core/api/api_exception.dart';
import 'package:jack_driver/core/auth/token_store.dart';
import 'package:jack_driver/data/orders_repository.dart';
import 'package:jack_driver/models/enums.dart';
import 'package:jack_driver/models/order.dart';
import 'package:jack_driver/state/orders_controller.dart';

import '../support/fixtures.dart';

/// A stand-in for `/driver/orders`, holding one order and the status it is in.
///
/// It resolves actions the way the server does - by looking at the status the
/// order is actually in - rather than believing whatever the app sends. That is
/// the only way a test can tell an app that reports steps from an app that
/// decides them.
class _Server {
  _Server({this.status = 'courier_assigned'});

  String status;

  /// Set to refuse the next action with this response instead of advancing.
  http.Response? refusal;

  /// Set to fail the next action at the transport, before it ever arrives.
  bool offline = false;

  /// Completes the in-flight action, when one is being held open.
  Completer<void>? hold;

  final List<http.Request> actions = <http.Request>[];

  /// The server's own transition table, for the driver's rows only.
  static const Map<String, String> _advances = <String, String>{
    'accept_assignment': 'driver_accepted',
    'decline_assignment': 'delivery_requested',
    'mark_at_store': 'driver_at_store',
    'mark_picked_up': 'picked_up',
    'mark_out_for_delivery': 'out_for_delivery',
    'mark_arrived': 'arrived',
    'mark_delivered': 'delivered',
    'mark_delivery_failed': 'delivery_failed',
  };

  List<String> get sentActions => actions
      .map(
        (http.Request r) =>
            (jsonDecode(r.body) as Map<String, Object?>)['action']! as String,
      )
      .toList();

  List<String?> get sentKeys =>
      actions.map((http.Request r) => r.headers['idempotency-key']).toList();

  http.Client get client => MockClient((http.Request request) async {
    if (request.url.path.endsWith('/auth/refresh')) {
      // The refresh token is as dead as the access token it was sent to
      // replace. A rotation the server refuses is final.
      return _error(401, ErrorCodes.tokenInvalid, 'انتهت صلاحية الجلسة.');
    }
    if (request.method != 'POST') {
      return _ok(pageJson(<Map<String, Object?>>[orderJson(status: status)]));
    }

    actions.add(request);
    if (offline) throw http.ClientException('no route to host');

    final Completer<void>? gate = hold;
    if (gate != null) await gate.future;

    final http.Response? refused = refusal;
    if (refused != null) {
      refusal = null;
      return refused;
    }

    final String action =
        (jsonDecode(request.body) as Map<String, Object?>)['action']! as String;
    status = _advances[action]!;
    return _ok(orderJson(status: status));
  });

  static http.Response _ok(Object? body) =>
      http.Response.bytes(utf8.encode(jsonEncode(body)), 201);
}

http.Response _error(int status, String code, String message) =>
    http.Response.bytes(
      utf8.encode(
        jsonEncode(<String, Object?>{
          'statusCode': status,
          'code': code,
          'message': message,
        }),
      ),
      status,
    );

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() => FlutterSecureStorage.setMockInitialValues(<String, String>{}));

  Future<(OrdersController, _Server)> boot({
    String status = 'courier_assigned',
  }) async {
    final _Server server = _Server(status: status);
    final ApiClient api = ApiClient(
      tokens: TokenStore(),
      httpClient: server.client,
    );
    await api.adopt(
      StoredSession(
        accessToken: 'a',
        refreshToken: 'r',
        expiresAt: DateTime.now().toUtc().add(const Duration(minutes: 15)),
      ),
    );

    final OrdersController controller = OrdersController(OrdersRepository(api));
    await controller.loadActive();
    return (controller, server);
  }

  Order only(OrdersController controller) => controller.activeOrders.single;

  group('the delivery leg', () {
    test('walks forward one server-confirmed step at a time', () async {
      final (OrdersController controller, _Server server) = await boot();

      // Answering the offer is not a "next step" - it is a question with two
      // answers - so it is pressed by name. Everything after it is whatever the
      // order says comes next, which is what the button is labelled from.
      await controller.report(
        only(controller),
        DriverOrderAction.acceptAssignment,
      );
      expect(only(controller).status, OrderStatus.driverAccepted);

      final List<OrderStatus> walked = <OrderStatus>[];
      for (int step = 0; step < 5; step++) {
        final Order order = only(controller);
        final DriverOrderAction? next = order.nextAction;
        if (next == null) break;
        await controller.report(order, next);
        walked.add(only(controller).status);
      }

      expect(walked, <OrderStatus>[
        OrderStatus.driverAtStore,
        OrderStatus.pickedUp,
        OrderStatus.outForDelivery,
        OrderStatus.arrived,
        OrderStatus.delivered,
      ]);
      expect(server.sentActions, <String>[
        'accept_assignment',
        'mark_at_store',
        'mark_picked_up',
        'mark_out_for_delivery',
        'mark_arrived',
        'mark_delivered',
      ]);
      // A delivered order offers nothing further, in either direction.
      expect(only(controller).nextAction, isNull);
      expect(only(controller).canReportFailure, isFalse);
    });

    test('a pickup is never reported before arriving at the branch', () async {
      // The server refuses `mark_picked_up` from `driver_accepted` for a driver,
      // so an app that offered it would be offering a button that cannot work.
      final (OrdersController controller, _) = await boot(
        status: 'driver_accepted',
      );

      expect(only(controller).nextAction, DriverOrderAction.markAtStore);
    });
  });

  group('one tap is one request', () {
    test('a second tap while the first is in flight is ignored', () async {
      final (OrdersController controller, _Server server) = await boot();
      server.hold = Completer<void>();

      final Order order = only(controller);
      final Future<Order?> first = controller.report(
        order,
        DriverOrderAction.acceptAssignment,
      );
      final Future<Order?> second = controller.report(
        order,
        DriverOrderAction.acceptAssignment,
      );

      server.hold!.complete();
      final List<Order?> results = await Future.wait(<Future<Order?>>[
        first,
        second,
      ]);

      expect(server.actions, hasLength(1));
      expect(results.first?.status, OrderStatus.driverAccepted);
      // The ignored tap reports nothing rather than inventing a refusal.
      expect(results.last, isNull);
      expect(controller.actionError, isNull);
    });

    test('the driver is told when a step has not landed', () async {
      final (OrdersController controller, _Server server) = await boot();
      server.offline = true;

      final Order? updated = await controller.report(
        only(controller),
        DriverOrderAction.acceptAssignment,
      );

      // Nothing on screen may move. The one thing worse than a driver not
      // knowing whether a step landed is being told it did when it did not.
      expect(updated, isNull);
      expect(only(controller).status, OrderStatus.courierAssigned);
      expect(controller.actionError?.isNetwork, isTrue);
    });
  });

  group('the idempotency key belongs to the tap', () {
    test('a retry after a dead spot repeats the key, not the intent', () async {
      final (OrdersController controller, _Server server) = await boot();

      server.offline = true;
      await controller.report(
        only(controller),
        DriverOrderAction.acceptAssignment,
      );

      server.offline = false;
      await controller.report(
        only(controller),
        DriverOrderAction.acceptAssignment,
      );

      expect(server.sentKeys, hasLength(2));
      expect(server.sentKeys.first, isNotNull);
      // Same key: the server can recognise the second request as the first one
      // arriving twice, rather than as a driver accepting the same order twice.
      expect(server.sentKeys.first, server.sentKeys.last);
    });

    test('a server error is a retry too, and keeps the key', () async {
      final (OrdersController controller, _Server server) = await boot();

      server.refusal = _error(500, 'INTERNAL_ERROR', 'حدث خطأ غير متوقع.');
      await controller.report(
        only(controller),
        DriverOrderAction.acceptAssignment,
      );
      await controller.report(
        only(controller),
        DriverOrderAction.acceptAssignment,
      );

      expect(server.sentKeys.first, server.sentKeys.last);
      expect(only(controller).status, OrderStatus.driverAccepted);
    });

    test('a settled refusal gives the key back', () async {
      // The server released the key when it refused, so holding on to it here
      // would mean the next honest attempt collided with a dead claim.
      final (OrdersController controller, _Server server) = await boot();

      server.refusal = _error(
        409,
        ErrorCodes.illegalStatusTransition,
        'لا يمكن تنفيذ هذا الإجراء على الطلب في حالته الحالية.',
      );
      await controller.report(
        only(controller),
        DriverOrderAction.acceptAssignment,
      );
      await controller.report(
        only(controller),
        DriverOrderAction.acceptAssignment,
      );

      expect(server.sentKeys.first, isNot(server.sentKeys.last));
    });

    test('each step of the leg is its own tap', () async {
      final (OrdersController controller, _Server server) = await boot();

      await controller.report(
        only(controller),
        DriverOrderAction.acceptAssignment,
      );
      await controller.report(only(controller), DriverOrderAction.markAtStore);

      expect(server.sentKeys.first, isNot(server.sentKeys.last));
    });

    test('signing out forgets what was never answered', () async {
      final (OrdersController controller, _Server server) = await boot();

      server.offline = true;
      await controller.report(
        only(controller),
        DriverOrderAction.acceptAssignment,
      );

      controller.reset();
      server.offline = false;
      await controller.loadActive();
      await controller.report(
        only(controller),
        DriverOrderAction.acceptAssignment,
      );

      expect(server.sentKeys.first, isNot(server.sentKeys.last));
    });
  });

  group('the order moved underneath the driver', () {
    test('a branch cancellation is surfaced, not overwritten', () async {
      final (OrdersController controller, _Server server) = await boot(
        status: 'out_for_delivery',
      );

      server.refusal = _error(
        409,
        ErrorCodes.orderAlreadyTerminal,
        'تم إلغاء الطلب من الفرع.',
      );
      final Order? updated = await controller.report(
        only(controller),
        DriverOrderAction.markDelivered,
      );

      expect(updated, isNull);
      expect(controller.actionError?.code, ErrorCodes.orderAlreadyTerminal);
      expect(only(controller).status, OrderStatus.outForDelivery);
    });

    test('an order reassigned away is simply not theirs', () async {
      // Reassignment is not an error the driver can act on: the order stops
      // being visible to them at all, which is what a 404 says here.
      final (OrdersController controller, _Server server) = await boot();

      server.refusal = _error(
        404,
        ErrorCodes.notFound,
        'الطلب غير موجود أو لم يعد مسنداً إليك.',
      );
      final Order? updated = await controller.report(
        only(controller),
        DriverOrderAction.acceptAssignment,
      );

      expect(updated, isNull);
      expect(controller.actionError?.statusCode, 404);
    });

    test('so is an order belonging to another driver', () async {
      final (OrdersController controller, _Server server) = await boot();

      server.refusal = _error(404, ErrorCodes.notFound, 'الطلب غير موجود.');
      await controller.report(
        only(controller),
        DriverOrderAction.acceptAssignment,
      );

      expect(controller.actionError?.code, ErrorCodes.notFound);
      expect(only(controller).status, OrderStatus.courierAssigned);
    });

    test('an expired session refuses the step rather than faking it', () async {
      // One rotation is attempted and refused, and the 401 then reaches the
      // driver as a refusal. It must not reach them as a delivery.
      final (OrdersController controller, _Server server) = await boot();

      server.refusal = _error(
        401,
        ErrorCodes.tokenExpired,
        'انتهت صلاحية الجلسة.',
      );
      final Order? updated = await controller.report(
        only(controller),
        DriverOrderAction.acceptAssignment,
      );

      expect(updated, isNull);
      expect(controller.actionError?.requiresReauth, isTrue);
      expect(only(controller).status, OrderStatus.courierAssigned);
    });
  });
}
