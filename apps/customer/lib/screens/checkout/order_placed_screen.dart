import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../../core/api/api_exception.dart';
import '../../core/dates.dart';
import '../../core/labels.dart';
import '../../data/order_repository.dart';
import '../../models/order.dart';
import '../../theme/colors.dart';
import '../../theme/tokens.dart';
import '../../ui/buttons.dart';
import '../../ui/state_views.dart';
import '../orders/totals_summary.dart';

/// The receipt, shown once, immediately after an order exists.
///
/// It takes the [Order] it was handed rather than refetching, because the
/// checkout has just been told exactly what was created and a second round trip
/// would only put a spinner between the customer and their confirmation. The
/// [orderId] is still required: a customer who reopens this route from a link,
/// or returns to it after paying, has no `extra` and the screen must be able to
/// fetch what it needs.
class OrderPlacedScreen extends StatefulWidget {
  const OrderPlacedScreen({required this.orderId, super.key, this.order});

  final String orderId;
  final Order? order;

  @override
  State<OrderPlacedScreen> createState() => _OrderPlacedScreenState();
}

class _OrderPlacedScreenState extends State<OrderPlacedScreen> {
  Order? _order;
  ApiException? _failure;

  @override
  void initState() {
    super.initState();
    _order = widget.order;
    if (_order == null) unawaited(_load());
  }

  Future<void> _load() async {
    try {
      final Order order = await context.read<OrderRepository>().byId(
        widget.orderId,
      );
      if (!mounted) return;
      setState(() {
        _order = order;
        _failure = null;
      });
    } on ApiException catch (error) {
      if (!mounted) return;
      setState(() => _failure = error);
    }
  }

  @override
  Widget build(BuildContext context) {
    final Order? order = _order;
    final ApiException? failure = _failure;

    return PopScope<Object?>(
      // There is nothing behind this screen worth returning to: the cart is
      // empty and the checkout it replaced would rebuild against a basket that
      // no longer exists. Back goes to tracking, which is where the customer
      // was heading anyway.
      canPop: false,
      onPopInvokedWithResult: (bool didPop, Object? result) {
        if (!didPop) context.go('/orders/${widget.orderId}');
      },
      child: Scaffold(
        body: SafeArea(
          child: switch ((order, failure)) {
            (final Order value, _) => _Receipt(order: value),
            (null, final ApiException error) => AppErrorView(
              error: error,
              onRetry: _load,
            ),
            _ => const AppLoadingView(),
          },
        ),
        bottomNavigationBar: order == null
            ? null
            : Padding(
                padding: const EdgeInsets.all(kScreenPadding),
                child: SafeArea(
                  top: false,
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: <Widget>[
                      AppButton(
                        label: 'تتبع الطلب',
                        icon: Icons.local_shipping_outlined,
                        onPressed: () async =>
                            context.go('/orders/${order.id}'),
                      ),
                      const SizedBox(height: Space.sm),
                      AppButton(
                        label: 'العودة للرئيسية',
                        variant: AppButtonVariant.text,
                        onPressed: () async => context.go('/'),
                      ),
                    ],
                  ),
                ),
              ),
      ),
    );
  }
}

class _Receipt extends StatelessWidget {
  const _Receipt({required this.order});

  final Order order;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;
    final DateTime? ready = order.estimatedReadyAt;

    return ListView(
      padding: const EdgeInsets.all(kScreenPadding),
      children: <Widget>[
        const SizedBox(height: Space.xl),
        Center(
          child: Container(
            width: 88,
            height: 88,
            decoration: BoxDecoration(
              // Brand purple rather than the usual success green, as the
              // reference design draws it. Nothing is lost by the swap: the
              // headline under it carries the meaning, and the one state this
              // screen has that is *not* a success - an unpaid order - is
              // already called out by name in the notice below rather than by
              // the colour of a tick.
              color: colors.primary,
              shape: BoxShape.circle,
            ),
            child: Icon(Icons.check_rounded, size: 44, color: colors.onPrimary),
          ),
        ),
        const SizedBox(height: Space.xl),
        Text(
          // "Confirmed" is a claim about the shop having accepted the order,
          // which is not yet true while a card payment is outstanding. Saying
          // so over a warning that the payment is still pending would be the
          // screen arguing with itself.
          order.awaitsPayment ? 'تم استلام طلبك' : 'تم تأكيد طلبك بنجاح',
          style: text.headlineSmall,
          textAlign: TextAlign.center,
        ),
        const SizedBox(height: Space.sm),
        Text(
          'سيتم تجهيز طلبك والتواصل معك قريباً',
          style: text.bodyMedium?.copyWith(color: colors.textSecondary),
          textAlign: TextAlign.center,
        ),
        const SizedBox(height: Space.xl),
        Text(
          'رقم الطلب',
          style: text.labelSmall?.copyWith(color: colors.textTertiary),
          textAlign: TextAlign.center,
        ),
        Text(
          '#${order.orderNumber}',
          style: text.titleLarge?.copyWith(color: colors.primary),
          textAlign: TextAlign.center,
        ),

        const SizedBox(height: Space.xl2),

        // Cash is collected by the employee at the door. Saying so here stops
        // the customer hunting for a payment step that does not exist.
        if (order.paymentMethod.isOffline)
          const AppNotice(
            text: 'ستدفع نقداً عند استلام الطلب.',
            icon: Icons.payments_outlined,
          )
        else if (order.awaitsPayment)
          AppNotice(
            text: 'ما زال الدفع معلقاً لهذا الطلب.',
            tone: NoticeTone.warning,
            icon: Icons.error_outline_rounded,
            action: TextButton(
              onPressed: () => context.go('/orders/${order.id}/pay'),
              child: const Text('ادفع'),
            ),
          )
        else
          AppNotice(
            text: 'تم الدفع · ${order.paymentStatus.label}',
            tone: NoticeTone.success,
            icon: Icons.verified_rounded,
          ),

        const SizedBox(height: Space.lg),
        _Fact(
          icon: order.isDelivery
              ? Icons.delivery_dining_rounded
              : Icons.storefront_rounded,
          label: order.fulfillmentType.label,
          value: order.deliveryAddress?.summary ?? 'الاستلام من الفرع',
        ),
        if (ready != null)
          _Fact(
            icon: Icons.schedule_rounded,
            label: order.isDelivery ? 'وقت التسليم المتوقع' : 'جاهز تقريباً',
            value: formatDateTime(ready),
          ),
        _Fact(
          icon: order.paymentMethod.icon,
          label: 'طريقة الدفع',
          value: order.paymentMethod.label,
        ),

        const SizedBox(height: Space.xl),
        TotalsSummary(
          totals: order.totals,
          fulfillmentType: order.fulfillmentType,
          couponCode: order.couponCode,
        ),
      ],
    );
  }
}

class _Fact extends StatelessWidget {
  const _Fact({required this.icon, required this.label, required this.value});

  final IconData icon;
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    return Padding(
      padding: const EdgeInsets.only(bottom: Space.lg),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Icon(icon, size: 20, color: colors.textSecondary),
          const SizedBox(width: Space.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Text(
                  label,
                  style: text.labelSmall?.copyWith(color: colors.textTertiary),
                ),
                Text(value, style: text.bodyMedium),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
