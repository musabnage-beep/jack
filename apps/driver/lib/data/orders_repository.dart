import '../core/api/api_client.dart';
import '../models/delivery_issue.dart';
import '../models/enums.dart';
import '../models/json.dart';
import '../models/order.dart';
import '../models/paginated.dart';

/// The orders assigned to this driver.
///
/// `/driver/orders` has no `courierId` parameter and no `branchId` one either.
/// The server filters on the courier resolved from the session and on the branch
/// that courier belongs to, so "my orders" is the only question the endpoint can
/// answer. An order belonging to another driver, or to another branch, returns
/// 404 here - not 403, because confirming that a row exists is itself a leak.
class OrdersRepository {
  const OrdersRepository(this._api);

  final ApiClient _api;

  Future<Paginated<Order>> list({
    DriverOrderScope scope = DriverOrderScope.active,
    int page = 1,
    int limit = 20,
  }) async => Paginated<Order>.fromJson(
    asObject(
      await _api.get(
        '/driver/orders',
        query: <String, String>{
          'scope': scope.wire,
          'page': '$page',
          'limit': '$limit',
        },
      ),
    ),
    Order.fromJson,
  );

  Future<Order> find(String orderId) async =>
      Order.fromJson(asObject(await _api.get('/driver/orders/$orderId')));

  /// Reports a delivery step.
  ///
  /// The body carries an action and never a status. The server resolves the same
  /// transition table the dashboards resolve, under a row lock, and writes the
  /// same audit event - a driver marking an order delivered is not a second,
  /// looser pipeline.
  ///
  /// [reason] is required for [DriverOrderAction.markDeliveryFailed]: the branch
  /// has to know what happened before it can decide whether to send the order
  /// out again.
  ///
  /// [deliveryCode] is required for [DriverOrderAction.markDelivered] and is the
  /// four digits the customer read out at the door. The app never knows it until
  /// it is spoken; it is not in the order, not in the push, and not anywhere on
  /// this device.
  ///
  /// [idempotencyKey] identifies the driver's *tap*, not this call, and the
  /// caller is expected to hand the same one back when it retries. The server
  /// already recognises a repeat from the order's own status; what the key adds
  /// is the case status cannot answer, which is a retry that arrives while the
  /// first attempt is still in flight.
  Future<Order> act(
    String orderId,
    DriverOrderAction action, {
    required String idempotencyKey,
    String? reason,
    String? note,
    String? deliveryCode,
  }) async => Order.fromJson(
    asObject(
      await _api.post(
        '/driver/orders/$orderId/actions',
        idempotencyKey: idempotencyKey,
        body: <String, Object?>{
          'action': action.wire,
          'reason': ?reason,
          'note': ?note,
          'deliveryCode': ?deliveryCode,
        },
      ),
    ),
  );

  /// Reports a problem with a delivery, and changes nothing about it.
  ///
  /// This is `POST /driver/orders/:id/issues` and not an order action, which is
  /// the most important thing about it. The order stays in the status it was in,
  /// the driver stays assigned to it, and somebody in the branch decides what
  /// happens next. A driver tapping "العميل لا يرد" has told the branch
  /// something; they have not failed the delivery, and an app that treated the
  /// two as one button would fail deliveries for drivers standing at the right
  /// door with a sleeping baby inside.
  ///
  /// No idempotency key, and not even an optional one. The server holds a unique
  /// index on (order, driver, type) for as long as the report is unresolved, so
  /// a driver hammering the button on a bad connection gets one row - and so
  /// does a driver who filed the same thing from a second handset, which no key
  /// of this app's choosing could have covered.
  Future<DeliveryIssue> reportIssue(
    String orderId, {
    required DeliveryIssueType type,
    String? note,
  }) async => DeliveryIssue.fromJson(
    asObject(
      await _api.post(
        '/driver/orders/$orderId/issues',
        body: <String, Object?>{'type': type.wire, 'note': ?note},
      ),
    ),
  );

  /// The driver's own reports, newest page first.
  ///
  /// `/driver/issues` takes no courier parameter for the same reason
  /// `/driver/orders` takes none: the only question it can answer is "mine".
  Future<Paginated<DeliveryIssue>> issues({
    String? orderId,
    int page = 1,
    int limit = 20,
  }) async => Paginated<DeliveryIssue>.fromJson(
    asObject(
      await _api.get(
        '/driver/issues',
        query: <String, String>{
          'page': '$page',
          'limit': '$limit',
          'orderId': ?orderId,
        },
      ),
    ),
    DeliveryIssue.fromJson,
  );

  /// Asks the server to put a fresh code on the customer's screen.
  ///
  /// Answers the moment it expires and nothing else. There is no shape of this
  /// response that contains the code: the driver's own app is the one place it
  /// must not be, because an app that can read it is an app that can fill the
  /// keypad in for itself.
  ///
  /// The server refuses this inside a cooldown, which is what keeps four digits
  /// from being guessable by asking for new ones. The caller surfaces that
  /// refusal rather than retrying it.
  Future<DateTime> reissueDeliveryCode(String orderId) async {
    final Map<String, Object?> json = asObject(
      await _api.post('/driver/orders/$orderId/delivery-code'),
    );
    return json.dateTime('expiresAt');
  }
}
