import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../../core/dates.dart';
import '../../core/labels.dart';
import '../../data/order_repository.dart';
import '../../models/enums.dart';
import '../../models/order.dart';
import '../../state/orders_controller.dart';
import '../../theme/colors.dart';
import '../../theme/tokens.dart';
import '../../ui/async_view.dart';
import '../../ui/price_text.dart';
import '../../ui/state_views.dart';
import '../../ui/status_badge.dart';

/// Every order the customer has placed, newest first.
///
/// The live ones are not moved to a separate screen. An order being prepared and
/// an order from last Tuesday are the same object at different points in its
/// life, and splitting them means teaching the customer where each one went.
class OrdersScreen extends StatefulWidget {
  const OrdersScreen({super.key});

  @override
  State<OrdersScreen> createState() => _OrdersScreenState();
}

class _OrdersScreenState extends State<OrdersScreen> {
  static const Map<String, OrderStatus?> _filters = <String, OrderStatus?>{
    'الكل': null,
    // Each label names the status it filters by, rather than a looser category
    // over it: these chips send `status=preparing` and `status=delivered`, so
    // "قيد التنفيذ" would promise a wider list than the server returns.
    'قيد التجهيز': OrderStatus.preparing,
    'تم التوصيل': OrderStatus.delivered,
    'ملغاة': OrderStatus.cancelled,
  };

  late final OrdersController _controller;
  final ScrollController _scroll = ScrollController();

  @override
  void initState() {
    super.initState();
    _controller = OrdersController(context.read<OrderRepository>());
    _scroll.addListener(_onScroll);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      unawaited(_controller.loadInitial());
    });
  }

  @override
  void dispose() {
    _scroll
      ..removeListener(_onScroll)
      ..dispose();
    _controller.dispose();
    super.dispose();
  }

  void _onScroll() {
    if (!_scroll.hasClients) return;
    if (_scroll.position.maxScrollExtent - _scroll.position.pixels < 400) {
      unawaited(_controller.loadMore());
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('طلباتي')),
    body: SafeArea(
      child: ListenableBuilder(
        listenable: _controller,
        builder: (BuildContext context, Widget? child) => Column(
          children: <Widget>[
            SizedBox(
              height: ControlHeight.md + Space.md,
              child: ListView(
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsets.symmetric(horizontal: kScreenPadding),
                children: <Widget>[
                  for (final MapEntry<String, OrderStatus?> entry
                      in _filters.entries)
                    Padding(
                      padding: const EdgeInsets.only(left: Space.sm),
                      child: ChoiceChip(
                        label: Text(entry.key),
                        selected: _controller.status == entry.value,
                        onSelected: (_) => _controller.setStatus(entry.value),
                      ),
                    ),
                ],
              ),
            ),
            Expanded(
              child: AsyncView<List<Order>>(
                value: _controller.orders,
                onRetry: _controller.refresh,
                isEmpty: (List<Order> list) => list.isEmpty,
                empty: AppEmptyView(
                  title: 'لا توجد طلبات بعد',
                  description: 'طلباتك ستظهر هنا بمجرد إتمام أول طلب',
                  icon: Icons.receipt_long_outlined,
                  action: FilledButton(
                    onPressed: () => context.go('/'),
                    child: const Text('ابدأ التسوق'),
                  ),
                ),
                builder: (BuildContext context, List<Order> list) =>
                    RefreshIndicator(
                      onRefresh: _controller.refresh,
                      child: ListView.separated(
                        controller: _scroll,
                        padding: const EdgeInsets.fromLTRB(
                          kScreenPadding,
                          Space.sm,
                          kScreenPadding,
                          Space.xl3,
                        ),
                        itemCount: list.length + 1,
                        separatorBuilder: (_, _) =>
                            const SizedBox(height: Space.md),
                        itemBuilder: (BuildContext context, int index) {
                          if (index == list.length) {
                            return _controller.isLoadingMore
                                ? const Padding(
                                    padding: EdgeInsets.all(Space.lg),
                                    child: Center(
                                      child: CircularProgressIndicator(),
                                    ),
                                  )
                                : const SizedBox.shrink();
                          }
                          return _OrderCard(order: list[index]);
                        },
                      ),
                    ),
              ),
            ),
          ],
        ),
      ),
    ),
  );
}

class _OrderCard extends StatelessWidget {
  const _OrderCard({required this.order});

  final Order order;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    return Material(
      color: colors.surface,
      borderRadius: Radii.cardRadius,
      child: InkWell(
        onTap: () => context.push('/orders/${order.id}'),
        borderRadius: Radii.cardRadius,
        child: Container(
          padding: const EdgeInsets.all(Space.lg),
          decoration: BoxDecoration(
            borderRadius: Radii.cardRadius,
            border: Border.all(color: colors.border),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Row(
                children: <Widget>[
                  Expanded(
                    child: Text(
                      '#${order.orderNumber}',
                      style: text.titleSmall,
                    ),
                  ),
                  OrderStatusBadge(order.status, dense: true),
                ],
              ),
              const SizedBox(height: Space.sm),
              Text(
                formatDateTime(order.placedAt),
                style: text.bodySmall?.copyWith(color: colors.textSecondary),
              ),
              const SizedBox(height: Space.md),
              Row(
                children: <Widget>[
                  Icon(
                    order.isDelivery
                        ? Icons.local_shipping_outlined
                        : Icons.storefront_outlined,
                    size: 16,
                    color: colors.textSecondary,
                  ),
                  const SizedBox(width: Space.xs),
                  Text(
                    order.fulfillmentType.label,
                    style: text.bodySmall?.copyWith(
                      color: colors.textSecondary,
                    ),
                  ),
                  const SizedBox(width: Space.md),
                  Text(
                    '${order.unitCount} قطعة',
                    style: text.bodySmall?.copyWith(
                      color: colors.textSecondary,
                    ),
                  ),
                  const Spacer(),
                  PriceText(order.totals.total, style: text.titleSmall),
                ],
              ),
              if (order.awaitsPayment) ...<Widget>[
                const SizedBox(height: Space.md),
                const AppNotice(
                  text: 'بانتظار الدفع',
                  tone: NoticeTone.warning,
                  icon: Icons.credit_card_outlined,
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
