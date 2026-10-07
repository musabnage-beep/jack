import '../core/api/api_client.dart';
import '../models/common.dart';
import '../models/enums.dart';
import '../models/json.dart';
import '../models/order.dart';

class OrderRepository {
  const OrderRepository(this._api);

  final ApiClient _api;

  /// Turns the cart into an order.
  ///
  /// [idempotencyKey] is a parameter rather than something generated here on
  /// purpose. The checkout screen mints one key when the customer first taps
  /// "confirm" and hands the *same* key to every retry of that attempt; a key
  /// created inside this method would be new on each call, and a retry after a
  /// timeout - the case the header exists for - would place a second order.
  ///
  /// [expectedTotal] is the figure that was on screen. The server compares it
  /// with what the basket actually costs now and refuses with `PRICE_CHANGED`
  /// if they disagree. It is never used to compute anything: sending a total is
  /// how the client says "this is what I showed", not "this is what I will pay".
  Future<Order> checkout({
    required String branchId,
    required String idempotencyKey,
    required PaymentMethod paymentMethod,
    FulfillmentType fulfillmentType = FulfillmentType.delivery,
    String? addressId,
    String? couponCode,
    String? notes,
    int? expectedTotal,
    AppLocale locale = AppLocale.ar,
  }) async => Order.fromJson(
    asObject(
      await _api.post(
        '/orders/checkout',
        idempotencyKey: idempotencyKey,
        body: <String, Object?>{
          'branchId': branchId,
          'fulfillmentType': fulfillmentType.wire,
          // Pickup has no address, and sending one would be a claim the
          // server has to reconcile against a fulfilment type that ignores
          // it.
          if (fulfillmentType == FulfillmentType.delivery && addressId != null)
            'addressId': addressId,
          'paymentMethod': paymentMethod.wire,
          if (couponCode != null && couponCode.trim().isNotEmpty)
            'couponCode': couponCode.trim().toUpperCase(),
          if (notes != null && notes.trim().isNotEmpty) 'notes': notes.trim(),
          'expectedTotal': ?expectedTotal,
          'locale': locale.wire,
        },
      ),
    ),
  );

  Future<Paginated<Order>> list({
    int page = 1,
    int limit = 20,
    OrderStatus? status,
  }) async => Paginated<Order>.fromJson(
    asObject(
      await _api.get(
        '/orders',
        query: <String, String>{
          'page': '$page',
          'limit': '$limit',
          if (status != null) 'status': status.wire,
        },
      ),
    ),
    Order.fromJson,
  );

  /// One order, refetched. This is also the tracking screen's poll: there is no
  /// socket, so the timeline advances by asking again.
  Future<Order> byId(String id) async =>
      Order.fromJson(asObject(await _api.get('/orders/$id')));

  /// The customer's own cancellation. The server enforces both the status gate
  /// and the time window, so a button that looks available may still be
  /// refused with a 409 - which is the correct place for that decision to live.
  Future<Order> cancel(String id, {String? reason}) async => Order.fromJson(
    asObject(
      await _api.post(
        '/orders/$id/cancel',
        body: <String, Object?>{
          if (reason != null && reason.trim().isNotEmpty)
            'reason': reason.trim(),
        },
      ),
    ),
  );
}
