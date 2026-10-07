import '../core/api/api_client.dart';
import '../models/cart.dart';
import '../models/enums.dart';
import '../models/json.dart';
import '../models/quote.dart';

/// The cart lives on the server.
///
/// Every mutation returns the whole cart rather than an acknowledgement, so the
/// client never maintains a parallel copy that could drift: what is on screen
/// after "add" is what the server holds, priced against the branch shelf at that
/// instant. This is why a line can come back with an `issue` from an operation
/// that "succeeded" - the add worked, and the shelf is short.
class CartRepository {
  const CartRepository(this._api);

  final ApiClient _api;

  Future<Cart> cart(String branchId) async => Cart.fromJson(
    asObject(
      await _api.get('/cart', query: <String, String>{'branchId': branchId}),
    ),
  );

  Future<Cart> addItem({
    required String branchId,
    required String productId,
    int quantity = 1,
  }) async => Cart.fromJson(
    asObject(
      await _api.post(
        '/cart/items',
        query: <String, String>{'branchId': branchId},
        body: <String, Object?>{'productId': productId, 'quantity': quantity},
      ),
    ),
  );

  /// Sets the exact quantity. Sending zero removes the line, which is the
  /// server's contract - so the stepper's "−" at quantity 1 needs no special
  /// case here.
  Future<Cart> setQuantity({
    required String branchId,
    required String productId,
    required int quantity,
  }) async => Cart.fromJson(
    asObject(
      await _api.patch(
        '/cart/items/$productId',
        query: <String, String>{'branchId': branchId},
        body: <String, Object?>{'quantity': quantity},
      ),
    ),
  );

  Future<Cart> removeItem({
    required String branchId,
    required String productId,
  }) async => Cart.fromJson(
    asObject(
      await _api.delete(
        '/cart/items/$productId',
        query: <String, String>{'branchId': branchId},
      ),
    ),
  );

  /// Empties the cart. Answers 204, so there is nothing to parse.
  Future<void> clear(String branchId) async {
    await _api.delete('/cart', query: <String, String>{'branchId': branchId});
  }

  /// The full pre-checkout preview: totals, coupon outcome, and every reason
  /// checkout would be refused.
  ///
  /// A bad coupon does not fail this call. The customer still sees their total,
  /// with the rejection reported beside the code they typed.
  Future<Quote> quote({
    required String branchId,
    FulfillmentType fulfillmentType = FulfillmentType.delivery,
    String? addressId,
    String? couponCode,
  }) async => Quote.fromJson(
    asObject(
      await _api.post(
        '/cart/quote',
        body: <String, Object?>{
          'branchId': branchId,
          'fulfillmentType': fulfillmentType.wire,
          'addressId': ?addressId,
          if (couponCode != null && couponCode.trim().isNotEmpty)
            'couponCode': couponCode.trim().toUpperCase(),
        },
      ),
    ),
  );
}
