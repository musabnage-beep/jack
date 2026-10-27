import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../app/router.dart';
import '../core/api/api_exception.dart';
import '../core/dates.dart';
import '../core/money.dart';
import '../models/driver_profile.dart';
import '../models/earnings.dart';
import '../models/enums.dart';
import '../models/order.dart';
import '../state/async_value.dart';
import '../state/earnings_controller.dart';
import '../state/orders_controller.dart';
import '../state/shift_controller.dart';
import '../theme/colors.dart';
import '../theme/tokens.dart';
import '../theme/typography.dart';
import '../widgets/brand_chrome.dart';
import '../widgets/empty_state.dart';
import '../widgets/error_view.dart';
import '../widgets/panels.dart';
import '../widgets/status_pill.dart';

/// الرئيسية - the shift, and the order in hand.
///
/// One screen answers the only two questions a driver has between deliveries:
/// am I on shift, and is there anything for me. Everything else is a tab away.
///
/// The active order is the largest thing here by a wide margin. A driver opens
/// this screen while moving, usually for one reason, and the layout is built so
/// that reason needs no scrolling and no reading - the card is the only white
/// block with a green button in it.
class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  @override
  void initState() {
    super.initState();
    // Today's two figures come from the same response the المستحقات tab reads,
    // and that tab loads on being opened. Asking for it here too means a driver
    // who never leaves الرئيسية still sees their day - and once it has arrived,
    // switching to المستحقات costs nothing.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      final EarningsController earnings = context.read<EarningsController>();
      if (earnings.summary is AsyncIdle<DriverEarningsSummary>) {
        unawaited(earnings.load());
      }
    });
  }

  Future<void> _refresh() async {
    final ShiftController shift = context.read<ShiftController>();
    final OrdersController orders = context.read<OrdersController>();
    final EarningsController earnings = context.read<EarningsController>();

    await shift.refresh();
    await orders.refreshActive();
    await earnings.refresh();
  }

  @override
  Widget build(BuildContext context) {
    final ShiftController shift = context.watch<ShiftController>();
    final OrdersController orders = context.watch<OrdersController>();
    final EarningsController earnings = context.watch<EarningsController>();
    final DriverProfile? driver = shift.driver;

    return Scaffold(
      body: RefreshIndicator(
        onRefresh: _refresh,
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: EdgeInsets.zero,
          children: <Widget>[
            if (driver == null)
              _ProfilePlaceholder(shift: shift)
            else ...<Widget>[
              _Header(driver: driver, shift: shift),
              Padding(
                padding: const EdgeInsets.all(kScreenPadding),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: <Widget>[
                    Text(
                      'الطلب الحالي',
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                    const SizedBox(height: Space.md),
                    _CurrentOrder(orders: orders, driver: driver),
                    const SizedBox(height: Space.xl),
                    _TodayStats(summary: earnings.summary.valueOrNull),
                  ],
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _ProfilePlaceholder extends StatelessWidget {
  const _ProfilePlaceholder({required this.shift});

  final ShiftController shift;

  @override
  Widget build(BuildContext context) {
    final ApiException? error = shift.profile.errorOrNull;
    if (error != null) {
      return Padding(
        padding: const EdgeInsets.only(top: Space.xl4),
        child: ErrorView(error: error, onRetry: shift.refresh),
      );
    }
    return const Padding(
      padding: EdgeInsets.only(top: Space.xl5),
      child: Center(child: CircularProgressIndicator()),
    );
  }
}

/// The green panel: who the driver is, and whether they are working.
///
/// The switch reports what the server says, and asks it to change. It is not
/// bound to a local boolean at any point - a driver who toggles it and loses
/// signal sees it snap back, which is honest, because nothing changed.
class _Header extends StatelessWidget {
  const _Header({required this.driver, required this.shift});

  final DriverProfile driver;
  final ShiftController shift;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    // `busy` is the server's word for "carrying an order". Ending a shift then
    // is refused by `resolveShiftChange`, so the switch is disabled rather than
    // pressable-and-rejected.
    final bool canToggle = driver.canGoOffline && !shift.isChangingShift;

    return BrandBanner(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          Row(
            children: <Widget>[
              DriverAvatar(name: driver.name),
              const SizedBox(width: Space.md),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    Text(
                      driver.name,
                      style: text.titleMedium?.copyWith(color: c.onBrandHeader),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                    const SizedBox(height: Space.xxs),
                    Text(
                      driver.branchName,
                      style: text.bodySmall?.copyWith(
                        color: c.onBrandHeaderMuted,
                      ),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: Space.lg),
          _ShiftPanel(driver: driver, shift: shift, canToggle: canToggle),
          if (!driver.isActive) ...<Widget>[
            const SizedBox(height: Space.md),
            const _HeaderNotice(
              icon: Icons.block_outlined,
              message: 'حسابك غير مفعّل حالياً. راجع فرعك.',
            ),
          ],
          if (shift.shiftError != null) ...<Widget>[
            const SizedBox(height: Space.md),
            _HeaderNotice(
              icon: Icons.info_outline,
              message: shift.shiftError!.message,
            ),
          ],
        ],
      ),
    );
  }
}

/// The shift switch, on a lighter block inside the green.
class _ShiftPanel extends StatelessWidget {
  const _ShiftPanel({
    required this.driver,
    required this.shift,
    required this.canToggle,
  });

  final DriverProfile driver;
  final ShiftController shift;
  final bool canToggle;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    return Container(
      padding: const EdgeInsets.all(Space.lg),
      decoration: BoxDecoration(
        color: c.onBrandHeader.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(Radii.lg),
      ),
      child: Row(
        children: <Widget>[
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Text(
                  driver.availability.label,
                  style: text.titleSmall?.copyWith(color: c.onBrandHeader),
                ),
                const SizedBox(height: Space.xxs),
                Text(
                  switch (driver.availability) {
                    DriverAvailability.online => 'تصلك الطلبات الجديدة الآن.',
                    DriverAvailability.busy =>
                      'لا يمكن إنهاء الدوام قبل إغلاق الطلب.',
                    DriverAvailability.offline =>
                      'ابدأ الدوام لاستقبال الطلبات.',
                  },
                  style: text.bodySmall?.copyWith(color: c.onBrandHeaderMuted),
                ),
                if (driver.availabilityChangedAt != null &&
                    driver.availability.isOnShift) ...<Widget>[
                  const SizedBox(height: Space.xxs),
                  Text(
                    'منذ ${formatTime(driver.availabilityChangedAt!)}',
                    style: text.labelSmall?.copyWith(
                      color: c.onBrandHeaderMuted,
                    ),
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(width: Space.md),
          if (shift.isChangingShift)
            SizedBox(
              width: 24,
              height: 24,
              child: CircularProgressIndicator(
                strokeWidth: 2,
                color: c.onBrandHeader,
              ),
            )
          else
            // Recoloured for the green: the themed switch is brand-green on
            // grey, which on this panel would be a green thumb on a green
            // field and read as neither on nor off.
            Switch(
              value: driver.availability.isOnShift,
              activeThumbColor: c.brandHeader,
              activeTrackColor: c.onBrandHeader,
              inactiveThumbColor: c.onBrandHeaderMuted,
              inactiveTrackColor: c.onBrandHeader.withValues(alpha: 0.18),
              trackOutlineColor: WidgetStatePropertyAll<Color>(
                c.onBrandHeader.withValues(alpha: 0.4),
              ),
              onChanged: canToggle
                  ? (bool value) => value ? shift.goOnline() : shift.goOffline()
                  : null,
            ),
        ],
      ),
    );
  }
}

class _HeaderNotice extends StatelessWidget {
  const _HeaderNotice({required this.icon, required this.message});

  final IconData icon;
  final String message;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(Space.md),
      decoration: BoxDecoration(
        color: c.onBrandHeader.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(Radii.sm),
      ),
      child: Row(
        children: <Widget>[
          Icon(icon, size: 18, color: c.onBrandHeader),
          const SizedBox(width: Space.sm),
          Expanded(
            child: Text(
              message,
              style: Theme.of(
                context,
              ).textTheme.bodySmall?.copyWith(color: c.onBrandHeader),
            ),
          ),
        ],
      ),
    );
  }
}

/// The day and the week, as four figures under the order in hand.
///
/// Dashes rather than zeros while the figures have not arrived. "0 طلبات" is a
/// claim about the driver's day and a spinner-shaped placeholder is not.
///
/// The last tile is "أرباح هذا الشهر" where the reference design says "إجمالي
/// الأرباح". The server sends three bounded windows and no lifetime total, so
/// the reference's wording would be a larger claim than the number under it -
/// and a driver who read it as everything they had ever earned would be owed an
/// explanation at the end of their second month.
class _TodayStats extends StatelessWidget {
  const _TodayStats({required this.summary});

  final DriverEarningsSummary? summary;

  @override
  Widget build(BuildContext context) {
    final EarningsWindow? today = summary?.window(EarningsPeriod.today);
    final EarningsWindow? week = summary?.window(EarningsPeriod.week);
    final EarningsWindow? month = summary?.window(EarningsPeriod.month);

    return Column(
      children: <Widget>[
        Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: <Widget>[
            Expanded(
              child: StatTile(
                icon: Icons.local_shipping_outlined,
                value: _count(today),
                label: 'توصيلات اليوم',
              ),
            ),
            const SizedBox(width: Space.md),
            Expanded(
              child: StatTile(
                icon: Icons.payments_outlined,
                value: _money(today),
                label: 'أرباح اليوم (ر.س)',
              ),
            ),
          ],
        ),
        const SizedBox(height: Space.md),
        Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: <Widget>[
            Expanded(
              child: StatTile(
                icon: Icons.event_repeat_outlined,
                value: _count(week),
                label: 'توصيلات هذا الأسبوع',
              ),
            ),
            const SizedBox(width: Space.md),
            Expanded(
              child: StatTile(
                icon: Icons.account_balance_wallet_outlined,
                value: _money(month),
                label: 'أرباح هذا الشهر (ر.س)',
              ),
            ),
          ],
        ),
      ],
    );
  }

  static String _count(EarningsWindow? window) =>
      window == null ? '—' : formatCount(window.deliveredOrders);

  static String _money(EarningsWindow? window) =>
      window == null ? '—' : formatMoney(window.earnings, withSymbol: false);
}

class _CurrentOrder extends StatelessWidget {
  const _CurrentOrder({required this.orders, required this.driver});

  final OrdersController orders;
  final DriverProfile driver;

  @override
  Widget build(BuildContext context) {
    final Order? current = orders.currentOrder;
    if (current != null) {
      return ActiveOrderPanel(order: current, orders: orders);
    }

    final ApiException? error = orders.active.errorOrNull;
    if (error != null) {
      return ErrorView(error: error, onRetry: orders.refreshActive);
    }

    if (orders.active.isBusy && !orders.active.hasValue) {
      return const Padding(
        padding: EdgeInsets.all(Space.xl2),
        child: Center(child: CircularProgressIndicator()),
      );
    }

    return EmptyState(
      icon: driver.availability.canReceiveAssignment
          ? Icons.hourglass_empty_rounded
          : Icons.nightlight_round,
      title: driver.availability.canReceiveAssignment
          ? 'لا يوجد طلب حالياً'
          : 'أنت خارج الدوام',
      message: driver.availability.canReceiveAssignment
          ? 'سيظهر الطلب هنا فور إسناده إليك.'
          : 'ابدأ الدوام لاستقبال الطلبات.',
    );
  }
}

/// The order in hand, as the one thing on the screen that matters.
///
/// The button is wired to [Order.nextAction], which is a transcription of the
/// server's transition table - so a driver pressing it is always reporting the
/// step they are actually at, and the label changes under them as the delivery
/// moves without this widget knowing the sequence.
///
/// Two steps are deliberately not reported from here and open the order screen
/// instead. Answering an offer needs two buttons, not one, and confirming a
/// delivery needs the four digits the customer reads out - both are decisions
/// with input, and a one-tap version of either would be this card guessing.
class ActiveOrderPanel extends StatelessWidget {
  const ActiveOrderPanel({
    required this.order,
    required this.orders,
    super.key,
  });

  final Order order;
  final OrdersController orders;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final TextTheme text = Theme.of(context).textTheme;
    final bool reporting = orders.reportingOrderId == order.id;

    final DriverOrderAction? action = order.nextAction;
    final bool needsScreen =
        order.awaitsAnswer || action == DriverOrderAction.markDelivered;
    final String label = order.awaitsAnswer
        ? 'الردّ على الطلب'
        : action == DriverOrderAction.markDelivered
        ? 'تأكيد التوصيل'
        : action?.label ?? 'عرض الطلب';

    return Container(
      decoration: BoxDecoration(
        color: c.surface,
        borderRadius: Radii.cardRadius,
        // A heavier edge than a [SectionCard]'s, because this is the one block
        // a driver is meant to find without looking for it.
        border: Border.all(color: c.primary, width: 2),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          InkWell(
            onTap: () => context.go(Routes.order(order.id)),
            borderRadius: Radii.cardRadius,
            child: Padding(
              padding: const EdgeInsets.all(Space.lg),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: <Widget>[
                  Row(
                    children: <Widget>[
                      Expanded(
                        child: Text(
                          order.orderNumber,
                          style: text.titleMedium?.copyWith(
                            fontFeatures: tabularFigures,
                          ),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      OrderStatusPill(order.status),
                    ],
                  ),
                  const SizedBox(height: Space.lg),
                  if (order.deliveryAddress case final DeliveryAddress address)
                    InfoRow(
                      icon: Icons.person_outline_rounded,
                      label: 'العميل',
                      value: address.recipientName,
                      secondary: address.oneLine,
                    )
                  else
                    InfoRow(
                      icon: Icons.storefront_outlined,
                      label: 'الطلب',
                      value: order.fulfillmentType.label,
                    ),
                  if (order.cashToCollect > 0) ...<Widget>[
                    const SizedBox(height: Space.lg),
                    _CashLine(amount: order.cashToCollect),
                  ],
                ],
              ),
            ),
          ),
          if (orders.actionError != null)
            Padding(
              padding: const EdgeInsets.fromLTRB(
                Space.lg,
                0,
                Space.lg,
                Space.md,
              ),
              child: ErrorBanner(message: orders.actionError!.message),
            ),
          Padding(
            padding: const EdgeInsets.fromLTRB(Space.lg, 0, Space.lg, Space.lg),
            child: FilledButton(
              onPressed: reporting
                  ? null
                  : needsScreen || action == null
                  ? () => context.go(Routes.order(order.id))
                  : () => unawaited(orders.report(order, action)),
              child: reporting
                  ? const SizedBox(
                      width: 22,
                      height: 22,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : Text(label),
            ),
          ),
        ],
      ),
    );
  }
}

/// Cash to collect, stated in the colour of a warning rather than of money.
///
/// A driver who hands over a cash order without asking for the notes has paid
/// for the groceries themselves, so this is the one figure on the card that is
/// allowed to shout.
class _CashLine extends StatelessWidget {
  const _CashLine({required this.amount});

  final int amount;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;

    return Container(
      padding: const EdgeInsets.symmetric(
        horizontal: Space.md,
        vertical: Space.md,
      ),
      decoration: BoxDecoration(
        color: c.warningSurface,
        borderRadius: BorderRadius.circular(Radii.sm),
      ),
      child: Row(
        children: <Widget>[
          Icon(Icons.payments_outlined, size: 20, color: c.warning),
          const SizedBox(width: Space.sm),
          Expanded(
            child: Text(
              'يُحصّل نقداً',
              style: Theme.of(
                context,
              ).textTheme.bodyMedium?.copyWith(color: c.warning),
            ),
          ),
          Text(
            formatMoney(amount),
            style: Theme.of(context).textTheme.titleSmall?.copyWith(
              color: c.warning,
              fontFeatures: tabularFigures,
            ),
          ),
        ],
      ),
    );
  }
}
