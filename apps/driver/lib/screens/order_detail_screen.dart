import 'dart:async';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';

import '../core/api/api_exception.dart';
import '../core/dates.dart';
import '../core/money.dart';
import '../core/phone.dart';
import '../data/orders_repository.dart';
import '../models/enums.dart';
import '../models/order.dart';
import '../state/async_value.dart';
import '../state/orders_controller.dart';
import '../state/shift_controller.dart';
import '../theme/colors.dart';
import '../theme/tokens.dart';
import '../theme/typography.dart';
import '../widgets/error_view.dart';
import '../widgets/order_card.dart';
import '../widgets/status_pill.dart';
import '../widgets/tracking_banner.dart';

/// One order, and the single next thing the driver can do about it.
///
/// The screen is fetched by id rather than passed down the route, because a
/// driver can arrive here from a notification or a cold start with nothing in
/// memory, and because the list they came from may be thirty seconds stale.
/// `GET /driver/orders/:id` answers 404 for an order that is not theirs, so the
/// id in the URL grants nothing on its own.
class OrderDetailScreen extends StatefulWidget {
  const OrderDetailScreen({required this.orderId, super.key});

  final String orderId;

  @override
  State<OrderDetailScreen> createState() => _OrderDetailScreenState();
}

class _OrderDetailScreenState extends State<OrderDetailScreen> {
  AsyncValue<Order> _order = const AsyncValue<Order>.loading();

  @override
  void initState() {
    super.initState();
    // Seed from the list the driver just tapped, so the address is on screen in
    // the same frame. The fetch below still runs and replaces it.
    final Order? known = _known();
    if (known != null) _order = AsyncValue<Order>.refreshing(known);
    unawaited(_load());
  }

  Order? _known() {
    for (final Order order in context.read<OrdersController>().activeOrders) {
      if (order.id == widget.orderId) return order;
    }
    return null;
  }

  Future<void> _load() async {
    final OrdersRepository repository = context.read<OrdersRepository>();
    try {
      final Order order = await repository.find(widget.orderId);
      if (!mounted) return;
      setState(() => _order = AsyncValue<Order>.data(order));
    } on ApiException catch (error) {
      if (!mounted) return;
      // A failed refresh must not blank an address the driver is standing in
      // front of. Only a first read that never succeeded becomes an error page.
      setState(() {
        final Order? current = _order.valueOrNull;
        _order = current == null
            ? AsyncValue<Order>.failure(error)
            : AsyncValue<Order>.data(current);
      });
    }
  }

  /// Reports a step and adopts whatever the server says the order now is.
  Future<void> _report(
    Order order,
    DriverOrderAction action, {
    String? reason,
  }) async {
    final OrdersController orders = context.read<OrdersController>();
    final ScaffoldMessengerState messenger = ScaffoldMessenger.of(context);

    final Order? updated = await orders.report(order, action, reason: reason);
    if (!mounted) return;

    if (updated == null) {
      final ApiException? error = orders.actionError;
      messenger.showSnackBar(
        SnackBar(content: Text(error?.message ?? 'تعذر تنفيذ الإجراء.')),
      );
      // The refusal is usually because the order moved underneath us - the
      // branch cancelled it, or another step already landed. Re-read so the
      // button relabels itself instead of offering the same rejected step.
      unawaited(_load());
      return;
    }

    setState(() => _order = AsyncValue<Order>.data(updated));
  }

  @override
  Widget build(BuildContext context) {
    final Order? order = _order.valueOrNull;

    return Scaffold(
      appBar: AppBar(title: Text(order?.orderNumber ?? 'الطلب')),
      body: switch (_order) {
        AsyncFailure<Order>(:final ApiException error) => ErrorView(
          error: error,
          onRetry: _load,
        ),
        _ when order == null => const Center(
          child: CircularProgressIndicator(),
        ),
        _ => RefreshIndicator(
          onRefresh: _load,
          child: _Body(order: order),
        ),
      },
      bottomNavigationBar: order == null
          ? null
          : _ActionBar(order: order, onReport: _report),
    );
  }
}

class _Body extends StatelessWidget {
  const _Body({required this.order});

  final Order order;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final TextTheme text = Theme.of(context).textTheme;
    final DeliveryAddress? address = order.deliveryAddress;
    final int cash = order.cashToCollect;

    // The one branch this driver collects from, named rather than identified.
    // Read from the session because the server pins every order a driver can
    // see to it; there is no second branch this could be.
    final String? branchName = context
        .watch<ShiftController>()
        .driver
        ?.branchName;

    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.all(kScreenPadding),
      children: <Widget>[
        Row(
          children: <Widget>[
            OrderStatusPill(order.status),
            const Spacer(),
            Text(
              formatRelative(order.placedAt),
              style: text.bodySmall?.copyWith(color: c.textSecondary),
            ),
          ],
        ),

        // Cash first, and before anything else on the screen. The order in
        // which a driver reads this page is the order in which they act, and
        // handing the goods over without collecting cannot be undone.
        if (cash > 0) ...<Widget>[
          const SizedBox(height: Space.lg),
          CashBadge(amount: cash),
        ],

        // Draws itself only while this order's tracking window is open, and
        // says whether the customer can actually see the driver - including,
        // loudly, when they cannot. It carries its own leading space, so an
        // order outside the window leaves no gap behind.
        const TrackingBanner(),

        const SizedBox(height: Space.lg),
        _SummaryCard(order: order, branchName: branchName),

        if (address != null) ...<Widget>[
          const SizedBox(height: Space.lg),
          _AddressCard(address: address, callablePhone: order.customerPhone),
        ],

        if (order.notes != null && order.notes!.trim().isNotEmpty) ...<Widget>[
          const SizedBox(height: Space.lg),
          _NoteCard(note: order.notes!),
        ],

        const SizedBox(height: Space.lg),
        _ItemsCard(order: order),

        if (order.cancellationReason != null) ...<Widget>[
          const SizedBox(height: Space.lg),
          _NoteCard(note: order.cancellationReason!, icon: Icons.info_outline),
        ],

        // Room for the action bar, which floats over the bottom of the list.
        const SizedBox(height: Space.xl2),
      ],
    );
  }
}

/// Which order this is, when it was placed, and where it is collected from.
///
/// Small and dull on purpose. It is the block a driver reads out loud to the
/// packer, so every line is a fact somebody at the counter can check against
/// their own screen: the number, the time, the branch.
class _SummaryCard extends StatelessWidget {
  const _SummaryCard({required this.order, required this.branchName});

  final Order order;

  /// Null before the profile has loaded, which on a cold start from a
  /// notification is a real frame. The row is left out rather than showing a
  /// placeholder that would read as a branch called "—".
  final String? branchName;

  @override
  Widget build(BuildContext context) {
    final String? branch = branchName;

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(Space.lg),
        child: Column(
          children: <Widget>[
            _DetailRow(label: 'رقم الطلب', value: order.orderNumber),
            const SizedBox(height: Space.sm),
            _DetailRow(
              label: 'وقت الطلب',
              value: formatDateTime(order.placedAt),
            ),
            if (branch != null) ...<Widget>[
              const SizedBox(height: Space.sm),
              _DetailRow(label: 'الاستلام من', value: branch),
            ],
            const SizedBox(height: Space.sm),
            _DetailRow(label: 'الحالة', value: order.status.label),
          ],
        ),
      ),
    );
  }
}

/// A label on one side and its value on the other, both on one line.
class _DetailRow extends StatelessWidget {
  const _DetailRow({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Text(label, style: text.bodySmall?.copyWith(color: c.textSecondary)),
        const SizedBox(width: Space.md),
        Expanded(
          child: Text(
            value,
            textAlign: TextAlign.end,
            style: text.bodyMedium?.copyWith(fontFeatures: tabularFigures),
          ),
        ),
      ],
    );
  }
}

/// Where it goes, who receives it, and the two ways to reach them.
///
/// Calling and navigating are handed to whatever the handset has installed
/// rather than embedded. A map inside the app would be a second thing to keep
/// correct, and a driver already has the map they trust on their home screen.
class _AddressCard extends StatelessWidget {
  const _AddressCard({required this.address, required this.callablePhone});

  final DeliveryAddress address;

  /// The customer's number while this delivery is live work, null otherwise.
  ///
  /// Both the number and the call button hang off this one value, so there is
  /// no state in which the digits are on screen to be copied but the button is
  /// hidden. The server has already blanked it outside the driver's leg; this
  /// is the same rule arriving at the widget rather than a second one.
  final String? callablePhone;

  Future<void> _call(BuildContext context, String phone) async {
    await _launch(
      context,
      Uri(scheme: 'tel', path: dialable(phone)),
      'لا يوجد تطبيق اتصال على هذا الجهاز.',
    );
  }

  Future<void> _navigate(BuildContext context) async {
    // `geo:` opens whichever map app the driver actually uses. The query
    // repeats the coordinates so apps that ignore the path still land right.
    final String point = '${address.latitude},${address.longitude}';
    await _launch(
      context,
      Uri.parse('geo:$point?q=$point'),
      'لا يوجد تطبيق خرائط على هذا الجهاز.',
    );
  }

  Future<void> _launch(BuildContext context, Uri uri, String onMissing) async {
    final ScaffoldMessengerState messenger = ScaffoldMessenger.of(context);
    final bool opened = await launchUrl(
      uri,
      mode: LaunchMode.externalApplication,
    ).catchError((Object _) => false);
    if (!opened) {
      messenger.showSnackBar(SnackBar(content: Text(onMissing)));
    }
  }

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final TextTheme text = Theme.of(context).textTheme;
    final String? phone = callablePhone;

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(Space.lg),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Text(address.district, style: text.titleMedium),
            const SizedBox(height: Space.xxs),
            Text(
              address.oneLine,
              style: text.bodyMedium?.copyWith(color: c.textSecondary),
            ),
            if (address.notes != null && address.notes!.trim().isNotEmpty) ...[
              const SizedBox(height: Space.sm),
              Text(
                address.notes!,
                style: text.bodySmall?.copyWith(color: c.textTertiary),
              ),
            ],
            const SizedBox(height: Space.lg),
            Divider(color: c.divider, height: 1),
            const SizedBox(height: Space.lg),
            Text(
              address.recipientName,
              style: text.bodyMedium?.copyWith(fontWeight: FontWeight.w600),
            ),
            if (phone != null) ...<Widget>[
              const SizedBox(height: Space.xxs),
              Text(
                formatSaudiPhone(phone),
                style: text.bodySmall?.copyWith(
                  color: c.textSecondary,
                  fontFeatures: tabularFigures,
                ),
                textDirection: TextDirection.ltr,
              ),
            ],
            const SizedBox(height: Space.lg),
            Row(
              children: <Widget>[
                if (phone != null) ...<Widget>[
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: () => unawaited(_call(context, phone)),
                      icon: const Icon(Icons.call_outlined),
                      label: const Text('اتصال بالعميل'),
                    ),
                  ),
                  const SizedBox(width: Space.md),
                ],
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: () => unawaited(_navigate(context)),
                    icon: const Icon(Icons.navigation_outlined),
                    label: const Text('الخريطة'),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class _NoteCard extends StatelessWidget {
  const _NoteCard({
    required this.note,
    this.icon = Icons.sticky_note_2_outlined,
  });

  final String note;
  final IconData icon;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(Space.lg),
      decoration: BoxDecoration(
        color: c.surfaceMuted,
        borderRadius: Radii.cardRadius,
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Icon(icon, size: 18, color: c.textTertiary),
          const SizedBox(width: Space.sm),
          Expanded(
            child: Text(note, style: Theme.of(context).textTheme.bodySmall),
          ),
        ],
      ),
    );
  }
}

/// What is in the bag, so the driver can check the handover against it.
///
/// The totals are the server's. Nothing on this screen adds a column up: the
/// figure the driver quotes at the door has to be the figure on the branch's
/// screen, to the halala.
class _ItemsCard extends StatelessWidget {
  const _ItemsCard({required this.order});

  final Order order;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(Space.lg),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Text(
              '${formatCount(order.unitCount)} قطعة',
              style: text.labelMedium?.copyWith(color: c.textSecondary),
            ),
            const SizedBox(height: Space.md),
            for (final OrderItem item in order.items)
              Padding(
                padding: const EdgeInsets.only(bottom: Space.md),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    SizedBox(
                      width: 32,
                      child: Text(
                        '×${formatCount(item.quantity)}',
                        style: text.bodyMedium?.copyWith(
                          color: c.textSecondary,
                          fontFeatures: tabularFigures,
                        ),
                      ),
                    ),
                    Expanded(
                      child: Text(item.productNameAr, style: text.bodyMedium),
                    ),
                    const SizedBox(width: Space.md),
                    Text(
                      formatMoney(item.lineTotal),
                      style: text.bodySmall?.copyWith(
                        color: c.textSecondary,
                        fontFeatures: tabularFigures,
                      ),
                    ),
                  ],
                ),
              ),
            Divider(color: c.divider, height: 1),
            const SizedBox(height: Space.md),

            // Shown separately from the total because it is the only line on
            // this screen that is about the driver rather than the customer:
            // it is what the store charged for the trip, and the figure the
            // earnings tab sums. It is already inside the total below, so the
            // two must never be added together.
            _DetailRow(
              label: 'رسوم التوصيل',
              value: formatMoney(order.totals.deliveryFee),
            ),
            const SizedBox(height: Space.xs),
            Row(
              children: <Widget>[
                Text('الإجمالي', style: text.titleSmall),
                const Spacer(),
                Text(
                  formatMoney(order.totals.total),
                  style: text.titleSmall?.copyWith(
                    fontFeatures: tabularFigures,
                  ),
                ),
              ],
            ),
            const SizedBox(height: Space.xs),
            Row(
              children: <Widget>[
                Text(
                  'طريقة الدفع',
                  style: text.bodySmall?.copyWith(color: c.textSecondary),
                ),
                const Spacer(),
                Text(
                  '${order.paymentMethod.label} · ${order.paymentStatus.label}',
                  style: text.bodySmall?.copyWith(color: c.textSecondary),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

/// The one primary action, and the escape hatch.
///
/// Exactly one step is offered at a time, labelled from the order's current
/// status. There is no menu of statuses to pick from: a driver choosing
/// "delivered" out of a dropdown while the order is still on the shelf is a
/// data-integrity problem the interface should not make possible.
///
/// An order that has only been *offered* is the exception, and deliberately so.
/// It has two answers rather than a next step, and both are shown at once with
/// neither preselected. Declining is a real button here because an assignment
/// nobody answers is worse than one refused in ten seconds - the branch can
/// send it to somebody else immediately instead of watching a clock.
class _ActionBar extends StatelessWidget {
  const _ActionBar({required this.order, required this.onReport});

  final Order order;
  final Future<void> Function(Order, DriverOrderAction, {String? reason})
  onReport;

  /// Collects the reason the server is about to require, then reports.
  ///
  /// Asking here rather than letting the request fail is not merely politeness:
  /// the transition is refused without a reason, and a driver whose decline
  /// bounced would be left holding an order they have already decided against.
  Future<void> _reportWithReason(
    BuildContext context,
    DriverOrderAction action,
    _ReasonPrompt prompt,
  ) async {
    final String? reason = await showDialog<String>(
      context: context,
      builder: (BuildContext context) => _ReasonDialog(prompt: prompt),
    );
    if (reason == null) return;
    await onReport(order, action, reason: reason);
  }

  @override
  Widget build(BuildContext context) {
    final bool busy =
        context.watch<OrdersController>().reportingOrderId == order.id;

    if (order.awaitsAnswer) {
      return _Bar(
        children: <Widget>[
          _AnswerButtons(
            order: order,
            busy: busy,
            onReport: onReport,
            onDecline: () => _reportWithReason(
              context,
              DriverOrderAction.declineAssignment,
              _ReasonPrompt.decline,
            ),
          ),
        ],
      );
    }

    final DriverOrderAction? next = order.nextAction;
    if (next == null && !order.canReportFailure) return const SizedBox.shrink();

    final JackColors c = context.colors;

    return _Bar(
      children: <Widget>[
        if (next != null)
          SizedBox(
            width: double.infinity,
            child: FilledButton(
              onPressed: busy ? null : () => unawaited(onReport(order, next)),
              child: busy ? const _ButtonSpinner() : Text(next.label),
            ),
          ),
        if (order.canReportFailure) ...<Widget>[
          const SizedBox(height: Space.sm),
          TextButton(
            onPressed: busy
                ? null
                : () => unawaited(
                    _reportWithReason(
                      context,
                      DriverOrderAction.markDeliveryFailed,
                      _ReasonPrompt.failure,
                    ),
                  ),
            style: TextButton.styleFrom(foregroundColor: c.error),
            child: const Text('تعذر التسليم'),
          ),
        ],
      ],
    );
  }
}

/// Accept and decline, side by side and equally reachable.
///
/// Decline is the outlined one rather than a buried link: a driver who cannot
/// take the order needs to say so in one tap, on a phone they may be holding at
/// a traffic light.
class _AnswerButtons extends StatelessWidget {
  const _AnswerButtons({
    required this.order,
    required this.busy,
    required this.onReport,
    required this.onDecline,
  });

  final Order order;
  final bool busy;
  final Future<void> Function(Order, DriverOrderAction, {String? reason})
  onReport;
  final Future<void> Function() onDecline;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;

    return Row(
      children: <Widget>[
        Expanded(
          child: OutlinedButton(
            onPressed: busy ? null : () => unawaited(onDecline()),
            style: OutlinedButton.styleFrom(foregroundColor: c.error),
            child: Text(DriverOrderAction.declineAssignment.label),
          ),
        ),
        const SizedBox(width: Space.md),
        Expanded(
          flex: 2,
          child: FilledButton(
            onPressed: busy
                ? null
                : () => unawaited(
                    onReport(order, DriverOrderAction.acceptAssignment),
                  ),
            child: busy
                ? const _ButtonSpinner()
                : Text(DriverOrderAction.acceptAssignment.label),
          ),
        ),
      ],
    );
  }
}

class _Bar extends StatelessWidget {
  const _Bar({required this.children});

  final List<Widget> children;

  @override
  Widget build(BuildContext context) => SafeArea(
    minimum: const EdgeInsets.fromLTRB(
      kScreenPadding,
      Space.md,
      kScreenPadding,
      Space.md,
    ),
    child: Column(mainAxisSize: MainAxisSize.min, children: children),
  );
}

class _ButtonSpinner extends StatelessWidget {
  const _ButtonSpinner();

  @override
  Widget build(BuildContext context) => const SizedBox(
    width: 20,
    height: 20,
    child: CircularProgressIndicator(strokeWidth: 2),
  );
}

/// The wording for the two refusals a driver can make.
enum _ReasonPrompt {
  /// A failed delivery needs a reason, because the branch has to decide whether
  /// to send the order out again, refund it, or call the customer. "Failed" on
  /// its own tells them nothing and the driver is the only person who knows.
  failure(
    'تعذر التسليم',
    'اكتب ما حدث. سيصل هذا إلى الفرع.',
    'مثال: العميل لا يرد على الهاتف',
  ),

  /// A decline sends the order back to the dispatch queue. The dispatcher is
  /// about to choose somebody else and the reason is what tells them whether to
  /// pick a driver with a bigger vehicle, a closer one, or to call the branch.
  decline(
    'رفض الطلب',
    'لماذا لا يمكنك أخذ هذا الطلب؟ سيعود إلى الفرع لإسناده لمندوب آخر.',
    'مثال: الطلب لا يناسب الدراجة',
  );

  const _ReasonPrompt(this.title, this.blurb, this.hint);

  final String title;
  final String blurb;
  final String hint;
}

class _ReasonDialog extends StatefulWidget {
  const _ReasonDialog({required this.prompt});

  final _ReasonPrompt prompt;

  @override
  State<_ReasonDialog> createState() => _ReasonDialogState();
}

class _ReasonDialogState extends State<_ReasonDialog> {
  final TextEditingController _reason = TextEditingController();
  bool _touched = false;

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  void _submit() {
    final String reason = _reason.text.trim();
    if (reason.isEmpty) {
      setState(() => _touched = true);
      return;
    }
    Navigator.of(context).pop(reason);
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text(widget.prompt.title),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text(widget.prompt.blurb),
          const SizedBox(height: Space.md),
          TextField(
            controller: _reason,
            autofocus: true,
            maxLines: 3,
            maxLength: 300,
            textInputAction: TextInputAction.done,
            onSubmitted: (String _) => _submit(),
            onChanged: (String _) {
              if (_touched) setState(() => _touched = false);
            },
            decoration: InputDecoration(
              hintText: widget.prompt.hint,
              errorText: _touched ? 'السبب مطلوب.' : null,
            ),
          ),
        ],
      ),
      actions: <Widget>[
        TextButton(
          onPressed: () => Navigator.of(context).pop(),
          child: const Text('إلغاء'),
        ),
        TextButton(onPressed: _submit, child: const Text('إرسال')),
      ],
    );
  }
}
