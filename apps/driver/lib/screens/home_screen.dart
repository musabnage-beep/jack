import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../app/router.dart';
import '../core/api/api_exception.dart';
import '../core/dates.dart';
import '../models/driver_profile.dart';
import '../models/enums.dart';
import '../models/order.dart';
import '../state/orders_controller.dart';
import '../state/shift_controller.dart';
import '../theme/colors.dart';
import '../theme/tokens.dart';
import '../widgets/empty_state.dart';
import '../widgets/error_view.dart';
import '../widgets/order_card.dart';
import '../widgets/status_pill.dart';

/// الرئيسية - the shift, and the order in hand.
///
/// One screen answers the only two questions a driver has between deliveries:
/// am I on shift, and is there anything for me. Everything else is a tab away.
class HomeScreen extends StatelessWidget {
  const HomeScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final ShiftController shift = context.watch<ShiftController>();
    final OrdersController orders = context.watch<OrdersController>();
    final DriverProfile? driver = shift.driver;

    return Scaffold(
      appBar: AppBar(title: const Text('الرئيسية')),
      body: RefreshIndicator(
        onRefresh: () async {
          await shift.refresh();
          await orders.refreshActive();
        },
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.all(kScreenPadding),
          children: <Widget>[
            if (driver == null)
              _ProfilePlaceholder(shift: shift)
            else ...<Widget>[
              _ShiftCard(driver: driver, shift: shift),
              const SizedBox(height: Space.xl),
              Text(
                'الطلب الحالي',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: Space.md),
              _CurrentOrder(orders: orders, driver: driver),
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

/// The shift switch.
///
/// The switch reports what the server says, and asks it to change. It is not
/// bound to a local boolean at any point - a driver who toggles it and loses
/// signal sees it snap back, which is honest, because nothing changed.
class _ShiftCard extends StatelessWidget {
  const _ShiftCard({required this.driver, required this.shift});

  final DriverProfile driver;
  final ShiftController shift;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final TextTheme text = Theme.of(context).textTheme;
    final bool busy = driver.availability == DriverAvailability.busy;

    // `busy` is the server's word for "carrying an order". Ending a shift then
    // is refused by `resolveShiftChange`, so the switch is disabled rather than
    // pressable-and-rejected.
    final bool canToggle =
        driver.canChangeShift && !busy && !shift.isChangingShift;

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(Space.lg),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Row(
              children: <Widget>[
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      Text(driver.name, style: text.titleMedium),
                      const SizedBox(height: Space.xs),
                      AvailabilityPill(driver.availability),
                    ],
                  ),
                ),
                if (shift.isChangingShift)
                  const SizedBox(
                    width: 24,
                    height: 24,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                else
                  Switch(
                    value: driver.availability.isOnShift,
                    onChanged: canToggle
                        ? (bool value) =>
                              value ? shift.goOnline() : shift.goOffline()
                        : null,
                  ),
              ],
            ),
            const SizedBox(height: Space.md),
            Text(switch (driver.availability) {
              DriverAvailability.online => 'أنت متاح لاستقبال الطلبات الجديدة.',
              DriverAvailability.busy =>
                'لديك طلب قيد التنفيذ. لا يمكن إنهاء الدوام قبل إغلاقه.',
              DriverAvailability.offline =>
                'أنت خارج الدوام ولن تصلك طلبات جديدة.',
            }, style: text.bodySmall?.copyWith(color: c.textSecondary)),
            if (driver.availabilityChangedAt != null &&
                driver.availability.isOnShift) ...<Widget>[
              const SizedBox(height: Space.sm),
              Text(
                'منذ ${formatTime(driver.availabilityChangedAt!)}',
                style: text.labelSmall?.copyWith(color: c.textTertiary),
              ),
            ],
            if (!driver.isActive) ...<Widget>[
              const SizedBox(height: Space.md),
              _Notice(
                icon: Icons.block_outlined,
                message: 'حسابك غير مفعّل حالياً. راجع فرعك.',
                colour: c.error,
                surface: c.errorSurface,
              ),
            ],
            if (shift.shiftError != null) ...<Widget>[
              const SizedBox(height: Space.md),
              _Notice(
                icon: Icons.info_outline,
                message: shift.shiftError!.message,
                colour: c.warning,
                surface: c.warningSurface,
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _CurrentOrder extends StatelessWidget {
  const _CurrentOrder({required this.orders, required this.driver});

  final OrdersController orders;
  final DriverProfile driver;

  @override
  Widget build(BuildContext context) {
    final Order? current = orders.currentOrder;
    if (current != null) {
      return OrderCard(
        order: current,
        onTap: () => context.go(Routes.order(current.id)),
      );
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

class _Notice extends StatelessWidget {
  const _Notice({
    required this.icon,
    required this.message,
    required this.colour,
    required this.surface,
  });

  final IconData icon;
  final String message;
  final Color colour;
  final Color surface;

  @override
  Widget build(BuildContext context) => Container(
    width: double.infinity,
    padding: const EdgeInsets.all(Space.md),
    decoration: BoxDecoration(
      color: surface,
      borderRadius: BorderRadius.circular(Radii.sm),
    ),
    child: Row(
      children: <Widget>[
        Icon(icon, size: 18, color: colour),
        const SizedBox(width: Space.sm),
        Expanded(
          child: Text(
            message,
            style: Theme.of(
              context,
            ).textTheme.bodySmall?.copyWith(color: colour),
          ),
        ),
      ],
    ),
  );
}
