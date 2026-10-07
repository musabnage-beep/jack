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

/// الطلبات - the work in hand, and the work already done.
///
/// Two tabs rather than one list with a filter. A driver standing outside a
/// building needs the current address in one tap, not after scrolling past last
/// Tuesday.
class OrdersScreen extends StatefulWidget {
  const OrdersScreen({super.key});

  @override
  State<OrdersScreen> createState() => _OrdersScreenState();
}

class _OrdersScreenState extends State<OrdersScreen>
    with SingleTickerProviderStateMixin {
  late final TabController _tabs = TabController(length: 2, vsync: this);

  @override
  void dispose() {
    _tabs.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final OrdersController orders = context.watch<OrdersController>();

    return Scaffold(
      appBar: AppBar(
        title: const Text('الطلبات'),
        bottom: TabBar(
          controller: _tabs,
          tabs: const <Widget>[
            Tab(text: 'الحالية'),
            Tab(text: 'السجل'),
          ],
        ),
      ),
      body: TabBarView(
        controller: _tabs,
        children: <Widget>[
          _OrderList(
            state: orders.active,
            onRefresh: orders.refreshActive,
            emptyTitle: 'لا توجد طلبات حالية',
            emptyMessage: 'الطلبات المسندة إليك ستظهر هنا.',
            emptyIcon: Icons.local_shipping_outlined,
          ),
          _OrderList(
            state: orders.history,
            onRefresh: orders.loadHistory,
            onLoadMore: orders.historyHasNext ? orders.loadMoreHistory : null,
            emptyTitle: 'لا يوجد سجل بعد',
            emptyMessage: 'الطلبات المكتملة ستظهر هنا.',
            emptyIcon: Icons.history_rounded,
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
        padding: const EdgeInsets.all(kScreenPadding),
        itemCount: items.length + (onLoadMore == null ? 0 : 1),
        separatorBuilder: (BuildContext context, int index) =>
            const SizedBox(height: Space.md),
        itemBuilder: (BuildContext context, int index) {
          if (index == items.length) {
            return Padding(
              padding: const EdgeInsets.symmetric(vertical: Space.md),
              child: OutlinedButton(
                onPressed: () => onLoadMore!(),
                child: const Text('عرض المزيد'),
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
