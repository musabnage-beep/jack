import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../../core/dates.dart';
import '../../data/order_repository.dart';
import '../../models/branch.dart';
import '../../models/enums.dart';
import '../../models/order.dart';
import '../../state/branch_controller.dart';
import '../../state/orders_controller.dart';
import '../../theme/colors.dart';
import '../../theme/tokens.dart';
import '../../ui/async_view.dart';
import '../../ui/brand_chrome.dart';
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
  Widget build(BuildContext context) {
    final Branch? branch = context.watch<BranchController>().selected;

    return Scaffold(
      // The same store selector the shop front, the aisle map and the basket
      // carry. The reference draws this header on every tab, and a plain
      // "طلباتي" title here was the one screen in the set that changed its
      // chrome - the tab bar underneath already says which screen this is.
      appBar: JackLocationBar(
        label: branch?.name.ar ?? 'اختر الفرع',
        onTap: () => context.push('/branches'),
      ),
      body: SafeArea(
        child: ListenableBuilder(
          listenable: _controller,
          builder: (BuildContext context, Widget? child) => Column(
            children: <Widget>[
              _FilterTabs(
                filters: _filters,
                selected: _controller.status,
                onSelected: _controller.setStatus,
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
}

/// The four filters, drawn as an underlined tab row rather than as chips.
///
/// Chips read as "pick any of these", and this control is one-of-four with a
/// default - which is what an underline says and a pill does not. Hand-built
/// rather than a Material [TabBar] because the selection lives in
/// [OrdersController], not in a [TabController]: a second source of truth for
/// which tab is current is how a filter ends up showing the wrong list after a
/// refresh.
class _FilterTabs extends StatelessWidget {
  const _FilterTabs({
    required this.filters,
    required this.selected,
    required this.onSelected,
  });

  final Map<String, OrderStatus?> filters;
  final OrderStatus? selected;
  final void Function(OrderStatus?) onSelected;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    return DecoratedBox(
      decoration: BoxDecoration(
        color: colors.backgroundSoft,
        border: Border(bottom: BorderSide(color: colors.border)),
      ),
      child: Row(
        children: <Widget>[
          for (final MapEntry<String, OrderStatus?> entry in filters.entries)
            Expanded(
              child: Semantics(
                button: true,
                selected: selected == entry.value,
                excludeSemantics: true,
                label: entry.key,
                child: InkWell(
                  onTap: () => onSelected(entry.value),
                  child: Padding(
                    padding: const EdgeInsets.only(top: Space.md),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: <Widget>[
                        Text(
                          entry.key,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: text.labelLarge?.copyWith(
                            color: selected == entry.value
                                ? colors.primary
                                : colors.textSecondary,
                            fontWeight: selected == entry.value
                                ? FontWeight.w700
                                : FontWeight.w500,
                          ),
                        ),
                        const SizedBox(height: Space.sm),
                        // Drawn inside the tab rather than as a sliding
                        // indicator over the row: there is no animation to
                        // drive here, and a 2px rule under the word is what
                        // the reference shows.
                        Container(
                          height: 2,
                          color: selected == entry.value
                              ? colors.primary
                              : Colors.transparent,
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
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
      // Lifted off the page tint rather than outlined, like every other card in
      // the app now. One elevation step: a list of these is a column of white
      // rectangles, and a deeper shadow on each turns the gaps between them grey.
      elevation: 1,
      shadowColor: colors.textPrimary.withValues(alpha: 0.26),
      surfaceTintColor: Colors.transparent,
      child: InkWell(
        onTap: () => context.push('/orders/${order.id}'),
        borderRadius: Radii.cardRadius,
        child: Padding(
          padding: const EdgeInsets.all(Space.lg),
          // Number and date at the left, state and amount at the right - the
          // same left-to-right chrome the headers and the account rows use, and
          // the arrangement every crop of this screen shows.
          //
          // The fulfilment type and the item count that used to sit between
          // them are gone. The reference prints four facts on this card and no
          // more, and "توصيل · 6 قطعة" is detail for the screen this row opens:
          // in a list its job is only to be told apart from the row above it.
          child: Directionality(
            textDirection: TextDirection.ltr,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: <Widget>[
                Row(
                  children: <Widget>[
                    Expanded(
                      child: Text(
                        '#${order.orderNumber}',
                        style: text.titleMedium,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                    const SizedBox(width: Space.sm),
                    OrderStatusBadge(order.status, dense: true),
                  ],
                ),
                const SizedBox(height: Space.xs),
                Text(
                  formatOrderStamp(order.placedAt),
                  textDirection: TextDirection.rtl,
                  textAlign: TextAlign.left,
                  style: text.bodySmall?.copyWith(color: colors.textSecondary),
                ),
                const SizedBox(height: Space.md),
                Align(
                  alignment: Alignment.centerRight,
                  child: PriceText(
                    order.totals.total,
                    style: text.titleMedium,
                    color: colors.textPrimary,
                  ),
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
      ),
    );
  }
}
