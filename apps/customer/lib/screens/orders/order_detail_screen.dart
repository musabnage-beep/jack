import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';

import '../../core/api/api_exception.dart';
import '../../core/dates.dart';
import '../../core/labels.dart';
import '../../core/money.dart';
import '../../data/order_repository.dart';
import '../../models/address.dart';
import '../../models/enums.dart';
import '../../models/order.dart';
import '../../state/async_value.dart';
import '../../state/session_controller.dart';
import '../../theme/colors.dart';
import '../../theme/tokens.dart';
import '../../ui/async_view.dart';
import '../../ui/buttons.dart';
import '../../ui/price_text.dart';
import '../../ui/product_image.dart';
import '../../ui/state_views.dart';
import '../../ui/status_badge.dart';
import 'driver_tracking.dart';
import 'totals_summary.dart';

/// One order: where it is, what is in it, and what it cost.
///
/// While the order is live this polls `GET /orders/:id` every fifteen seconds.
/// Fifteen seconds is the compromise between a timeline that feels live and a
/// phone that stays warm in a pocket - a five-second poll on a twenty-minute
/// delivery is 240 requests to watch one status change.
///
/// The driver's position is the one thing here that is *not* polled. It moves
/// continuously rather than in steps, so [DriverTracking] takes it off a socket
/// and this poll keeps doing what it is good at: noticing that the status
/// changed, which is also how the map learns the window has closed.
class OrderDetailScreen extends StatefulWidget {
  const OrderDetailScreen({required this.orderId, super.key});

  final String orderId;

  @override
  State<OrderDetailScreen> createState() => _OrderDetailScreenState();
}

class _OrderDetailScreenState extends State<OrderDetailScreen> {
  static const Duration _pollInterval = Duration(seconds: 15);

  AsyncValue<Order> _order = const AsyncValue<Order>.idle();
  Timer? _poll;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => unawaited(_load()));
  }

  @override
  void dispose() {
    _poll?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _order = _order.toBusy());
    try {
      final Order order = await context.read<OrderRepository>().byId(
        widget.orderId,
      );
      if (!mounted) return;
      setState(() => _order = AsyncValue<Order>.data(order));
      _schedulePoll(order);
    } on ApiException catch (error) {
      if (!mounted) return;
      setState(() => _order = AsyncValue<Order>.failure(error));
    }
  }

  /// Polls only while there is something left to happen. A delivered order will
  /// never change again, and continuing to ask would be a request per fifteen
  /// seconds for as long as the screen is open.
  void _schedulePoll(Order order) {
    _poll?.cancel();
    if (!order.isTrackable) return;
    _poll = Timer(_pollInterval, () {
      if (mounted) unawaited(_load());
    });
  }

  Future<void> _cancel(Order order) async {
    final String? reason = await showDialog<String>(
      context: context,
      builder: (BuildContext context) => const _CancelDialog(),
    );
    if (reason == null || !mounted) return;

    final ScaffoldMessengerState messenger = ScaffoldMessenger.of(context);
    try {
      final Order updated = await context.read<OrderRepository>().cancel(
        order.id,
        reason: reason.isEmpty ? null : reason,
      );
      if (!mounted) return;
      setState(() => _order = AsyncValue<Order>.data(updated));
      _schedulePoll(updated);
    } on ApiException catch (error) {
      // The status gate and the cancellation window live on the server, so a
      // button that looked available can still be refused. That refusal is the
      // answer, not a bug to hide.
      messenger.showSnackBar(SnackBar(content: Text(error.message)));
    }
  }

  @override
  Widget build(BuildContext context) {
    final AppLocale locale = context.select<SessionController, AppLocale>(
      (SessionController session) => session.locale,
    );

    return Scaffold(
      appBar: AppBar(title: const Text('تفاصيل الطلب')),
      body: SafeArea(
        child: AsyncView<Order>(
          value: _order,
          onRetry: _load,
          builder: (BuildContext context, Order order) => RefreshIndicator(
            onRefresh: _load,
            child: ListView(
              padding: const EdgeInsets.fromLTRB(
                kScreenPadding,
                kScreenPadding,
                kScreenPadding,
                Space.xl3,
              ),
              children: <Widget>[
                _Header(order: order),
                const SizedBox(height: Space.xl),
                // Above the map, because there is somebody at the door. Once a
                // code exists the question has stopped being "where is my
                // order" and become "what do I say to the person holding it",
                // and the answer to that must not be below a fold.
                if (order.deliveryCode != null) ...<Widget>[
                  _DeliveryCodeCard(code: order.deliveryCode!),
                  const SizedBox(height: Space.xl),
                ],
                // Draws itself away to nothing outside the tracking window, so
                // there is no gap to close here.
                DriverTracking(order: order),
                _Timeline(order: order),
                const SizedBox(height: Space.xl),
                if (order.deliveryAddress != null) ...<Widget>[
                  _AddressBlock(address: order.deliveryAddress!),
                  const SizedBox(height: Space.xl),
                ],
                _Items(order: order, locale: locale),
                const SizedBox(height: Space.xl),
                TotalsSummary(
                  totals: order.totals,
                  fulfillmentType: order.fulfillmentType,
                  couponCode: order.couponCode,
                ),
                const SizedBox(height: Space.xl),
                _Actions(
                  order: order,
                  onCancel: () => unawaited(_cancel(order)),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _Header extends StatelessWidget {
  const _Header({required this.order});

  final Order order;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;
    final String progress = order.status.progressLine;
    final DateTime? eta = order.estimatedReadyAt;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Row(
          children: <Widget>[
            Expanded(
              child: Text('#${order.orderNumber}', style: text.titleMedium),
            ),
            OrderStatusBadge(order.status),
          ],
        ),
        const SizedBox(height: Space.xs),
        Text(
          formatDateTime(order.placedAt),
          style: text.bodySmall?.copyWith(color: colors.textSecondary),
        ),
        if (progress.isNotEmpty) ...<Widget>[
          const SizedBox(height: Space.lg),
          AppNotice(
            text: eta != null && order.isTrackable
                ? '$progress · متوقع ${formatTime(eta)}'
                : progress,
            // Green only at the end. Every earlier line is a progress report on
            // something still owed, and colouring those as success would leave
            // the one line that is actually good news looking like all the rest.
            tone: order.status == OrderStatus.delivered
                ? NoticeTone.success
                : NoticeTone.info,
            icon: order.status.icon,
          ),
        ],
        if (order.cancellationReason != null) ...<Widget>[
          const SizedBox(height: Space.lg),
          AppNotice(
            text: order.cancellationReason!,
            tone: NoticeTone.error,
            icon: Icons.cancel_outlined,
          ),
        ],
      ],
    );
  }
}

/// The digits to read out to the person standing outside.
///
/// Drawn only while the server is sending a code, which it does only while this
/// customer's own driver has reported arriving and the code has not expired. The
/// card therefore appears and disappears on its own as the poll brings a new
/// order in, and there is nothing here that decides when: a widget that worked
/// out the expiry for itself would keep a dead code on screen whenever the two
/// clocks disagreed.
///
/// Laid out left-to-right inside an Arabic screen on purpose. A four-digit code
/// is read aloud in the order it is written, and the driver is typing it into a
/// keypad that takes it in that order too - mirroring it would be inviting two
/// people at a door to disagree about which digit came first.
class _DeliveryCodeCard extends StatelessWidget {
  const _DeliveryCodeCard({required this.code});

  final String code;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(Space.xl),
      decoration: BoxDecoration(
        color: colors.primarySurface,
        borderRadius: Radii.cardRadius,
      ),
      child: Column(
        children: <Widget>[
          Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: <Widget>[
              Icon(Icons.doorbell_outlined, size: 18, color: colors.primary),
              const SizedBox(width: Space.sm),
              Text('رمز التسليم', style: text.labelLarge),
            ],
          ),
          const SizedBox(height: Space.md),
          Directionality(
            textDirection: TextDirection.ltr,
            child: Text(
              code,
              style: text.displaySmall?.copyWith(
                color: colors.primary,
                letterSpacing: 10,
                // Tabular figures so the digits sit in fixed-width cells. A
                // customer reading a proportional "1" next to a "0" out loud
                // over a door chain should not have to squint at the kerning.
                fontFeatures: const <FontFeature>[FontFeature.tabularFigures()],
              ),
            ),
          ),
          const SizedBox(height: Space.md),
          Text(
            'اقرأ الرمز للمندوب عند الباب لإتمام التسليم.'
            '\nلا تشاركه مع أي شخص آخر.',
            style: text.bodySmall?.copyWith(
              color: colors.textSecondary,
              height: 1.6,
            ),
            textAlign: TextAlign.center,
          ),
        ],
      ),
    );
  }
}

/// The steps this order will pass through, with the ones it has passed marked.
///
/// The milestones are [customerTrackingSteps], which is coarser than the status
/// list on purpose - several dispatch statuses share the "جاهز" milestone. The
/// stepper therefore only ever moves forward, which matters now that an order
/// returns to the queue when a driver declines it. A customer watching a tick
/// disappear would reasonably conclude something had gone wrong, when what
/// actually happened is that the branch is sending somebody else.
///
/// The delivery leg is omitted for a pickup order rather than shown greyed out:
/// an order being collected from the branch never goes out with a courier, and
/// listing a step that cannot happen invites the customer to wait for it.
class _Timeline extends StatelessWidget {
  const _Timeline({required this.order});

  final Order order;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    if (order.status == OrderStatus.cancelled) {
      return const AppNotice(
        text: 'تم إلغاء هذا الطلب',
        tone: NoticeTone.error,
        icon: Icons.cancel_outlined,
      );
    }

    final List<OrderStatus> flow = order.isDelivery
        ? customerTrackingSteps
        : customerTrackingSteps
              .where((OrderStatus s) => s != OrderStatus.outForDelivery)
              .toList();

    // Located by milestone rather than by position, so a pickup order - which
    // skips one - still marks the right number of steps. A failed delivery
    // reports -1 and nothing is ticked.
    final int reached = order.status.customerStep;
    final int current = reached < 0
        ? -1
        : flow.lastIndexWhere((OrderStatus s) => s.customerStep <= reached);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        for (int i = 0; i < flow.length; i++)
          IntrinsicHeight(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: <Widget>[
                Column(
                  children: <Widget>[
                    Icon(
                      i <= current
                          ? Icons.check_circle_rounded
                          : Icons.radio_button_unchecked_rounded,
                      size: 20,
                      color: i <= current ? colors.primary : colors.border,
                    ),
                    if (i < flow.length - 1)
                      Expanded(
                        child: Container(
                          width: 2,
                          margin: const EdgeInsets.symmetric(vertical: 2),
                          color: i < current ? colors.primary : colors.border,
                        ),
                      ),
                  ],
                ),
                const SizedBox(width: Space.md),
                Expanded(
                  child: Padding(
                    padding: const EdgeInsets.only(bottom: Space.lg),
                    child: Text(
                      flow[i].label,
                      style: i <= current
                          ? text.bodyMedium
                          : text.bodyMedium?.copyWith(
                              color: colors.textTertiary,
                            ),
                    ),
                  ),
                ),
              ],
            ),
          ),
      ],
    );
  }
}

class _AddressBlock extends StatelessWidget {
  const _AddressBlock({required this.address});

  final AddressSnapshot address;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    return Container(
      padding: const EdgeInsets.all(Space.lg),
      decoration: BoxDecoration(
        color: colors.surfaceMuted,
        borderRadius: Radii.cardRadius,
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Icon(Icons.location_on_outlined, size: 20, color: colors.primary),
          const SizedBox(width: Space.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Text('عنوان التوصيل', style: text.labelMedium),
                const SizedBox(height: Space.xs),
                Text(
                  '${address.recipientName} · ${address.recipientPhone}'
                  '\n${address.summary}',
                  style: text.bodySmall?.copyWith(
                    color: colors.textSecondary,
                    height: 1.6,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _Items extends StatelessWidget {
  const _Items({required this.order, required this.locale});

  final Order order;
  final AppLocale locale;

  @override
  Widget build(BuildContext context) {
    final JackColors colors = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Text('المنتجات', style: text.titleSmall),
        const SizedBox(height: Space.md),
        for (final OrderItem item in order.items)
          Padding(
            padding: const EdgeInsets.only(bottom: Space.md),
            child: Row(
              children: <Widget>[
                ProductImage(
                  url: item.productImageUrl,
                  size: 48,
                  borderRadius: BorderRadius.circular(Radii.md),
                ),
                const SizedBox(width: Space.md),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      Text(
                        item.name(locale),
                        style: text.bodyMedium,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                      ),
                      Text(
                        '${item.quantity} × ${formatMoney(item.unitPrice)}',
                        style: text.bodySmall?.copyWith(
                          color: colors.textSecondary,
                        ),
                      ),
                    ],
                  ),
                ),
                PriceText(item.lineTotal, style: text.bodyMedium),
              ],
            ),
          ),
      ],
    );
  }
}

class _Actions extends StatelessWidget {
  const _Actions({required this.order, required this.onCancel});

  final Order order;
  final VoidCallback onCancel;

  @override
  Widget build(BuildContext context) {
    // Only the earliest states can be withdrawn by the customer. Past
    // `preparing` the branch has already picked stock off a shelf, and the
    // server will refuse anyway - so offering the button would be a lie.
    final bool cancellable =
        order.status == OrderStatus.pending ||
        order.status == OrderStatus.confirmed;

    return Column(
      children: <Widget>[
        if (order.awaitsPayment) ...<Widget>[
          AppButton(
            label: 'ادفع الآن',
            icon: Icons.credit_card_rounded,
            onPressed: () async => context.push('/orders/${order.id}/pay'),
          ),
          const SizedBox(height: Space.md),
        ],
        if (cancellable)
          AppButton(
            label: 'إلغاء الطلب',
            variant: AppButtonVariant.outlined,
            icon: Icons.close_rounded,
            onPressed: () async => onCancel(),
          ),
      ],
    );
  }
}

/// Asks why, without requiring an answer.
///
/// A mandatory reason is a form standing between a customer and a decision they
/// have already made, and it produces "asdf" far more often than it produces
/// anything the store can act on.
class _CancelDialog extends StatefulWidget {
  const _CancelDialog();

  @override
  State<_CancelDialog> createState() => _CancelDialogState();
}

class _CancelDialogState extends State<_CancelDialog> {
  final TextEditingController _reason = TextEditingController();

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: const Text('إلغاء الطلب؟'),
    content: Column(
      mainAxisSize: MainAxisSize.min,
      children: <Widget>[
        const Text('يمكنك إخبارنا بالسبب - اختياري.'),
        const SizedBox(height: Space.lg),
        TextField(
          controller: _reason,
          maxLength: 200,
          decoration: const InputDecoration(hintText: 'سبب الإلغاء'),
        ),
      ],
    ),
    actions: <Widget>[
      TextButton(
        onPressed: () => Navigator.of(context).pop(),
        child: const Text('تراجع'),
      ),
      TextButton(
        onPressed: () => Navigator.of(context).pop(_reason.text.trim()),
        child: const Text('تأكيد الإلغاء'),
      ),
    ],
  );
}
