import 'dart:async';

import 'package:flutter/foundation.dart';

import '../core/api/api_exception.dart';
import '../core/config/env.dart';
import '../core/idempotency.dart';
import '../data/orders_repository.dart';
import '../models/enums.dart';
import '../models/order.dart';
import '../models/paginated.dart';
import 'async_value.dart';

/// The driver's work: what is in hand, and what has closed out.
///
/// Two lists rather than one filtered list, because they answer different
/// questions. A driver on a motorbike looking for the address they are standing
/// outside should never have to scroll past last Tuesday to find it.
class OrdersController extends ChangeNotifier {
  OrdersController(this._orders);

  final OrdersRepository _orders;

  AsyncValue<List<Order>> _active = const AsyncValue<List<Order>>.idle();
  AsyncValue<List<Order>> get active => _active;

  AsyncValue<List<Order>> _history = const AsyncValue<List<Order>>.idle();
  AsyncValue<List<Order>> get history => _history;

  bool _historyHasNext = false;
  bool get historyHasNext => _historyHasNext;
  int _historyPage = 1;

  /// Set while a delivery step is being reported, keyed by order id, so exactly
  /// one card shows a spinner and a second tap on the same button is ignored.
  String? _reporting;
  String? get reportingOrderId => _reporting;

  ApiException? _actionError;
  ApiException? get actionError => _actionError;

  /// The idempotency key for each step the driver has pressed but not yet had
  /// an answer to, keyed by order and action. See [newIdempotencyKey].
  final Map<String, String> _attemptKeys = <String, String>{};

  Timer? _poll;

  List<Order> get activeOrders => _active.valueOrNull ?? const <Order>[];

  /// The one order a driver is actually carrying, if any.
  ///
  /// A driver holds one order at a time - `canReceiveAssignment` on the server
  /// refuses a second - so the home screen is built around this being either a
  /// single order or nothing at all.
  Order? get currentOrder {
    for (final Order order in activeOrders) {
      if (order.status.isDriverCarrying) return order;
    }
    return null;
  }

  Future<void> loadActive() async {
    _active = _active.toBusy();
    notifyListeners();
    await _readActive();
  }

  Future<void> refreshActive() => _readActive();

  Future<void> loadHistory() async {
    _history = _history.toBusy();
    _historyPage = 1;
    notifyListeners();
    await _readHistory(replace: true);
  }

  Future<void> loadMoreHistory() async {
    if (!_historyHasNext || _history.isBusy) return;
    _historyPage += 1;
    // Marked busy so the guard above can hold and the button can say the tap
    // landed. Without it a second press asks for the page after the one still
    // in flight, and the failure path's rollback of `_historyPage` then undoes
    // the wrong request's increment - skipping a page of the driver's history.
    _history = _history.toBusy();
    notifyListeners();
    await _readHistory(replace: false);
  }

  /// Polls the active list while the app is in the foreground.
  ///
  /// Thirty seconds, so a new assignment appears without the driver thinking to
  /// pull. Stopped whenever the app is backgrounded - a poll that keeps running
  /// behind a locked screen is a battery complaint, and the heartbeat already
  /// covers "am I still here".
  void startPolling() {
    _poll?.cancel();
    _poll = Timer.periodic(
      Env.ordersPollInterval,
      (Timer _) => unawaited(_readActive()),
    );
  }

  void stopPolling() {
    _poll?.cancel();
    _poll = null;
  }

  void reset() {
    stopPolling();
    _active = const AsyncValue<List<Order>>.idle();
    _history = const AsyncValue<List<Order>>.idle();
    _historyPage = 1;
    _historyHasNext = false;
    _actionError = null;
    _reporting = null;
    // Signing out ends every intention along with the session: the keys name
    // requests this user will not be finishing.
    _attemptKeys.clear();
    notifyListeners();
  }

  void clearActionError() {
    if (_actionError == null) return;
    _actionError = null;
    notifyListeners();
  }

  /// Reports a delivery step and adopts the order the server returns.
  ///
  /// There is no optimistic update. The server resolves the transition under a
  /// row lock and may legitimately refuse - the branch may have cancelled the
  /// order while the driver was walking up the stairs - and showing "delivered"
  /// before it has agreed would be the app inventing a fact about someone's
  /// groceries.
  ///
  /// [deliveryCode] is the four digits the customer read out at the door. A
  /// wrong one spends one of five attempts, which is why nothing here ever
  /// resubmits one on its own: a retry is only ever the same tap reaching the
  /// server twice, and a second guess has to be a second deliberate tap.
  ///
  /// Returns the updated order on success, null when it was refused.
  Future<Order?> report(
    Order order,
    DriverOrderAction action, {
    String? reason,
    String? note,
    String? deliveryCode,
  }) async {
    if (_reporting != null) return null;
    _reporting = order.id;
    _actionError = null;
    notifyListeners();

    // The code is part of the intent, not just of the request. Two different
    // guesses are two different taps, and reusing one key across them would have
    // the server answer the second with the first one's refusal - leaving a
    // driver who misheard a digit permanently stuck on their own typo.
    final String intent = <String?>[
      order.id,
      action.wire,
      ?deliveryCode,
    ].join(':');
    final String key = _attemptKeys[intent] ??= newIdempotencyKey();

    try {
      final Order updated = await _orders.act(
        order.id,
        action,
        idempotencyKey: key,
        reason: reason,
        note: note,
        deliveryCode: deliveryCode,
      );
      _attemptKeys.remove(intent);
      _replace(updated);
      return updated;
    } on ApiException catch (error) {
      // Keep the key only while the driver is expected to press the button
      // again for the same reason - a dead spot, a timeout, a first attempt
      // still running. Those retries have to look like one tap to the server,
      // or a "delivered" whose reply was lost comes back as "already delivered".
      //
      // Anything else is the server's settled answer, and it has released the
      // key on its side. Holding on to it would mean a driver whose delivery was
      // refused because the branch cancelled the order could not then report
      // what actually happened.
      if (!error.isRetryable) _attemptKeys.remove(intent);
      _actionError = error;
      return null;
    } finally {
      _reporting = null;
      notifyListeners();
      // A completed or failed delivery leaves the active list and releases the
      // driver back to `online`, both of which are server-side facts. Re-reading
      // is how the app learns them rather than deducing them.
      unawaited(_readActive());
    }
  }

  /// Asks for a fresh code on the customer's screen.
  ///
  /// True when one was sent. A refusal - usually the cooldown - lands in
  /// [actionError] like any other, because "wait forty seconds" is the answer
  /// and not an error to be swallowed.
  ///
  /// Nothing in the returned value is the code. It cannot be: the server does
  /// not send it here, and an app that could read it could type it in for itself.
  Future<bool> resendDeliveryCode(Order order) async {
    if (_reporting != null) return false;
    _reporting = order.id;
    _actionError = null;
    notifyListeners();

    try {
      await _orders.reissueDeliveryCode(order.id);
      // Every previous guess is dead with the previous code, so the driver's
      // next attempt must not be answered from the key of an older one.
      _attemptKeys.removeWhere(
        (String intent, String _) => intent.startsWith(
          '${order.id}:${DriverOrderAction.markDelivered.wire}',
        ),
      );
      return true;
    } on ApiException catch (error) {
      _actionError = error;
      return false;
    } finally {
      _reporting = null;
      notifyListeners();
    }
  }

  void _replace(Order updated) {
    final List<Order> current = activeOrders;
    if (current.isEmpty) return;
    _active = AsyncValue<List<Order>>.data(<Order>[
      for (final Order order in current)
        if (order.id == updated.id) updated else order,
    ]);
  }

  Future<void> _readActive() async {
    try {
      final Paginated<Order> page = await _orders.list(
        scope: DriverOrderScope.active,
      );
      _active = AsyncValue<List<Order>>.data(page.items);
    } on ApiException catch (error) {
      // A poll that failed must not blank the address a driver is reading.
      _active = _active.hasValue
          ? AsyncValue<List<Order>>.data(activeOrders)
          : AsyncValue<List<Order>>.failure(error);
    }
    notifyListeners();
  }

  Future<void> _readHistory({required bool replace}) async {
    try {
      final Paginated<Order> page = await _orders.list(
        scope: DriverOrderScope.history,
        page: _historyPage,
      );
      _historyHasNext = page.hasNext;
      _history = AsyncValue<List<Order>>.data(<Order>[
        if (!replace) ...?_history.valueOrNull,
        ...page.items,
      ]);
    } on ApiException catch (error) {
      if (!replace) _historyPage -= 1;
      _history = _history.hasValue
          ? AsyncValue<List<Order>>.data(_history.valueOrNull!)
          : AsyncValue<List<Order>>.failure(error);
    }
    notifyListeners();
  }

  @override
  void dispose() {
    stopPolling();
    super.dispose();
  }
}
