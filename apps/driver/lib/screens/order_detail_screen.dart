import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';

import '../core/api/api_exception.dart';
import '../core/dates.dart';
import '../core/delivery_code.dart';
import '../core/distance.dart';
import '../core/handoff.dart';
import '../core/money.dart';
import '../core/phone.dart';
import '../core/tracking/route_rules.dart';
import '../data/orders_repository.dart';
import '../models/delivery_issue.dart';
import '../models/delivery_route.dart';
import '../models/enums.dart';
import '../models/order.dart';
import '../models/paginated.dart';
import '../state/async_value.dart';
import '../state/orders_controller.dart';
import '../state/shift_controller.dart';
import '../theme/colors.dart';
import '../theme/tokens.dart';
import '../theme/typography.dart';
import '../widgets/brand_chrome.dart';
import '../widgets/delivery_map.dart';
import '../widgets/error_view.dart';
import '../widgets/order_card.dart';
import '../widgets/panels.dart';
import '../widgets/report_issue_sheet.dart';
import '../widgets/route_watch.dart';
import '../widgets/status_pill.dart';
import '../widgets/status_timeline.dart';
import '../widgets/tracking_banner.dart';
import 'delivery_map_screen.dart';
import 'delivery_success_screen.dart';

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

  /// This driver's own reports against this order, oldest first.
  ///
  /// Held here rather than inside the card so that filing one can refresh the
  /// list in the same gesture, and so a failed read of the reports cannot take
  /// the address off the screen. Empty is both "none filed" and "the read has
  /// not answered"; the card draws nothing either way, which is right - there
  /// is no useful difference between the two to a driver standing at a door.
  List<DeliveryIssue> _issues = const <DeliveryIssue>[];

  @override
  void initState() {
    super.initState();
    // Seed from the list the driver just tapped, so the address is on screen in
    // the same frame. The fetch below still runs and replaces it.
    final Order? known = _known();
    if (known != null) _order = AsyncValue<Order>.refreshing(known);
    unawaited(_load());
    unawaited(_loadIssues());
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

  /// Reads the reports filed against this order, and swallows a failure.
  ///
  /// Deliberately silent on error. These are a supplement to the order, not the
  /// order; a driver who cannot reach the network needs the address and the
  /// phone number, and an error banner over the top of them because a history
  /// list failed would cost them the delivery to tell them nothing they can act
  /// on. Pull-to-refresh retries it along with everything else.
  Future<void> _loadIssues() async {
    final OrdersRepository repository = context.read<OrdersRepository>();
    try {
      final Paginated<DeliveryIssue> page = await repository.issues(
        orderId: widget.orderId,
      );
      if (!mounted) return;
      setState(() => _issues = page.items);
    } on ApiException {
      // Keeps whatever was already on screen.
    }
  }

  /// Opens the report sheet, and does nothing to the order either way.
  ///
  /// The order is not re-read and the action bar is not relabelled, because
  /// filing a report changes nothing about the delivery - the branch decides.
  /// Pretending otherwise here would be the bug the whole feature is shaped to
  /// avoid.
  Future<void> _reportIssue() async {
    final ScaffoldMessengerState messenger = ScaffoldMessenger.of(context);
    final DeliveryIssue? filed = await showReportIssueSheet(
      context,
      orderId: widget.orderId,
    );
    if (filed == null || !mounted) return;

    messenger.showSnackBar(
      const SnackBar(content: Text('تم إرسال البلاغ للفرع.')),
    );
    await _loadIssues();
  }

  /// Reports a step and adopts whatever the server says the order now is.
  Future<void> _report(
    Order order,
    DriverOrderAction action, {
    String? reason,
    String? deliveryCode,
  }) async {
    final OrdersController orders = context.read<OrdersController>();
    final ScaffoldMessengerState messenger = ScaffoldMessenger.of(context);

    final Order? updated = await orders.report(
      order,
      action,
      reason: reason,
      deliveryCode: deliveryCode,
    );
    if (!mounted) return;

    if (updated == null) {
      final ApiException? error = orders.actionError;
      messenger.showSnackBar(SnackBar(content: Text(_refusal(error))));
      // The refusal is usually because the order moved underneath us - the
      // branch cancelled it, or another step already landed. Re-read so the
      // button relabels itself instead of offering the same rejected step.
      unawaited(_load());
      return;
    }

    setState(() => _order = AsyncValue<Order>.data(updated));

    // The receipt, and only for the step that ends the delivery. A driver who
    // has typed a code at a door needs the server's "yes" before they walk
    // away, and the other steps already answer that by relabelling the button
    // in front of them.
    if (action == DriverOrderAction.markDelivered &&
        updated.status == OrderStatus.delivered) {
      await Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (BuildContext _) => DeliverySuccessScreen(order: updated),
          fullscreenDialog: true,
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final Order? order = _order.valueOrNull;

    return Scaffold(
      appBar: BrandAppBar(
        title: 'الطلب',
        // The number under the title rather than as it. "الطلب" tells a driver
        // which screen they are on; the number is the thing they read out to
        // the packer, and it belongs in the small tabular line beneath.
        subtitle: order?.orderNumber,
        actions: <Widget>[
          // In the bar and not in the action bar below, which carries the one
          // step that moves the delivery forward. A report is not a step, and
          // a driver reaching for "تم التسليم" must not find "الإبلاغ عن
          // مشكلة" under their thumb.
          if (order != null)
            IconButton(
              onPressed: _reportIssue,
              tooltip: 'الإبلاغ عن مشكلة',
              icon: const Icon(Icons.report_problem_outlined),
            ),
        ],
      ),
      body: switch (_order) {
        AsyncFailure<Order>(:final ApiException error) => ErrorView(
          error: error,
          onRetry: _load,
        ),
        _ when order == null => const Center(
          child: CircularProgressIndicator(),
        ),
        _ => RefreshIndicator(
          onRefresh: () async {
            await _load();
            await _loadIssues();
          },
          child: _Body(order: order, issues: _issues),
        ),
      },
      bottomNavigationBar: order == null
          ? null
          : _ActionBar(order: order, onReport: _report),
    );
  }
}

class _Body extends StatelessWidget {
  const _Body({required this.order, required this.issues});

  final Order order;

  /// This driver's reports against this order. Empty draws nothing.
  final List<DeliveryIssue> issues;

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
          _RouteCard(order: order, address: address),
          const SizedBox(height: Space.lg),
          _AddressCard(address: address, callablePhone: order.customerPhone),
        ],

        if (order.notes != null && order.notes!.trim().isNotEmpty) ...<Widget>[
          const SizedBox(height: Space.lg),
          _NoteCard(note: order.notes!),
        ],

        // The record of what the branch has already been told, under the things
        // the driver acts on. A driver who cannot tell whether their "استلمت
        // الطلب" landed phones the branch to ask; this answers that without a
        // call, and it is reference rather than work, so it sits below the
        // address and not above it.
        const SizedBox(height: Space.lg),
        SectionCard(title: 'مسار الطلب', child: StatusTimeline(order.status)),

        // Above the items, because a driver who has already reported something
        // opens this screen to find out what came back - and a reply that sat
        // under a list of groceries would be a reply they never read.
        if (issues.isNotEmpty) ...<Widget>[
          const SizedBox(height: Space.lg),
          _IssuesCard(issues: issues),
        ],

        const SizedBox(height: Space.lg),
        _ItemsCard(order: order),

        if (order.cancellationReason != null) ...<Widget>[
          const SizedBox(height: Space.lg),
          _NoteCard(note: order.cancellationReason!, icon: Icons.info_outline),
        ],

        // Breathing room above the action tray, so the last card does not sit
        // flush against the hairline.
        const SizedBox(height: Space.lg),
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

    return SectionCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          InfoRow(
            icon: Icons.receipt_long_outlined,
            label: 'رقم الطلب',
            value: order.orderNumber,
          ),
          const SizedBox(height: Space.lg),
          InfoRow(
            icon: Icons.schedule_outlined,
            label: 'وقت الطلب',
            value: formatDateTime(order.placedAt),
          ),
          if (branch != null) ...<Widget>[
            const SizedBox(height: Space.lg),
            // The one row that is Jack rather than the customer, tinted so the
            // driver's eye finds "where do I collect this" without reading.
            InfoRow(
              icon: Icons.storefront_outlined,
              label: 'الاستلام من',
              value: branch,
              tinted: true,
            ),
          ],
        ],
      ),
    );
  }
}

/// The map, the arrival time and the distance - or the reason there is none.
///
/// A preview rather than the map: 220 logical pixels is enough to see which way
/// the journey goes while the address stays on screen, and tapping it opens the
/// full-screen version for the driver who wants to read a street name. The
/// polling behind both is [RouteWatch], so the two can never show different
/// distances to the same door.
class _RouteCard extends StatelessWidget {
  const _RouteCard({required this.order, required this.address});

  final Order order;
  final DeliveryAddress address;

  @override
  Widget build(BuildContext context) {
    return RouteWatch(
      order: order,
      destination: Coordinates(
        latitude: address.latitude,
        longitude: address.longitude,
      ),
      builder: (BuildContext context, DeliveryMapView view, bool asked) {
        // No pins, no picture, and so nothing to expand into. The reason is
        // still worth a card: it is what sends the driver to the written
        // address instead of waiting for a map.
        final bool hasMap = view.framed.isNotEmpty;

        return Card(
          // The map runs to the card's edges, so the corners have to be cut by
          // the card rather than guessed at by the platform view inside it.
          clipBehavior: Clip.antiAlias,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              if (hasMap)
                Stack(
                  children: <Widget>[
                    DeliveryMap(view: view),
                    // Over the map rather than beside it, because the map is
                    // already the width of the card and a button under it would
                    // push the address further down the screen.
                    PositionedDirectional(
                      top: Space.sm,
                      end: Space.sm,
                      child: _ExpandMapButton(order: order, address: address),
                    ),
                  ],
                ),
              Padding(
                padding: const EdgeInsets.all(Space.lg),
                child: _RouteFacts(view: view, asked: asked),
              ),
            ],
          ),
        );
      },
    );
  }
}

/// Opens the full-screen map.
///
/// A plain icon on a solid chip rather than a transparent one: it sits over
/// satellite imagery and a road, and an outline button there is a button a
/// driver cannot find in sunlight.
class _ExpandMapButton extends StatelessWidget {
  const _ExpandMapButton({required this.order, required this.address});

  final Order order;
  final DeliveryAddress address;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;

    return Material(
      color: c.surface,
      shape: const CircleBorder(),
      clipBehavior: Clip.antiAlias,
      child: IconButton(
        onPressed: () => unawaited(
          Navigator.of(context).push(
            MaterialPageRoute<void>(
              builder: (BuildContext _) =>
                  DeliveryMapScreen(order: order, address: address),
            ),
          ),
        ),
        tooltip: 'تكبير الخريطة',
        icon: const Icon(Icons.open_in_full_rounded, size: 20),
      ),
    );
  }
}

/// The two numbers a driver acts on, or one sentence saying there are none.
class _RouteFacts extends StatelessWidget {
  const _RouteFacts({required this.view, required this.asked});

  final DeliveryMapView view;

  /// Whether a route has been asked for at all.
  ///
  /// False before the first read lands and false outside the tracking window. In
  /// both cases no reason is printed, because "not asked" is not a failure and
  /// drawing it as one would have a driver chasing a problem that is not there.
  final bool asked;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    final CoordinateProblem? problem = view.destinationProblem;
    if (problem != null) {
      return _Line(
        icon: Icons.location_off_outlined,
        color: c.warning,
        child: Text(
          // The one case where the card says what to do about it: a saved
          // location this app will not pin is the branch's record to fix, and a
          // driver standing on the pavement needs to know to ring instead.
          '${problem.label} استخدم العنوان المكتوب أو اتصل بالعميل.',
          style: text.bodySmall?.copyWith(color: c.textPrimary),
        ),
      );
    }

    return switch (view.eta) {
      EtaKnown(
        :final int remainingSeconds,
        :final int distanceMeters,
        :final bool arriving,
      ) =>
        _Line(
          icon: Icons.schedule_outlined,
          color: c.primary,
          child: Row(
            children: <Widget>[
              Text(
                arriving
                    ? 'يوشك على الوصول'
                    : 'الوصول بعد ${formatRemaining(remainingSeconds)}',
                style: text.bodyMedium?.copyWith(
                  fontWeight: FontWeight.w600,
                  fontFeatures: tabularFigures,
                ),
              ),
              const Spacer(),
              Text(
                '${formatDistance(distanceMeters)} على الطريق',
                style: text.bodySmall?.copyWith(
                  color: c.textSecondary,
                  fontFeatures: tabularFigures,
                ),
              ),
            ],
          ),
        ),

      // No number, and never an empty space in place of one. A blank row reads as
      // "still loading" and invites a driver to wait for an arrival time that is
      // not coming.
      EtaMissing(:final RouteUnavailableReason reason) when asked => _Line(
        icon: Icons.schedule_outlined,
        color: c.textTertiary,
        child: Text(
          reason.label,
          style: text.bodySmall?.copyWith(color: c.textSecondary),
        ),
      ),

      EtaMissing() => const SizedBox.shrink(),
    };
  }
}

/// An icon and a line of text, aligned to the text's first line.
class _Line extends StatelessWidget {
  const _Line({required this.icon, required this.color, required this.child});

  final IconData icon;
  final Color color;
  final Widget child;

  @override
  Widget build(BuildContext context) => Row(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: <Widget>[
      Icon(icon, size: 18, color: color),
      const SizedBox(width: Space.sm),
      Expanded(child: child),
    ],
  );
}

/// Where it goes, who receives it, and the two ways to act on it.
///
/// Turn-by-turn is handed to whatever map app the handset has installed rather
/// than driven from inside this app. The map above this card is read-only for that
/// reason: a picture that is wrong costs a driver a glance, but an instruction
/// that is wrong at a junction costs them the delivery, and the app they already
/// trust is better at junctions than this one will ever be.
///
/// The handoff degrades rather than failing. A phone with no map app at all gets a
/// message saying so, and the written address and the phone number beside it are
/// enough to finish the delivery without either.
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

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final String? phone = callablePhone;
    final String? notes = address.notes?.trim();

    return SectionCard(
      title: 'التوصيل إلى',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          InfoRow(
            icon: Icons.person_outline_rounded,
            label: 'العميل',
            value: address.recipientName,
            secondary: phone == null ? null : formatSaudiPhoneLtr(phone),
            trailing: phone == null
                ? null
                : IconButton.filledTonal(
                    onPressed: () => unawaited(callCustomer(context, phone)),
                    tooltip: 'الاتصال بالعميل',
                    icon: const Icon(Icons.call_outlined),
                  ),
          ),
          const SizedBox(height: Space.lg),
          InfoRow(
            icon: Icons.place_outlined,
            label: 'العنوان',
            value: address.district,
            secondary: address.oneLine,
          ),
          if (notes != null && notes.isNotEmpty) ...<Widget>[
            const SizedBox(height: Space.md),
            _NoteCard(note: notes, icon: Icons.door_front_door_outlined),
          ],
          const SizedBox(height: Space.lg),
          Divider(color: c.divider, height: 1),
          const SizedBox(height: Space.lg),
          OutlinedButton.icon(
            onPressed: () => unawaited(navigateToAddress(context, address)),
            icon: const Icon(Icons.navigation_outlined),
            label: const Text('ابدأ الملاحة'),
          ),
        ],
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

/// What this driver has already reported about this order, and what came back.
///
/// The reply half is the point. Without it a report is a message sent into a
/// building: the driver has no way to tell a branch that has not looked yet
/// from one that looked and decided, so they report again, and a dispatcher
/// ends up with four rows describing one doorbell. Showing the status and the
/// employee's answer here closes the loop on the screen they reported from.
class _IssuesCard extends StatelessWidget {
  const _IssuesCard({required this.issues});

  final List<DeliveryIssue> issues;

  @override
  Widget build(BuildContext context) {
    return SectionCard(
      title: 'بلاغاتك عن هذا الطلب',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          for (int i = 0; i < issues.length; i++) ...<Widget>[
            if (i > 0) const SizedBox(height: Space.md),
            _IssueRow(issue: issues[i]),
          ],
        ],
      ),
    );
  }
}

/// One report: what was said, when, where it got to, and the answer.
class _IssueRow extends StatelessWidget {
  const _IssueRow({required this.issue});

  final DeliveryIssue issue;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final TextTheme text = Theme.of(context).textTheme;
    final String? note = issue.note;
    final String? resolution = issue.resolution;
    final String? handledBy = issue.handledByName;

    // Amber while it is still somebody's to pick up, green once it is closed.
    // Never red: a report is not an error, and a driver who filed one did the
    // right thing.
    final bool open = issue.status.isOpen;
    final Color tint = open ? c.warningSurface : c.successSurface;
    final Color ink = open ? c.warning : c.success;

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(Space.md),
      decoration: BoxDecoration(color: tint, borderRadius: Radii.fieldRadius),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Row(
            children: <Widget>[
              Expanded(
                child: Text(
                  issue.type.label,
                  style: text.bodyMedium?.copyWith(fontWeight: FontWeight.w600),
                ),
              ),
              Text(
                issue.status.label,
                style: text.labelSmall?.copyWith(
                  color: ink,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ],
          ),
          const SizedBox(height: Space.xxs),
          Text(
            formatRelative(issue.createdAt),
            style: text.bodySmall?.copyWith(color: c.textSecondary),
          ),
          if (note != null && note.trim().isNotEmpty) ...<Widget>[
            const SizedBox(height: Space.xs),
            Text(note, style: text.bodySmall),
          ],

          // The branch's answer, attributed. A name makes the reply something a
          // driver can follow up on by radio rather than an anonymous verdict.
          if (resolution != null && resolution.trim().isNotEmpty) ...<Widget>[
            const SizedBox(height: Space.sm),
            Text(
              handledBy == null ? 'رد الفرع' : 'رد $handledBy',
              style: text.labelSmall?.copyWith(color: c.textSecondary),
            ),
            const SizedBox(height: Space.xxs),
            Text(resolution, style: text.bodySmall),
          ],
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

    return SectionCard(
      title: 'المنتجات',
      trailing: Text(
        '${formatCount(order.unitCount)} قطعة',
        style: text.labelMedium?.copyWith(color: c.textSecondary),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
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

          // Shown separately from the total because it is the only line on
          // this screen that is about the driver rather than the customer:
          // it is what the store charged for the trip, and the figure the
          // earnings tab sums. It is already inside the total below, so the
          // two must never be added together.
          MetricRow(
            label: 'رسوم التوصيل',
            value: formatMoney(order.totals.deliveryFee),
          ),
          Divider(color: c.divider, height: 1),
          MetricRow(
            label: 'الإجمالي',
            value: formatMoney(order.totals.total),
            emphasised: true,
          ),
          Divider(color: c.divider, height: 1),
          MetricRow(
            label: 'طريقة الدفع',
            icon: Icons.payments_outlined,
            value:
                '${order.paymentMethod.label} · ${order.paymentStatus.label}',
          ),
        ],
      ),
    );
  }
}

/// Reporting one step, with whatever that step needs alongside it.
///
/// Both extras are optional and exactly one applies per action - a reason for a
/// refusal, a code for a handover - which is why they are named rather than
/// positional: a call site that passes the wrong one does not compile.
typedef _ReportStep =
    Future<void> Function(
      Order order,
      DriverOrderAction action, {
      String? reason,
      String? deliveryCode,
    });

/// The one primary action, the phone, and the escape hatch.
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
  final _ReportStep onReport;

  /// Collects the code the server is about to require, then reports.
  ///
  /// The dialogue is the enforcement a button cannot be: there is no path from
  /// this screen to a delivery without four digits having been typed in, and the
  /// server refuses the transition anyway if somebody finds one. Both, because a
  /// check in only one of the two places is a check that drifts.
  Future<void> _advance(BuildContext context, DriverOrderAction next) async {
    if (next != DriverOrderAction.markDelivered) {
      await onReport(order, next);
      return;
    }

    final String? code = await showDialog<String>(
      context: context,
      // Not dismissible by tapping outside. A driver holding a bag in one hand
      // taps the edge of the screen often, and losing the keypad mid-handover
      // reads as the app rejecting the code they just heard.
      barrierDismissible: false,
      builder: (BuildContext context) => _DeliveryCodeDialog(order: order),
    );
    if (code == null) return;
    await onReport(order, next, deliveryCode: code);
  }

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
    final String? phone = order.customerPhone;
    if (next == null && phone == null && !order.canReportFailure) {
      return const SizedBox.shrink();
    }

    final JackColors c = context.colors;

    return _Bar(
      children: <Widget>[
        if (next != null)
          SizedBox(
            width: double.infinity,
            child: FilledButton(
              onPressed: busy ? null : () => unawaited(_advance(context, next)),
              child: busy ? const _ButtonSpinner() : Text(next.label),
            ),
          ),

        // Calling the customer is the second thing a driver does at a door and
        // the first thing they do when nobody answers it, so it sits under the
        // thumb beside the step rather than three scrolls up in the address
        // card. It is outlined: it moves nothing, it just rings a phone.
        if (phone != null) ...<Widget>[
          if (next != null) const SizedBox(height: Space.sm),
          SizedBox(
            width: double.infinity,
            child: OutlinedButton.icon(
              onPressed: () => unawaited(callCustomer(context, phone)),
              icon: const Icon(Icons.call_outlined),
              label: const Text('الاتصال بالعميل'),
            ),
          ),
        ],

        if (order.canReportFailure)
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
  final _ReportStep onReport;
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

/// The tray the action buttons sit in.
///
/// Opaque, with a hairline above it. The list scrolls underneath, and without
/// the fill a product name sliding behind a button makes the button look like
/// part of the list - which is how a driver taps "تم التسليم" meaning to read
/// the next line.
class _Bar extends StatelessWidget {
  const _Bar({required this.children});

  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;

    return DecoratedBox(
      decoration: BoxDecoration(
        color: c.surface,
        border: Border(top: BorderSide(color: c.border)),
      ),
      child: SafeArea(
        minimum: const EdgeInsets.fromLTRB(
          kScreenPadding,
          Space.md,
          kScreenPadding,
          Space.md,
        ),
        child: Column(mainAxisSize: MainAxisSize.min, children: children),
      ),
    );
  }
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

/// The keypad the customer's code is typed into.
///
/// It asks the driver to read a number off somebody else's screen, and that is
/// the point: this app has no idea what the code is, so there is nothing here to
/// autofill, nothing to validate against, and no way to finish the delivery
/// without the person at the door having taken part.
///
/// Three things are deliberately absent. There is no "I could not get the code"
/// shortcut, because that shortcut is the whole feature undone - a driver who
/// genuinely cannot get it reports a failed delivery, which is honest and reaches
/// the branch. There is no attempts-remaining counter, because the server's own
/// refusal carries it and a second copy counted on the phone would eventually
/// disagree with it. And `autofillHints` is not set: the platform's one-time-code
/// hint reads SMS, this code never travels by SMS, and offering it would only
/// invite the keyboard to suggest a login code from somewhere else.
class _DeliveryCodeDialog extends StatefulWidget {
  const _DeliveryCodeDialog({required this.order});

  final Order order;

  @override
  State<_DeliveryCodeDialog> createState() => _DeliveryCodeDialogState();
}

class _DeliveryCodeDialogState extends State<_DeliveryCodeDialog> {
  final TextEditingController _code = TextEditingController();

  /// The refusal from the last resend, if it was refused.
  ///
  /// Shown in place of the blurb rather than as a snackbar, because a snackbar
  /// behind a modal is a message nobody reads, and "wait a minute" is the only
  /// thing a driver in that state needs on screen.
  ApiException? _resendError;

  bool _sent = false;

  @override
  void dispose() {
    _code.dispose();
    super.dispose();
  }

  void _submit() {
    final String typed = _code.text.trim();
    if (!isCompleteDeliveryCode(typed)) return;
    Navigator.of(context).pop(typed);
  }

  /// Puts a fresh code on the customer's screen.
  ///
  /// Clears the field as well. Whatever is typed belongs to a code that no longer
  /// exists, and submitting it would spend an attempt against the new one for a
  /// mistake made before that code was minted.
  Future<void> _resend() async {
    final OrdersController orders = context.read<OrdersController>();
    final bool sent = await orders.resendDeliveryCode(widget.order);
    if (!mounted) return;
    setState(() {
      _sent = sent;
      _resendError = sent ? null : orders.actionError;
      if (sent) _code.clear();
    });
  }

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final TextTheme text = Theme.of(context).textTheme;
    final bool busy =
        context.watch<OrdersController>().reportingOrderId == widget.order.id;
    final ApiException? error = _resendError;

    return AlertDialog(
      title: const Text('رمز التسليم'),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text(
            switch (error) {
              final ApiException refusal => _resendRefusal(refusal),
              null when _sent =>
                'أُرسل رمز جديد. اطلب من العميل فتح التطبيق وقراءته.',
              null => 'اطلب من العميل الرمز الظاهر في تطبيقه، ثم أدخله هنا.',
            },
            style: text.bodyMedium?.copyWith(
              color: error != null ? c.error : c.textSecondary,
            ),
          ),
          const SizedBox(height: Space.lg),
          TextField(
            controller: _code,
            enabled: !busy,
            autofocus: true,
            keyboardType: TextInputType.number,
            textAlign: TextAlign.center,
            textDirection: TextDirection.ltr,
            style: text.headlineSmall?.copyWith(
              letterSpacing: 8,
              fontFeatures: tabularFigures,
            ),
            inputFormatters: <TextInputFormatter>[
              FilteringTextInputFormatter.digitsOnly,
              LengthLimitingTextInputFormatter(kDeliveryCodeLength),
            ],
            decoration: const InputDecoration(hintText: '----'),
            // Nothing auto-submits on the fourth digit, unlike the login screen.
            // There a wrong code costs a resend; here it costs one of five
            // attempts against the code a customer is holding, so the last act
            // before spending one is always a deliberate tap.
            onChanged: (String _) {
              if (_resendError == null && !_sent) return;
              setState(() {
                _resendError = null;
                _sent = false;
              });
            },
            onSubmitted: (String _) => _submit(),
          ),
        ],
      ),
      actions: <Widget>[
        TextButton(
          onPressed: busy ? null : () => unawaited(_resend()),
          child: const Text('إرسال رمز جديد'),
        ),
        TextButton(
          onPressed: () => Navigator.of(context).pop(),
          child: const Text('إلغاء'),
        ),
        // Disabled until four digits are in, which is the one check this app is
        // allowed to make: a short code would be refused by the server's own
        // validation pipe, but refused *after* travelling, and a driver watching
        // a spinner for a typo is a driver who distrusts the keypad.
        ValueListenableBuilder<TextEditingValue>(
          valueListenable: _code,
          builder: (BuildContext context, TextEditingValue value, Widget? _) =>
              FilledButton(
                onPressed: busy || !isCompleteDeliveryCode(value.text.trim())
                    ? null
                    : _submit,
                child: const Text('تأكيد التسليم'),
              ),
        ),
      ],
    );
  }
}

/// Why a step was refused, in words that say what to do next.
///
/// The three code failures need three different next moves - try again, ask for
/// a new code, stop guessing - and collapsing them into one sentence would leave
/// a driver pressing the same button at a door. Everything else is the server's
/// own message, which is already specific about the order moving underneath them.
String _refusal(ApiException? error) => switch (error?.code) {
  null => 'تعذر تنفيذ الإجراء.',
  ErrorCodes.otpInvalid => 'الرمز غير صحيح. تأكد من العميل وأعد الإدخال.',
  ErrorCodes.otpExpired => 'انتهت صلاحية الرمز. اطلب رمزاً جديداً.',
  ErrorCodes.otpTooManyAttempts =>
    'محاولات كثيرة على هذا الرمز. اطلب رمزاً جديداً.',
  _ => error!.message,
};

/// Why a resend was refused, in words that say what to do next.
///
/// The cooldown is the common one by a long way, and it is not a fault: it is the
/// brute-force defence doing its job. Saying so plainly stops a driver hammering
/// the button and then ringing the branch about a broken app.
String _resendRefusal(ApiException error) => switch (error.code) {
  ErrorCodes.rateLimitExceeded =>
    'تم إرسال رمز قبل قليل. انتظر دقيقة ثم أعد المحاولة.',
  ErrorCodes.illegalStatusTransition =>
    'سجّل وصولك إلى العميل أولاً، ثم اطلب الرمز.',
  _ => error.message,
};
