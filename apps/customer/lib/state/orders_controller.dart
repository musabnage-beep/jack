import 'dart:async';

import 'package:flutter/foundation.dart';

import '../core/api/api_exception.dart';
import '../data/order_repository.dart';
import '../models/common.dart';
import '../models/enums.dart';
import '../models/order.dart';
import 'async_value.dart';

/// The customer's order history, paginated.
///
/// Filtering by status refetches rather than narrowing the loaded pages: the
/// history can run to hundreds of orders and the ones matching "delivered" are
/// mostly not on page one. A client-side filter would show three results and
/// claim that was all of them.
class OrdersController extends ChangeNotifier {
  OrdersController(this._repository);

  static const int _pageSize = 20;

  final OrderRepository _repository;

  AsyncValue<List<Order>> _orders = const AsyncValue<List<Order>>.idle();
  OrderStatus? _status;
  int _page = 0;
  bool _hasNext = true;
  bool _isLoadingMore = false;
  int _generation = 0;

  AsyncValue<List<Order>> get orders => _orders;
  OrderStatus? get status => _status;
  bool get hasNext => _hasNext;
  bool get isLoadingMore => _isLoadingMore;

  /// The orders still worth watching, for the "track" strip at the top of the
  /// history. Derived rather than fetched separately - the first page already
  /// contains them, newest first.
  List<Order> get trackable => <Order>[
    for (final Order order in _orders.valueOrNull ?? <Order>[])
      if (order.isTrackable) order,
  ];

  void setStatus(OrderStatus? value) {
    if (_status == value) return;
    _status = value;
    unawaited(refresh());
  }

  Future<void> refresh() async {
    _generation++;
    _page = 0;
    _hasNext = true;
    _orders = _orders.toBusy();
    notifyListeners();
    await _fetch(_generation, replace: true);
  }

  Future<void> loadInitial() async {
    if (_orders.hasValue || _orders.isBusy) return;
    await refresh();
  }

  Future<void> loadMore() async {
    if (_isLoadingMore || !_hasNext || !_orders.hasValue) return;
    _isLoadingMore = true;
    notifyListeners();
    await _fetch(_generation, replace: false);
  }

  Future<void> _fetch(int generation, {required bool replace}) async {
    try {
      final Paginated<Order> page = await _repository.list(
        page: _page + 1,
        limit: _pageSize,
        status: _status,
      );
      if (generation != _generation) return;

      _page = page.page;
      _hasNext = page.hasNext;
      _orders = AsyncValue<List<Order>>.data(
        replace
            ? page.items
            : <Order>[..._orders.valueOrNull ?? <Order>[], ...page.items],
      );
    } on ApiException catch (error) {
      if (generation != _generation) return;
      // A failed second page leaves the first on screen; only a failed first
      // page is allowed to become an error state.
      if (replace) _orders = AsyncValue<List<Order>>.failure(error);
    } finally {
      if (generation == _generation) {
        _isLoadingMore = false;
        notifyListeners();
      }
    }
  }
}
