import 'package:flutter/foundation.dart';

import '../core/api/api_exception.dart';
import '../data/cart_repository.dart';
import '../models/cart.dart';
import '../models/enums.dart';
import '../models/quote.dart';
import 'async_value.dart';

/// The cart, as the server holds it.
///
/// There is no local basket. Every mutation returns the whole cart and that
/// reply *is* the new state - the client never patches its own copy and hopes
/// the two agree. This is what makes it possible for an "add" to succeed and
/// come back carrying an issue on the line: the add worked, and the shelf is
/// short.
///
/// [pendingProductIds] exists so the row that is changing can disable its own
/// stepper without freezing the whole list. A single global `isLoading` would
/// grey out the entire cart because one line is being decremented.
class CartController extends ChangeNotifier {
  CartController(this._repository);

  final CartRepository _repository;

  String? _branchId;
  AsyncValue<Cart> _cart = const AsyncValue<Cart>.idle();
  AsyncValue<Quote>? _quote;
  final Set<String> _pending = <String>{};

  /// Set on the last failed mutation, for a snackbar. Read and cleared by the
  /// screen - it is a one-shot event, not part of the cart's state.
  ApiException? _lastError;

  AsyncValue<Cart> get cart => _cart;
  AsyncValue<Quote>? get quote => _quote;
  Set<String> get pendingProductIds => _pending;
  ApiException? get lastError => _lastError;

  Cart? get value => _cart.valueOrNull;
  int get itemCount => value?.itemCount ?? 0;
  bool get isEmpty => value?.isEmpty ?? true;

  bool isPending(String productId) => _pending.contains(productId);

  ApiException? takeError() {
    final ApiException? error = _lastError;
    _lastError = null;
    return error;
  }

  /// Points the cart at a branch. Changing branch discards the loaded cart
  /// rather than re-pricing it: a different store is a different cart, and
  /// showing the previous branch's lines at the new branch's prices would be a
  /// basket that never existed.
  Future<void> setBranch(String? branchId) async {
    if (_branchId == branchId) return;
    _branchId = branchId;
    _quote = null;
    _pending.clear();

    if (branchId == null) {
      _cart = const AsyncValue<Cart>.idle();
      notifyListeners();
      return;
    }

    _cart = AsyncValue<Cart>.data(Cart.empty(branchId));
    notifyListeners();
    await load();
  }

  Future<void> load() async {
    final String? branchId = _branchId;
    if (branchId == null) return;

    _cart = _cart.toBusy();
    notifyListeners();
    try {
      _cart = AsyncValue<Cart>.data(await _repository.cart(branchId));
    } on ApiException catch (error) {
      _cart = AsyncValue<Cart>.failure(error);
    }
    notifyListeners();
  }

  Future<void> add(String productId, {int quantity = 1}) => _mutate(
    productId,
    (String branchId) => _repository.addItem(
      branchId: branchId,
      productId: productId,
      quantity: quantity,
    ),
  );

  /// Sets the exact quantity. Zero removes the line - the server's contract, so
  /// there is no separate delete path to fall out of step with this one.
  Future<void> setQuantity(String productId, int quantity) => _mutate(
    productId,
    (String branchId) => _repository.setQuantity(
      branchId: branchId,
      productId: productId,
      quantity: quantity,
    ),
  );

  Future<void> remove(String productId) => _mutate(
    productId,
    (String branchId) =>
        _repository.removeItem(branchId: branchId, productId: productId),
  );

  Future<void> clear() async {
    final String? branchId = _branchId;
    if (branchId == null) return;
    try {
      await _repository.clear(branchId);
      _cart = AsyncValue<Cart>.data(Cart.empty(branchId));
      _quote = null;
    } on ApiException catch (error) {
      _lastError = error;
    }
    notifyListeners();
  }

  /// Recomputes the pre-checkout summary.
  ///
  /// A rejected coupon does not fail this: the quote comes back with the total
  /// intact and the rejection in `couponError`, so the customer keeps their
  /// summary and the message lands beside the code they typed.
  Future<void> refreshQuote({
    FulfillmentType fulfillmentType = FulfillmentType.delivery,
    String? addressId,
    String? couponCode,
  }) async {
    final String? branchId = _branchId;
    if (branchId == null) return;

    _quote = (_quote ?? const AsyncValue<Quote>.idle()).toBusy();
    notifyListeners();
    try {
      _quote = AsyncValue<Quote>.data(
        await _repository.quote(
          branchId: branchId,
          fulfillmentType: fulfillmentType,
          addressId: addressId,
          couponCode: couponCode,
        ),
      );
    } on ApiException catch (error) {
      _quote = AsyncValue<Quote>.failure(error);
    }
    notifyListeners();
  }

  /// Called after an order is placed. The server has already emptied the cart;
  /// this drops the local copy so the badge does not keep a count of items that
  /// are now on a delivery run.
  void onOrderPlaced() {
    final String? branchId = _branchId;
    if (branchId == null) return;
    _cart = AsyncValue<Cart>.data(Cart.empty(branchId));
    _quote = null;
    notifyListeners();
  }

  Future<void> _mutate(
    String productId,
    Future<Cart> Function(String branchId) action,
  ) async {
    final String? branchId = _branchId;
    if (branchId == null || _pending.contains(productId)) return;

    _pending.add(productId);
    _lastError = null;
    notifyListeners();

    try {
      _cart = AsyncValue<Cart>.data(await action(branchId));
      // The quote was priced against the previous basket; keeping it would show
      // a total for a cart that no longer exists.
      _quote = null;
    } on ApiException catch (error) {
      _lastError = error;
    } finally {
      _pending.remove(productId);
      notifyListeners();
    }
  }
}
