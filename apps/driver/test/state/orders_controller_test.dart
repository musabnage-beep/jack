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

  /// Set to refuse the next request for a fresh code - usually the cooldown.
  http.Response? codeRefusal;

  /// Set to fail the next action at the transport, before it ever arrives.
  bool offline = false;

  /// Completes the in-flight action, when one is being held open.
  Completer<void>? hold;

  /// Completes the in-flight read of the history, when one is held open.
  ///
  /// Separate from [hold] on purpose: a reported step re-reads the active list
  /// in its `finally`, and one shared gate would have that read wait on the
  /// very action it follows.
  Completer<void>? historyHold;

  /// This server has three pages of history, with one order on each.
  static const int historyPages = 3;

  /// The `page` of each history read, in the order the reads arrived.
  final List<int> historyPagesRead = <int>[];

  final List<http.Request> actions = <http.Request>[];

  /// Requests for a fresh code on the customer's screen.
  final List<http.Request> reissues = <http.Request>[];

  /// The code the imaginary customer is reading off their imaginary screen.
  ///
  /// The app never learns it - that is the point of the whole feature - so a
  /// test that wants to submit the right one has to be told it the same way the
  /// driver is: out of band.
  String issued = '4071';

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

  /// The code submitted with each action, mostly null.
  List<String?> get sentCodes => actions
      .map(
        (http.Request r) =>
            (jsonDecode(r.body) as Map<String, Object?>)['deliveryCode']
                as String?,
      )
      .toList();

  http.Client get client => MockClient((http.Request request) async {
    if (request.url.path.endsWith('/auth/refresh')) {
      // The refresh token is as dead as the access token it was sent to
      // replace. A rotation the server refuses is final.
      return _error(401, ErrorCodes.tokenInvalid, 'انتهت صلاحية الجلسة.');
    }
    if (request.method != 'POST') {
      if (request.url.queryParameters['scope'] == 'history') {
        final int page = int.parse(request.url.queryParameters['page'] ?? '1');
        historyPagesRead.add(page);
        if (offline) throw http.ClientException('no route to host');
        final Completer<void>? gate = historyHold;
        if (gate != null) await gate.future;
        return _ok(
          pageJson(
            <Map<String, Object?>>[
              orderJson(id: 'ord_past_$page', status: 'delivered'),
            ],
            page: page,
            totalPages: historyPages,
          ),
        );
      }
      return _ok(pageJson(<Map<String, Object?>>[orderJson(status: status)]));
    }

    if (request.url.path.endsWith('/delivery-code')) {
      reissues.add(request);
      final http.Response? refused = codeRefusal;
      if (refused != null) {
        codeRefusal = null;
        return refused;
      }
      // Every reissue is a different code, and every previous one is dead. The
      // app must not be able to carry a guess across that line.
      issued = issued == '4071' ? '8265' : '4071';
      return _ok(<String, Object?>{
        'orderId': 'ord_1',
        'expiresAt': DateTime.utc(2026, 3, 14, 10).toIso8601String(),
      });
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

    final Map<String, Object?> body =
        jsonDecode(request.body) as Map<String, Object?>;
    final String action = body['action']! as String;

    // The gate, where the real server has it. A `mark_delivered` carrying the
    // wrong code - or no code at all - is refused here, so a test cannot walk
    // the leg to its end by accident and call that a passing delivery.
    if (action == 'mark_delivered' && body['deliveryCode'] != issued) {
      return _error(
        400,
        ErrorCodes.otpInvalid,
        'الرمز غير صحيح. تأكد من العميل وأعد الإدخال.',
      );
    }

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
        // The last step is the only one that needs anything said at the door,
        // and it is said out of band: the code comes from the customer, not from
        // anything this app is holding.
        await controller.report(
          order,
          next,
          deliveryCode: next == DriverOrderAction.markDelivered
              ? server.issued
              : null,
        );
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

  /// The code the customer reads out, from the one app that must never hold it.
  ///
  /// Everything here is about the app not knowing the answer. It submits what it
  /// was typed, it reports what it was told, and it never retries a guess on its
  /// own - because a retried guess spends one of five attempts on a decision the
  /// driver did not make.
  group('the delivery code', () {
    test('travels with the step, and only with that step', () async {
      final (OrdersController controller, _Server server) = await boot(
        status: 'arrived',
      );

      await controller.report(
        only(controller),
        DriverOrderAction.markDelivered,
        deliveryCode: server.issued,
      );

      expect(only(controller).status, OrderStatus.delivered);
      expect(server.sentCodes, <String?>[server.issued]);
    });

    test('is not invented when the driver has not typed one', () async {
      // The field is absent rather than empty. An empty string is a submission
      // and would spend an attempt; absence is the app saying nothing.
      final (OrdersController controller, _Server server) = await boot(
        status: 'arrived',
      );

      await controller.report(only(controller), DriverOrderAction.markArrived);

      expect(server.sentCodes, <String?>[null]);
    });

    test('a wrong code leaves the order exactly where it was', () async {
      final (OrdersController controller, _Server server) = await boot(
        status: 'arrived',
      );

      final Order? updated = await controller.report(
        only(controller),
        DriverOrderAction.markDelivered,
        deliveryCode: '9999',
      );

      expect(updated, isNull);
      expect(controller.actionError?.code, ErrorCodes.otpInvalid);
      expect(only(controller).status, OrderStatus.arrived);
    });

    test('a second guess is a second tap, with its own key', () async {
      // The hazard this exists for: an idempotency key keyed on the action alone
      // would have the server answer the corrected code with the typo's
      // refusal, leaving a driver who misheard a digit stuck on it forever.
      final (OrdersController controller, _Server server) = await boot(
        status: 'arrived',
      );

      await controller.report(
        only(controller),
        DriverOrderAction.markDelivered,
        deliveryCode: '9999',
      );
      await controller.report(
        only(controller),
        DriverOrderAction.markDelivered,
        deliveryCode: server.issued,
      );

      expect(server.sentKeys.first, isNot(server.sentKeys.last));
      expect(only(controller).status, OrderStatus.delivered);
    });

    test('the same guess retried after a dead spot keeps its key', () async {
      // A lost reply is not a second guess. Reusing the key is how the server
      // gets to recognise one tap arriving twice and charge for it once.
      final (OrdersController controller, _Server server) = await boot(
        status: 'arrived',
      );

      server.offline = true;
      await controller.report(
        only(controller),
        DriverOrderAction.markDelivered,
        deliveryCode: server.issued,
      );

      server.offline = false;
      await controller.report(
        only(controller),
        DriverOrderAction.markDelivered,
        deliveryCode: server.issued,
      );

      expect(server.sentKeys.first, server.sentKeys.last);
      expect(only(controller).status, OrderStatus.delivered);
    });

    test('asking for a new code says so and nothing more', () async {
      final (OrdersController controller, _Server server) = await boot(
        status: 'arrived',
      );

      final bool sent = await controller.resendDeliveryCode(only(controller));

      expect(sent, isTrue);
      expect(server.reissues, hasLength(1));
      expect(controller.actionError, isNull);
      // No order came back, so nothing on screen moved. The customer's phone is
      // where the result of this lands.
      expect(only(controller).status, OrderStatus.arrived);
    });

    test('a new code throws away every guess made at the old one', () async {
      // Otherwise the first guess at the new code collides with the key of a
      // guess at a code that no longer exists, and the driver is answered with
      // a refusal about a dead secret.
      final (OrdersController controller, _Server server) = await boot(
        status: 'arrived',
      );

      await controller.report(
        only(controller),
        DriverOrderAction.markDelivered,
        deliveryCode: '9999',
      );
      await controller.resendDeliveryCode(only(controller));
      await controller.report(
        only(controller),
        DriverOrderAction.markDelivered,
        deliveryCode: '9999',
      );

      expect(server.sentKeys.first, isNot(server.sentKeys.last));
    });

    test('the cooldown reaches the driver as the answer it is', () async {
      // "Wait a minute" is the brute-force defence doing its job, not a fault.
      // Swallowing it would have a driver hammering the button at a door.
      final (OrdersController controller, _Server server) = await boot(
        status: 'arrived',
      );

      server.codeRefusal = _error(
        429,
        ErrorCodes.rateLimitExceeded,
        'تم إرسال رمز قبل قليل.',
      );
      final bool sent = await controller.resendDeliveryCode(only(controller));

      expect(sent, isFalse);
      expect(controller.actionError?.code, ErrorCodes.rateLimitExceeded);
    });

    test('a resend refused before arriving is refused, not retried', () async {
      final (OrdersController controller, _Server server) = await boot(
        status: 'out_for_delivery',
      );

      server.codeRefusal = _error(
        409,
        ErrorCodes.illegalStatusTransition,
        'سجّل وصولك إلى العميل أولاً.',
      );
      final bool sent = await controller.resendDeliveryCode(only(controller));

      expect(sent, isFalse);
      expect(server.reissues, hasLength(1));
    });

    test('a resend while a step is in flight is ignored', () async {
      // One request at a time, the same rule the action bar lives by. A resend
      // racing a delivery would be two answers to the same doorstep.
      final (OrdersController controller, _Server server) = await boot(
        status: 'arrived',
      );
      server.hold = Completer<void>();

      final Future<Order?> delivering = controller.report(
        only(controller),
        DriverOrderAction.markDelivered,
        deliveryCode: server.issued,
      );
      final bool sent = await controller.resendDeliveryCode(only(controller));

      server.hold!.complete();
      await delivering;

      expect(sent, isFalse);
      expect(server.reissues, isEmpty);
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

  group('the history is paged, and no page is skipped', () {
    test('walks the pages in order, appending rather than replacing', () async {
      final (OrdersController controller, _Server server) = await boot();

      await controller.loadHistory();
      expect(server.historyPagesRead, <int>[1]);
      expect(controller.historyHasNext, isTrue);

      await controller.loadMoreHistory();
      await controller.loadMoreHistory();

      expect(server.historyPagesRead, <int>[1, 2, 3]);
      expect(controller.historyHasNext, isFalse);
      expect(controller.history.valueOrNull?.map((Order o) => o.id), <String>[
        'ord_past_1',
        'ord_past_2',
        'ord_past_3',
      ]);
    });

    test('a second tap while a page is in flight asks for nothing', () async {
      // Two presses of "عرض المزيد" used to ask for page two and page three,
      // and the failure path's rollback of the page counter then undid the
      // wrong one's increment - losing a page of the driver's own history.
      final (OrdersController controller, _Server server) = await boot();
      await controller.loadHistory();

      final Completer<void> gate = Completer<void>();
      server.historyHold = gate;
      final Future<void> first = controller.loadMoreHistory();
      final Future<void> second = controller.loadMoreHistory();
      gate.complete();
      await Future.wait(<Future<void>>[first, second]);

      expect(server.historyPagesRead, <int>[1, 2]);
      expect(controller.history.valueOrNull, hasLength(2));
    });

    test('a failed page leaves the list, and is asked for again', () async {
      final (OrdersController controller, _Server server) = await boot();
      await controller.loadHistory();

      // The read fails at the transport. The page the driver is reading must
      // survive it, and the next press must ask for page two rather than
      // stepping over it.
      server.offline = true;
      await controller.loadMoreHistory();
      expect(controller.history.valueOrNull, hasLength(1));

      server.offline = false;
      await controller.loadMoreHistory();
      expect(server.historyPagesRead, <int>[1, 2, 2]);
      expect(controller.history.valueOrNull, hasLength(2));
    });
  });
}
