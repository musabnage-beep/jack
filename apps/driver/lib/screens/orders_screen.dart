import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../app/router.dart';
import '../models/order.dart';
import '../state/async_value.dart';
import '../state/orders_controller.dart';
import '../theme/tokens.dart';
import '../widgets/empty_state.dart';
import '../widgets/error_view.dart';
import '../widgets/order_card.dart';
import '../widgets/panels.dart';

/// Which half of الطلبات the driver is reading.
enum _Scope {
  current('الحالية'),
  past('السابقة');

  const _Scope(this.label);

  final String label;
}

/// الطلبات - the work in hand, and the work already done.
///
/// Two lists rather than one with a filter. A driver standing outside a
/// building needs the current address in one tap, not after scrolling past last
/// Tuesday.
///
/// The switch is a filled pill rather than a tab underline. It is pressed with a
/// thumb at arm's length on a handlebar mount, where a two-pixel indicator under
/// a word is not something anybody can see.
class OrdersScreen extends StatefulWidget {
  const OrdersScreen({super.key});

  @override
  State<OrdersScreen> createState() => _OrdersScreenState();
}

class _OrdersScreenState extends State<OrdersScreen> {
  _Scope _scope = _Scope.current;

  void _select(_Scope scope) {
    setState(() => _scope = scope);

    // The bottom bar loads the history when الطلبات is opened, but a driver who
    // arrived here from a notification never went through it. Read on first view
    // rather than on every switch, so going back and forth is free.
    if (scope == _Scope.past) {
      final OrdersController orders = context.read<OrdersController>();
      if (orders.history is AsyncIdle<List<Order>>) {
        unawaited(orders.loadHistory());
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final OrdersController orders = context.watch<OrdersController>();

    return Scaffold(
      appBar: AppBar(title: const Text('الطلبات')),
      body: Column(
        children: <Widget>[
          Padding(
            padding: const EdgeInsets.fromLTRB(
              kScreenPadding,
              0,
              kScreenPadding,
              Space.md,
            ),
            child: PillSwitch<_Scope>(
              values: _Scope.values,
              selected: _scope,
              labelOf: (_Scope value) => value.label,
              onChanged: _select,
            ),
          ),
          Expanded(
            child: switch (_scope) {
              _Scope.current => _OrderList(
                state: orders.active,
                onRefresh: orders.refreshActive,
                emptyTitle: 'لا توجد طلبات حالية',
                emptyMessage: 'الطلبات المسندة إليك ستظهر هنا.',
                emptyIcon: Icons.local_shipping_outlined,
              ),
              _Scope.past => _OrderList(
                state: orders.history,
                onRefresh: orders.loadHistory,
                onLoadMore: orders.historyHasNext
                    ? orders.loadMoreHistory
                    : null,
                emptyTitle: 'لا توجد طلبات سابقة',
                emptyMessage: 'الطلبات المكتملة ستظهر هنا.',
                emptyIcon: Icons.history_rounded,
              ),
            },
          ),
        ],
      ),
    );
  }
}

class _OrderList extends StatelessWidget {
  const _OrderList({
    required this.state,
    required this.onRefresh,
    required this.emptyTitle,
    required this.emptyMessage,
    required this.emptyIcon,
    this.onLoadMore,
  });

  final AsyncValue<List<Order>> state;
  final Future<void> Function() onRefresh;
  final Future<void> Function()? onLoadMore;
  final String emptyTitle;
  final String emptyMessage;
  final IconData emptyIcon;

  @override
  Widget build(BuildContext context) {
    final List<Order>? items = state.valueOrNull;

    final Widget body = switch (state) {
      AsyncIdle<List<Order>>() || AsyncLoading<List<Order>>() => const Center(
        child: CircularProgressIndicator(),
      ),
      AsyncFailure<List<Order>>(:final error) => ErrorView(
        error: error,
        onRetry: onRefresh,
      ),
      _ when items == null || items.isEmpty => EmptyState(
        icon: emptyIcon,
        title: emptyTitle,
        message: emptyMessage,
      ),
      _ => ListView.separated(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(
          kScreenPadding,
          0,
          kScreenPadding,
          kScreenPadding,
        ),
        itemCount: items.length + (onLoadMore == null ? 0 : 1),
        separatorBuilder: (BuildContext context, int index) =>
            const SizedBox(height: Space.md),
        itemBuilder: (BuildContext context, int index) {
          if (index == items.length) {
            // A spinner in the button rather than over the list. The page the
            // driver is reading must not be replaced by a loading state
            // because they asked for the one after it.
            final bool loading = state.isBusy;
            return Padding(
              padding: const EdgeInsets.symmetric(vertical: Space.md),
              child: OutlinedButton(
                onPressed: loading ? null : () => onLoadMore!(),
                child: loading
                    ? const SizedBox(
                        width: 20,
                        height: 20,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Text('عرض المزيد'),
              ),
            );
          }
          final Order order = items[index];
          return OrderCard(
            order: order,
            onTap: () => context.go(Routes.order(order.id)),
          );
        },
      ),
    };

    return RefreshIndicator(onRefresh: onRefresh, child: body);
  }
}
